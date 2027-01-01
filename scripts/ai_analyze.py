"""Auto-analyze good live CPM clipping campaigns into simple Hindi + Emoji guides.

Reads:
  - data/campaigns.json
  - data/ai_guides.json (persistent cache)
Writes:
  - data/ai_guides.json (merged, sorted, zero secrets stored)

Uses GEMINI_API_KEY from environment (GitHub Actions encrypted secret).
Exits cleanly (0) if key is missing or quota is reached so budget sync never breaks.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CAMPAIGNS_PATH = ROOT / "data" / "campaigns.json"
GUIDES_PATH = ROOT / "data" / "ai_guides.json"
DEFAULT_MODEL = "gemini-2.5-flash"
MAX_STORED_GUIDES = 200


def campaign_hash(c: dict) -> str:
    """Stable DJB2-like hash matching assets/ai.js campaignHash()."""
    parts = "||".join([
        str(c.get("id") or ""),
        str(c.get("title") or ""),
        str(c.get("cpm") or ""),
        str(c.get("dealType") or ""),
        "|".join(str(x) for x in (c.get("requirements") or []))[:400],
        ",".join(str(x) for x in (c.get("hashtags") or [])),
        str(c.get("submitWindow") or ""),
        str(c.get("duration") or ""),
        str(c.get("logoRule") or ""),
    ])
    h = 5381
    for ch in parts:
        h = ((h << 5) + h + ord(ch)) & 0xFFFFFFFF
    return str(h)


def is_good_cpm_campaign(c: dict) -> bool:
    if not c or c.get("status") != "live":
        return False
    if c.get("dealType") == "pool":
        return False
    b = c.get("budget") or {}
    total = float(b.get("total") or 0)
    rem = float(b.get("remaining") or 0)
    spent_pct = float(b.get("spentPct") or 0)
    if total > 0 and (rem < 150 or spent_pct >= 92):
        return False
    cpm = float(c.get("cpm") or 0)
    if 0 < cpm < 0.5:
        return False
    return True


def priority_score(c: dict) -> float:
    b = c.get("budget") or {}
    rem = float(b.get("remaining") or 0)
    spent_pct = float(b.get("spentPct") or 0)
    cpm = float(c.get("cpm") or 0)
    freshness = max(0.0, 100.0 - spent_pct)
    direct_bonus = 12.0 if not c.get("requiresApplication") else 0.0
    mvr = c.get("mvr")
    mvr_bonus = 8.0 if (isinstance(mvr, (int, float)) and 0 < mvr <= 15000) else 0.0
    return (cpm * 18.0) + (freshness * 0.45) + min(rem / 1500.0, 18.0) + direct_bonus + mvr_bonus


def build_prompt(c: dict) -> str:
    b = c.get("budget") or {}
    compact = {
        "title": c.get("title"),
        "creator": c.get("creator") or c.get("sourceName"),
        "agency": c.get("agency") or c.get("sourceName"),
        "status": c.get("status"),
        "dealType": c.get("dealType"),
        "payLabel": c.get("payLabel"),
        "cpm_usd_per_1k": c.get("cpm"),
        "min_payout": c.get("minPayout"),
        "max_payout": c.get("maxPayout"),
        "min_views_mvr": c.get("mvr"),
        "budget_total": b.get("total"),
        "budget_remaining": b.get("remaining"),
        "budget_spent_pct": b.get("spentPct"),
        "active_clippers": c.get("creatorCount"),
        "requires_application": c.get("requiresApplication"),
        "platforms": c.get("platforms") or [],
        "logo_rule": c.get("logoRule"),
        "aspect_ratio": c.get("aspectRatio") or "9:16",
        "duration": c.get("duration"),
        "captions_required": c.get("captionsRequired"),
        "submit_window": c.get("submitWindow"),
        "audience_requirement": c.get("audienceReq"),
        "required_hashtags": c.get("hashtags") or [],
        "requirements": (c.get("requirements") or [])[:20],
        "final_rules": (c.get("finalRules") or [])[:8],
        "red_flags": (c.get("redFlags") or [])[:12],
        "hook_ideas": (c.get("hooks") or [])[:6],
    }
    schema = {
        "verdict": "JOIN | CAREFUL | SKIP",
        "verdict_badge": "🔥 JOIN करें (Beginner CPM के लिए बढ़िया) OR 🟡 ध्यान से करें OR ⏭ SKIP करें",
        "verdict_reason": "1 short Hindi line explaining why (CPM, budget left, MVR, competition).",
        "summary_hi": "2-3 simple Hindi lines explaining what this campaign is and how payout works.",
        "editing_rules": ["✂️ concise editing rule in simple Hindi"],
        "uploading_rules": ["📤 concise uploading/platform/submit/audience/MVR rule in simple Hindi"],
        "seo_rules": {
            "title_tip": "🔎 title rule in simple Hindi",
            "sample_title": "Example viral US English title (safe & compliant, max 70 chars)",
            "description_tip": "Description / caption tip in simple Hindi",
            "hashtags_line": "Exact hashtags string to copy",
            "hook_idea": "🎣 Strong first 2-3 sec hook idea in simple Hindi",
        },
        "avoid_risks": ["⚠️ reject/ban risk in simple Hindi (child safety/copyright/botting/unapproved footage)"],
        "checklist_hi": ["✅ Final check before upload"],
    }
    return "\n".join([
        "You are an expert short-form video clipping coach helping a NEW Indian clipper target US/English audiences.",
        "Read this campaign data carefully and return ONLY valid JSON (no markdown, no extra text outside JSON).",
        "Write all explanations in SIMPLE, CLEAR HINDI (Devanagari mixed with common English terms like CPM, Hook, Title, Captions, Hashtag, MVR).",
        "Use helpful emojis inside list items so a beginner can scan everything in 10 seconds.",
        "Never invent rules that are missing — if a detail is not specified, write 'Brief में साफ़ नहीं है'.",
        "Required JSON schema:",
        json.dumps(schema, ensure_ascii=False),
        "",
        "CAMPAIGN DATA:",
        json.dumps(compact, ensure_ascii=False),
    ])


def extract_json_object(raw_text: str) -> dict:
    txt = (raw_text or "").strip()
    if not txt:
        raise ValueError("Empty Gemini response")
    m = re.search(r"```(?:json)?\s*([\s\S]*?)```", txt, re.IGNORECASE)
    cand = m.group(1).strip() if m else txt
    try:
        return json.loads(cand)
    except json.JSONDecodeError:
        start = cand.find("{")
        end = cand.rfind("}")
        if start >= 0 and end > start:
            return json.loads(cand[start : end + 1])
        raise


def call_gemini(api_key: str, model: str, prompt: str) -> dict:
    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{urllib.parse.quote(model)}:generateContent?key={urllib.parse.quote(api_key)}"
    )
    payload = json.dumps({
        "contents": [{"role": "user", "parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.25,
            "maxOutputTokens": 2048,
            "responseMimeType": "application/json",
        },
    }).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=45) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    parts = (data.get("candidates") or [{}])[0].get("content", {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts)
    return extract_json_object(text)


def normalize_guide(parsed: dict, campaign: dict) -> dict:
    seo = parsed.get("seo_rules") or {}
    return {
        "verdict": str(parsed.get("verdict") or "CAREFUL").upper(),
        "verdict_badge": str(parsed.get("verdict_badge") or "🟡 ध्यान से करें"),
        "verdict_reason": str(parsed.get("verdict_reason") or ""),
        "summary_hi": str(parsed.get("summary_hi") or ""),
        "editing_rules": [str(x) for x in (parsed.get("editing_rules") or [])][:8],
        "uploading_rules": [str(x) for x in (parsed.get("uploading_rules") or [])][:8],
        "seo_rules": {
            "title_tip": str(seo.get("title_tip") or ""),
            "sample_title": str(seo.get("sample_title") or ""),
            "description_tip": str(seo.get("description_tip") or ""),
            "hashtags_line": str(seo.get("hashtags_line") or " ".join(campaign.get("hashtags") or [])),
            "hook_idea": str(seo.get("hook_idea") or ""),
        },
        "avoid_risks": [str(x) for x in (parsed.get("avoid_risks") or [])][:8],
        "checklist_hi": [str(x) for x in (parsed.get("checklist_hi") or [])][:6],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Pre-analyze ClipRadar CPM campaigns with Gemini AI")
    parser.add_argument("--max-per-run", type=int, default=8, help="Max new campaigns to analyze per run")
    parser.add_argument("--model", default=os.environ.get("GEMINI_MODEL", DEFAULT_MODEL))
    parser.add_argument("--delay", type=float, default=1.2, help="Seconds between requests")
    args = parser.parse_args()

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key:
        print("[ai] GEMINI_API_KEY not set — skipping AI analysis.")
        return

    if not CAMPAIGNS_PATH.exists():
        print("[ai] data/campaigns.json missing — skipping.")
        return

    campaigns_doc = json.loads(CAMPAIGNS_PATH.read_text(encoding="utf-8"))
    campaigns = campaigns_doc.get("campaigns") or []

    existing: dict = {"updatedAt": None, "model": args.model, "guides": {}}
    if GUIDES_PATH.exists():
        try:
            loaded = json.loads(GUIDES_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict) and isinstance(loaded.get("guides"), dict):
                existing = loaded
        except Exception:
            pass
    guides: dict = existing["guides"]

    eligible = [c for c in campaigns if is_good_cpm_campaign(c)]
    eligible.sort(key=priority_score, reverse=True)

    todo = []
    for c in eligible:
        cid = c.get("id")
        if not cid:
            continue
        h = campaign_hash(c)
        cur = guides.get(cid)
        if cur and cur.get("hash") == h and cur.get("guide"):
            continue
        todo.append((c, h))
        if len(todo) >= max(1, args.max_per_run):
            break

    print(f"[ai] Eligible good CPM: {len(eligible)} | cached: {len(guides)} | to analyze now: {len(todo)}")
    if not todo:
        return

    done = 0
    for idx, (camp, h) in enumerate(todo, 1):
        cid = camp["id"]
        title = str(camp.get("title") or cid)[:60]
        try:
            parsed = call_gemini(api_key, args.model, build_prompt(camp))
            guides[cid] = {
                "hash": h,
                "provider": "gemini",
                "model": args.model,
                "createdAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
                "guide": normalize_guide(parsed, camp),
            }
            done += 1
            print(f"[ai] ({idx}/{len(todo)}) OK: {title}")
        except urllib.error.HTTPError as exc:
            err_body = exc.read().decode("utf-8", errors="ignore").replace(api_key, "[REDACTED]")[:180]
            print(f"[ai] ({idx}/{len(todo)}) HTTP {exc.code} on '{title}': {err_body}")
            if exc.code in (401, 403, 429):
                print("[ai] Auth/quota limit hit — stopping batch cleanly.")
                break
        except Exception as exc:
            print(f"[ai] ({idx}/{len(todo)}) ERR on '{title}': {str(exc).replace(api_key, '[REDACTED]')[:180]}")
        if idx < len(todo):
            time.sleep(max(0.0, args.delay))

    if done > 0:
        # Keep only most recent MAX_STORED_GUIDES
        if len(guides) > MAX_STORED_GUIDES:
            ordered = sorted(guides.items(), key=lambda kv: str(kv[1].get("createdAt") or ""))
            guides = dict(ordered[-MAX_STORED_GUIDES:])
        out_doc = {
            "updatedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "model": args.model,
            "count": len(guides),
            "guides": guides,
        }
        GUIDES_PATH.parent.mkdir(parents=True, exist_ok=True)
        GUIDES_PATH.write_text(json.dumps(out_doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[ai] Saved {done} new guide(s) -> data/ai_guides.json (total: {len(guides)})")
    else:
        print("[ai] No new guides saved this run.")


if __name__ == "__main__":
    main()
