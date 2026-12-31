#!/usr/bin/env python3
"""
Sync public campaign data and live budgets from reachclipping.com.
Zero external dependencies (Python 3 stdlib only) — designed for GitHub Actions & GitHub Pages.
"""

from __future__ import annotations

import html as html_lib
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
CAMPAIGNS_FILE = DATA_DIR / "campaigns.json"
ALERTS_FILE = DATA_DIR / "alerts.json"

BASE_URL = "https://reachclipping.com"
USER_AGENT = "ClippingCommandCenter/1.0 (+github-pages-sync)"
REQUEST_TIMEOUT = 15
MAX_ENDED_ARCHIVE = 15
MAX_ALERTS = 150

# Auto-categorization rules (easy to customize!)
CATEGORY_RULES: list[tuple[str, list[str]]] = [
    ("podcast", [
        "podcast", "mindful", "threadguy", "brez", "interview", "episode",
        "talk show", "conversation", "clip the pod",
    ]),
    ("gaming", [
        "fortnite", "gta", "gaming", "game", "roblox", "minecraft", "valorant",
        "cod", "warzone", "call of duty", "fifa", "fc25", "fc26", "esports",
        "clix", "jynxzi", "absorber", "ohnepixel", "caedrel", "sypherpk",
        "nogla", "twitch", "kick",
    ]),
    ("logo", [
        "logo", "watermark", "branding", "buffalo wild wings", "bww", "expedia",
        "jbl", "tapcaps", "sponsor", "brand deal", "girlies cup", "product",
        "app promo", "repost", "banner",
    ]),
    ("youtuber", [
        "ishowspeed", "speed", "jasontheween", "jason", "yugi", "yusuf",
        "yusuf7n", "lacy", "yourrage", "silky", "emiru", "marlon", "lanah",
        "hamden sisters", "sisters", "youtuber", "creator", "vlog", "core",
        "double coverage", "shannon briggs", "sean o'malley", "benavidez",
        "tjr", "hunter vess", "pilat", "reach clipping",
    ]),
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def fetch_text(url: str) -> str:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def fetch_json(url: str) -> dict[str, Any] | None:
    try:
        raw = fetch_text(url)
        return json.loads(raw)
    except (urllib.error.URLError, json.JSONDecodeError, TimeoutError):
        return None


def strip_tags(fragment: str) -> str:
    cleaned = re.sub(r"<(script|style|svg|noscript)[^>]*>.*?</\1>", " ", fragment, flags=re.S | re.I)
    cleaned = re.sub(r"<br\s*/?>", "\n", cleaned, flags=re.I)
    cleaned = re.sub(r"</(p|li|tr|div|h[1-6])>", "\n", cleaned, flags=re.I)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = html_lib.unescape(cleaned)
    lines = []
    for line in cleaned.splitlines():
        line = re.sub(r"\s+", " ", line).strip()
        if line:
            lines.append(line)
    return "\n".join(lines)


def extract_section(page_html: str, section_id: str) -> str:
    pattern = rf'<section[^>]+id="{re.escape(section_id)}"[^>]*>(.*?)</section>'
    m = re.search(pattern, page_html, flags=re.S | re.I)
    return m.group(1) if m else ""


def extract_list_items(section_html: str) -> list[str]:
    items = []
    for m in re.finditer(r"<li[^>]*>(.*?)</li>", section_html, flags=re.S | re.I):
        text = " ".join(strip_tags(m.group(1)).split())
        if text:
            items.append(text)
    return items


def extract_links(section_html: str) -> list[dict[str, str]]:
    links = []
    seen = set()
    for m in re.finditer(r'<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>', section_html, flags=re.S | re.I):
        href = html_lib.unescape(m.group(1)).strip()
        if not href.startswith("http"):
            continue
        if href in seen:
            continue
        label = " ".join(strip_tags(m.group(2)).split())
        if not label or "reachclipping.com" in href or "fonts." in href:
            continue
        seen.add(href)
        links.append({"label": label[:80], "url": href})
    return links


def parse_money(text: str) -> float | None:
    if not text:
        return None
    m = re.search(r"\$\s*([\d,]+(?:\.\d+)?)", text)
    if not m:
        return None
    try:
        return float(m.group(1).replace(",", ""))
    except ValueError:
        return None


def parse_int(text: str) -> int | None:
    if not text:
        return None
    m = re.search(r"([\d,]+)", text)
    if not m:
        return None
    try:
        return int(m.group(1).replace(",", ""))
    except ValueError:
        return None


def parse_platforms(text: str) -> list[str]:
    lower = text.lower()
    found = []
    if "tiktok" in lower:
        found.append("TikTok")
    if "instagram" in lower or "reels" in lower:
        found.append("Instagram")
    if "youtube" in lower or "shorts" in lower:
        found.append("YouTube")
    if re.search(r"\bx\b|twitter", lower):
        found.append("X")
    return found


def detect_logo_rule(full_text: str) -> str:
    lower = full_text.lower()
    if re.search(r"logos?\s+(?:of any kind\s+)?(?:are|is)\s+(?:not\s+allowed|prohibited|banned)|no\s+logos?\s+allowed|without\s+logos?", lower):
        return "banned"
    if re.search(r"must\s+include\s+(?:the\s+)?logo|logo\s+required|include\s+(?:our|the|brand)\s+logo|watermark\s+required|place\s+(?:the\s+)?logo|keep\s+(?:the\s+)?logo|logo\s+overlay|display\s+(?:the\s+)?logo", lower):
        return "required"
    if re.search(r"logo\s+(?:is\s+)?allowed|logos?\s+allowed|optional\s+logo|can\s+use\s+(?:the\s+)?logo", lower):
        return "allowed"
    return "unspecified"


def detect_deal_type(title: str, pay_text: str, full_text: str) -> str:
    blob = f"{title} {pay_text}".lower()
    if "pool" in blob:
        return "pool"
    if "per 1k" in blob or "per view" in blob or "cpm" in blob or "/1k" in blob:
        return "per_view"
    if "pool" in full_text[:1200].lower():
        return "pool"
    return "per_view"


def detect_categories(slug: str, title: str, creator: str, summary_text: str, logo_rule: str) -> tuple[str, list[str]]:
    primary_blob = f"{slug} {title} {creator}".lower()
    secondary_blob = f"{primary_blob} {summary_text[:1000]}".lower()

    matched: list[str] = []

    if logo_rule == "required":
        matched.append("logo")

    for cat, keywords in CATEGORY_RULES:
        for kw in keywords:
            if re.search(rf"\b{re.escape(kw)}\b", primary_blob):
                if cat not in matched:
                    matched.append(cat)
                break

    if not matched:
        for cat, keywords in CATEGORY_RULES:
            for kw in keywords:
                if re.search(rf"\b{re.escape(kw)}\b", secondary_blob):
                    if cat not in matched:
                        matched.append(cat)
                    break

    # Specific priority ordering for primary category so Podcast / Logo / Gaming stand out clearly
    if "podcast" in matched:
        primary = "podcast"
    elif "logo" in matched and (logo_rule == "required" or any(k in primary_blob for k in ("buffalo wild wings", "bww", "expedia", "jbl", "tapcaps", "girlies cup", "reach"))):
        primary = "logo"
    elif "gaming" in matched and any(k in primary_blob for k in ("fortnite", "gta", "gaming", "game", "roblox", "minecraft", "valorant", "jynxzi", "absorber", "clix", "sypherpk", "ohnepixel")):
        primary = "gaming"
    elif "youtuber" in matched:
        primary = "youtuber"
    elif matched:
        primary = matched[0]
    else:
        primary = "other"
        matched = ["other"]

    # Ensure primary is first
    ordered = [primary] + [c for c in matched if c != primary]
    return primary, ordered


def extract_hashtags(text: str) -> list[str]:
    tags = []
    seen = set()
    for m in re.finditer(r"(?<![&\w])#([A-Za-z0-9_]{2,40})", text):
        tag = f"#{m.group(1)}"
        low = tag.lower()
        if low in ("#fff", "#000", "#158af3"):
            continue
        if low not in seen:
            seen.add(low)
            tags.append(tag)
    return tags[:10]


def extract_submit_window(text: str) -> str:
    m = re.search(r"within\s+(\d+\s*(?:minutes?|mins?|hours?|hrs?))\s+of\s+posting", text, flags=re.I)
    return m.group(1) if m else ""


def extract_duration(text: str) -> str:
    m = re.search(r"(\d+\s*(?:to|-|–)\s*\d+\s*seconds?|\d+\+?\s*seconds?\s*(?:minimum|min|max)?)", text, flags=re.I)
    return m.group(1).strip() if m else ""


def extract_audience(text: str) -> str:
    m = re.search(r"(?:at\s+least\s+)?(\d+%\s+(?:native\s+)?(?:english[- ]speaking|usa|us|tier[- ]?1|uk|english)[^.\n]{0,60})", text, flags=re.I)
    return m.group(1).strip().rstrip(".,") if m else ""


def extract_red_flags(items: list[str], final_rules: list[str]) -> list[str]:
    keywords = (
        "not allowed", "cannot", "no ", "rejected", "one strike", "permanent",
        "botting", "ai-generated", "ai generated", "banned", "manipulated",
        "negative light", "rage-bait", "out-of-context", "medical", "criticize",
        "logo", "repost", "collab", "50%", "30 minutes", "must not", "misleading",
    )
    flags = []
    seen = set()
    for line in items + final_rules:
        low = line.lower()
        if any(k in low for k in keywords) and len(line) <= 220:
            if line not in seen:
                seen.add(line)
                flags.append(line)
    return flags[:10]


def parse_directory() -> list[dict[str, Any]]:
    page_html = fetch_text(f"{BASE_URL}/campaigns")
    entries: list[dict[str, Any]] = []
    seen: set[str] = set()

    # Capture card links in order (live campaigns first, then ended)
    for m in re.finditer(r'<a[^>]+href="(/[A-Za-z0-9_-]+)"[^>]*>(.*?)</a>', page_html, flags=re.S | re.I):
        path = m.group(1)
        slug = path.lstrip("/")
        if slug in seen or slug.lower() in ("campaigns", "about", "contact", "terms", "privacy", "faq", "discord", "whop"):
            continue
        raw_card = m.group(2)
        text = " ".join(strip_tags(raw_card).split())
        if len(text) < 15:
            continue
        # Must look like a campaign card (has MVR, budget, pool, per 1K, Live, or Ended)
        if not re.search(r"\b(Live|Ended|MVR|budget|pool|per 1K|Per view)\b", text, flags=re.I):
            continue
        seen.add(slug)
        is_live = bool(re.search(r"^Live\b", text))
        is_ended = bool(re.search(r"\bEnded\b", text))
        status = "live" if (is_live and not is_ended) else "ended"

        # Try extracting MVR and budget from card text
        mvr = None
        m_mvr = re.search(r"([\d,]+)\s*MVR", text, flags=re.I)
        if m_mvr:
            mvr = int(m_mvr.group(1).replace(",", ""))

        budget_hint = None
        m_bud = re.search(r"\$\s*([\d,]+(?:\.\d+)?)\s*(?:budget|pool)", text, flags=re.I)
        if m_bud:
            budget_hint = float(m_bud.group(1).replace(",", ""))

        # Extract title loosely
        title_clean = re.sub(r"^Live\s+", "", text)
        title_clean = re.sub(r"\s*[\d,]+\s*MVR.*$", "", title_clean).strip()
        title_clean = re.sub(r"\s*Ended\s*·.*$", "", title_clean).strip()

        entries.append({
            "slug": slug,
            "url": f"{BASE_URL}/{slug}",
            "status": status,
            "cardText": text,
            "cardTitle": title_clean,
            "mvrHint": mvr,
            "budgetHint": budget_hint,
        })

    # Also cross-check JSON-LD ItemList for canonical names
    for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', page_html, flags=re.S | re.I):
        try:
            payload = json.loads(m.group(1))
        except json.JSONDecodeError:
            continue
        for g in payload.get("@graph", []):
            items = g.get("mainEntity", {}).get("itemListElement", [])
            for item in items:
                url = item.get("url", "")
                slug = url.rstrip("/").split("/")[-1]
                for entry in entries:
                    if entry["slug"] == slug:
                        entry["canonicalName"] = item.get("name", "")
    return entries


def build_competitor_search(title: str, creator: str, slug: str, hashtags: list[str]) -> dict[str, Any]:
    clean_tags = [h.lstrip("#").strip() for h in hashtags if h.lstrip("#").strip()]
    primary_tag = clean_tags[0] if clean_tags else re.sub(r"[^A-Za-z0-9]", "", creator or slug)
    clean_creator = re.sub(r"\s*Campaign.*$", "", creator or slug, flags=re.I).strip()

    # Build sharp search query from mandatory campaign hashtag(s) + creator
    if clean_tags:
        yt_query = " ".join(f"#{t}" for t in clean_tags[:2])
        plain_query = " ".join(clean_tags[:2])
    else:
        yt_query = f"{clean_creator} clips"
        plain_query = f"{clean_creator} shorts"

    q_enc = urllib.parse.quote_plus(yt_query)
    p_enc = urllib.parse.quote_plus(plain_query)
    tag_slug = urllib.parse.quote(primary_tag.lower())
    google_ig_q = urllib.parse.quote_plus(f'site:instagram.com/reel "{plain_query}"')
    google_yt_q = urllib.parse.quote_plus(f'site:youtube.com/shorts "{plain_query}"')

    return {
        "query": yt_query,
        "primaryTag": f"#{primary_tag}" if primary_tag else "",
        "tags": hashtags[:5],
        "links": {
            "youtubeViral": f"https://www.youtube.com/results?search_query={q_enc}&sp=CAMSAggE",
            "youtubeLatest": f"https://www.youtube.com/results?search_query={q_enc}&sp=CAISBAgCEAE%253D",
            "youtubeHashtag": f"https://www.youtube.com/hashtag/{tag_slug}" if primary_tag else f"https://www.youtube.com/results?search_query={p_enc}",
            "instagramTag": f"https://www.instagram.com/explore/tags/{tag_slug}/" if primary_tag else f"https://www.instagram.com/explore/search/keyword/?q={p_enc}",
            "tiktokTag": f"https://www.tiktok.com/tag/{tag_slug}" if primary_tag else f"https://www.tiktok.com/search?q={p_enc}",
            "xLive": f"https://x.com/search?q={q_enc}&f=live",
            "googleIgReels": f"https://www.google.com/search?q={google_ig_q}",
            "googleYtShorts": f"https://www.google.com/search?q={google_yt_q}",
        },
    }


def fetch_youtube_competitor_clips(api_key: str, query: str, max_results: int = 6) -> list[dict[str, Any]]:
    if not api_key or not query:
        return []
    search_url = (
        "https://www.googleapis.com/youtube/v3/search"
        f"?part=snippet&type=video&videoDuration=short&order=viewCount"
        f"&maxResults={max_results}&q={urllib.parse.quote(query)}&key={urllib.parse.quote(api_key)}"
    )
    search_data = fetch_json(search_url)
    if not search_data:
        return []
    items = search_data.get("items", [])
    video_ids = [it.get("id", {}).get("videoId") for it in items if it.get("id", {}).get("videoId")]
    if not video_ids:
        return []

    stats_map: dict[str, dict[str, Any]] = {}
    stats_url = (
        "https://www.googleapis.com/youtube/v3/videos"
        f"?part=statistics&id={urllib.parse.quote(','.join(video_ids))}&key={urllib.parse.quote(api_key)}"
    )
    stats_data = fetch_json(stats_url)
    if stats_data:
        for st in stats_data.get("items", []):
            stats_map[st.get("id", "")] = st.get("statistics", {})

    clips = []
    for it in items:
        vid = it.get("id", {}).get("videoId")
        if not vid:
            continue
        sn = it.get("snippet", {})
        st = stats_map.get(vid, {})
        thumb = (sn.get("thumbnails", {}).get("medium") or sn.get("thumbnails", {}).get("default") or {}).get("url", "")
        clips.append({
            "videoId": vid,
            "platform": "YouTube",
            "title": html_lib.unescape(sn.get("title", ""))[:120],
            "channel": html_lib.unescape(sn.get("channelTitle", ""))[:60],
            "publishedAt": sn.get("publishedAt", ""),
            "thumbnail": thumb,
            "url": f"https://www.youtube.com/shorts/{vid}",
            "views": int(st.get("viewCount", 0) or 0),
            "likes": int(st.get("likeCount", 0) or 0),
        })
    return clips


def parse_campaign_page(entry: dict[str, Any]) -> dict[str, Any]:
    slug = entry["slug"]
    url = entry["url"]
    page_html = fetch_text(url)

    # Title
    m_h1 = re.search(r"<h1[^>]*>(.*?)</h1>", page_html, flags=re.S | re.I)
    title = " ".join(strip_tags(m_h1.group(1)).split()) if m_h1 else (entry.get("canonicalName") or entry["cardTitle"])

    # Meta description
    m_desc = re.search(r'<meta[^>]+name="description"[^>]+content="([^"]*)"', page_html, flags=re.I)
    meta_desc = html_lib.unescape(m_desc.group(1)).strip() if m_desc else ""

    # Thumbnail
    m_img = re.search(r'<meta[^>]+property="og:image"[^>]+content="([^"]+)"', page_html, flags=re.I)
    thumbnail = html_lib.unescape(m_img.group(1)).strip() if m_img else ""

    # Creator / Eyebrow ("A Reach Campaign · Powered by X")
    m_eye = re.search(r"A Reach Campaign[^<]*Powered by\s+([^<\"'\n]+)", page_html, flags=re.I)
    if not m_eye:
        m_eye = re.search(r"Powered by\s+([^<\"'\n.]+)", page_html, flags=re.I)
    creator = html_lib.unescape(m_eye.group(1)).strip().rstrip(".,;:") if m_eye else ""
    creator = re.sub(r"\s+", " ", creator).strip()

    # Sections
    summary_html = extract_section(page_html, "campaign-summary")
    req_html = extract_section(page_html, "requirements")
    res_html = extract_section(page_html, "resources")
    get_paid_html = extract_section(page_html, "get-paid")
    acct_html = extract_section(page_html, "account-creation")
    usa_html = extract_section(page_html, "targeting-usa")
    final_html = extract_section(page_html, "final-rules")
    faq_html = extract_section(page_html, "campaign-faq")

    summary_text = strip_tags(summary_html)
    req_text = strip_tags(req_html)
    final_text = strip_tags(final_html)
    get_paid_text = strip_tags(get_paid_html)
    usa_text = strip_tags(usa_html)
    acct_text = strip_tags(acct_html)
    full_text = "\n".join([title, meta_desc, summary_text, req_text, final_text, get_paid_text, usa_text, acct_text])

    # Summary key/value extraction
    pay_line = ""
    m_pay = re.search(r"Pay\s*\n([^\n]+)", summary_text, flags=re.I)
    if m_pay:
        pay_line = m_pay.group(1).strip()
    elif meta_desc:
        m_pm = re.search(r"(\$[\d.]+\s*per\s*1K\s*views)", meta_desc, flags=re.I)
        if m_pm:
            pay_line = m_pm.group(1)

    cpm = parse_money(pay_line) if ("1k" in pay_line.lower() or "per view" in pay_line.lower()) else None
    min_payout = None
    max_payout = None
    m_min = re.search(r"\$\s*([\d,]+(?:\.\d+)?)\s*min", pay_line, flags=re.I)
    if m_min:
        min_payout = float(m_min.group(1).replace(",", ""))
    m_max = re.search(r"\$\s*([\d,]+(?:\.\d+)?)\s*max", pay_line, flags=re.I)
    if m_max:
        max_payout = float(m_max.group(1).replace(",", ""))

    budget_summary = None
    m_bs = re.search(r"Budget\s*\n([^\n]+)", summary_text, flags=re.I)
    if m_bs:
        budget_summary = parse_money(m_bs.group(1))
    if budget_summary is None:
        budget_summary = entry.get("budgetHint") or parse_money(title)

    mvr = None
    m_mvr = re.search(r"Minimum views\s*\n([^\n]+)", summary_text, flags=re.I)
    if m_mvr:
        mvr = parse_int(m_mvr.group(1))
    if mvr is None:
        mvr = entry.get("mvrHint")

    platforms_line = ""
    m_pl = re.search(r"Platforms\s*\n([^\n]+)", summary_text, flags=re.I)
    if m_pl:
        platforms_line = m_pl.group(1)
    platforms = parse_platforms(platforms_line or full_text)

    # Requirements, hooks, red flags
    req_items = extract_list_items(req_html)
    final_items = extract_list_items(final_html)

    # Split "What to look for" hooks if present
    requirements = []
    hooks = []
    hooks_marker = re.search(r"What to look for:?(.*)$", req_html, flags=re.S | re.I)
    if hooks_marker:
        before_hooks = req_html[: hooks_marker.start()]
        requirements = extract_list_items(before_hooks)
        hooks = extract_list_items(hooks_marker.group(1))
    else:
        requirements = req_items

    # Resources & action links
    resources = extract_links(res_html)
    whop_url = ""
    discord_url = ""
    for m in re.finditer(r'href="(https://(?:whop\.com|discord\.gg)/[^"]+)"', page_html, flags=re.I):
        href = html_lib.unescape(m.group(1))
        if "whop.com" in href and not whop_url:
            whop_url = href
        if "discord.gg" in href and not discord_url:
            discord_url = href

    # Live status check directly on campaign page
    is_live_page = bool(re.search(r"status\s*!==\s*'live'|class=\"[^\"]*status[^\"]*\"[^>]*>\s*Live\s*<", page_html, flags=re.I))
    status = entry["status"]
    if re.search(r"\bCampaign\s+Ended\b|data-status=\"ended\"|>\s*Ended\s*<", page_html, flags=re.I):
        status = "ended"
    elif is_live_page and status != "ended":
        status = "live"

    # Fetch live budget API for live campaigns (and mark ended campaigns cleanly)
    budget_data = fetch_json(f"{BASE_URL}/api/budget/{slug}") if status == "live" else None
    budget_total = float(budget_data.get("budget")) if (budget_data and budget_data.get("budget") is not None) else (budget_summary or 0.0)
    if status == "ended" and budget_data is None:
        budget_spent = budget_total
        budget_remaining = 0.0
        spent_pct = 100.0 if budget_total > 0 else 0.0
    else:
        budget_spent = float(budget_data.get("spent")) if (budget_data and budget_data.get("spent") is not None) else 0.0
        budget_remaining = max(0.0, round(budget_total - budget_spent, 2))
        spent_pct = round(min(100.0, (budget_spent / budget_total) * 100.0), 1) if budget_total > 0 else 0.0
    budget_updated = (budget_data or {}).get("updatedAt", "")

    if not pay_line:
        m_card_pay = re.search(r"Ended\s*·\s*(.+)$", entry.get("cardText", ""), flags=re.I)
        if m_card_pay:
            pay_line = m_card_pay.group(1).strip()
            if "1k" in pay_line.lower() and cpm is None:
                cpm = parse_money(pay_line)

    deal_type = detect_deal_type(title, pay_line, full_text)
    logo_rule = detect_logo_rule(full_text)
    primary_category, categories = detect_categories(slug, title, creator, summary_text, logo_rule)
    hashtags = extract_hashtags(req_text + "\n" + full_text[:2500])
    submit_window = extract_submit_window(full_text)
    duration = extract_duration(req_text)
    audience = extract_audience(req_text + "\n" + usa_text)
    red_flags = extract_red_flags(requirements, final_items)

    # Extract concise aspect ratio & caption rules
    aspect_ratio = "9:16" if "9:16" in req_text else ""
    captions_required = bool(re.search(r"(burned[- ]in|on[- ]screen|auto)?\s*captions?", req_text, flags=re.I))

    return {
        "id": f"reach:{slug}",
        "slug": slug,
        "source": "reachclipping",
        "sourceName": "Reach Clipping",
        "title": title,
        "creator": creator or slug,
        "status": status,
        "dealType": deal_type,
        "primaryCategory": primary_category,
        "categories": categories,
        "url": url,
        "whopUrl": whop_url,
        "discordUrl": discord_url,
        "thumbnail": thumbnail,
        "payLabel": pay_line or ("Pool split by views" if deal_type == "pool" else "Per view"),
        "cpm": cpm,
        "minPayout": min_payout,
        "maxPayout": max_payout,
        "mvr": mvr,
        "budget": {
            "total": round(budget_total, 2),
            "spent": round(budget_spent, 2),
            "remaining": budget_remaining,
            "spentPct": spent_pct,
            "currency": (budget_data or {}).get("currency", "USD"),
            "hasLiveApi": budget_data is not None,
            "source": (budget_data or {}).get("source", ""),
            "updatedAt": budget_updated,
        },
        "platforms": platforms,
        "logoRule": logo_rule,
        "aspectRatio": aspect_ratio,
        "duration": duration,
        "captionsRequired": captions_required,
        "submitWindow": submit_window,
        "audienceReq": audience,
        "hashtags": hashtags,
        "requirements": requirements[:18],
        "finalRules": final_items[:10],
        "redFlags": red_flags,
        "hooks": hooks[:10],
        "resources": resources[:12],
        "competitorSearch": build_competitor_search(title, creator, slug, hashtags),
        "competitorClips": [],
        "summary": meta_desc,
        "faq": " ".join(strip_tags(faq_html).split())[:350],
    }


def load_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return default


def build_alerts(
    prev_map: dict[str, dict[str, Any]],
    current: list[dict[str, Any]],
    now_iso: str,
    existing_alerts: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    new_alerts: list[dict[str, Any]] = []
    first_run = len(prev_map) == 0

    for c in current:
        cid = c["id"]
        old = prev_map.get(cid)
        b = c["budget"]

        # New live campaign detected
        if c["status"] == "live" and old is None:
            if first_run:
                # On initial seed, highlight top fresh live campaigns and low-budget warnings
                if b["total"] >= 5000 and b["spentPct"] < 50:
                    new_alerts.append({
                        "id": f"fresh:{cid}:{now_iso[:10]}",
                        "type": "fresh_budget",
                        "severity": "info",
                        "campaignId": cid,
                        "category": c["primaryCategory"],
                        "title": f"🟢 Fresh बजट: {c['title']}",
                        "message": f"${b['total']:,.0f} में से ${b['remaining']:,.0f} बाकी है ({b['spentPct']}% खर्च) · {c['payLabel']}",
                        "url": c["url"],
                        "timestamp": now_iso,
                    })
                elif b["spentPct"] >= 70:
                    new_alerts.append({
                        "id": f"low:{cid}:{now_iso[:10]}",
                        "type": "low_budget",
                        "severity": "warning",
                        "campaignId": cid,
                        "category": c["primaryCategory"],
                        "title": f"⚠️ कम बजट Alert: {c['title']}",
                        "message": f"सिर्फ़ ${b['remaining']:,.0f} बचा है ({b['spentPct']}% खर्च हो चुका)। जल्दी करें या skip करें।",
                        "url": c["url"],
                        "timestamp": now_iso,
                    })
            else:
                new_alerts.append({
                    "id": f"new:{cid}:{now_iso}",
                    "type": "new_campaign",
                    "severity": "high",
                    "campaignId": cid,
                    "category": c["primaryCategory"],
                    "title": f"🚀 नया Campaign ({c['primaryCategory'].upper()}): {c['title']}",
                    "message": f"कुल बजट ${b['total']:,.0f} · {c['payLabel']} · {', '.join(c['platforms']) or 'Multi-platform'}",
                    "url": c["url"],
                    "timestamp": now_iso,
                })
            continue

        if old is None:
            continue

        # Status change live -> ended
        if old.get("status") == "live" and c["status"] == "ended":
            new_alerts.append({
                "id": f"ended:{cid}:{now_iso}",
                "type": "ended",
                "severity": "neutral",
                "campaignId": cid,
                "category": c["primaryCategory"],
                "title": f"🛑 Campaign खत्म हुआ: {c['title']}",
                "message": "Live से Archive में shift कर दिया गया।",
                "url": c["url"],
                "timestamp": now_iso,
            })

        # Budget crossed 70% or 90% threshold OR burned noticeably since last sync
        if c["status"] == "live" and b["total"] > 0:
            old_pct = float((old.get("budget") or {}).get("spentPct", 0))
            old_spent = float((old.get("budget") or {}).get("spent", 0))
            spent_delta = round(b["spent"] - old_spent, 2)

            if old_pct < 90 <= b["spentPct"]:
                new_alerts.append({
                    "id": f"crit:{cid}:{now_iso}",
                    "type": "critical_budget",
                    "severity": "danger",
                    "campaignId": cid,
                    "category": c["primaryCategory"],
                    "title": f"🚨 90%+ बजट खत्म: {c['title']}",
                    "message": f"सिर्फ़ ${b['remaining']:,.0f} बचा है (${b['total']:,.0f} में से, {b['spentPct']}% spent)।",
                    "url": c["url"],
                    "timestamp": now_iso,
                })
            elif old_pct < 70 <= b["spentPct"]:
                new_alerts.append({
                    "id": f"low:{cid}:{now_iso}",
                    "type": "low_budget",
                    "severity": "warning",
                    "campaignId": cid,
                    "category": c["primaryCategory"],
                    "title": f"⚠️ 70%+ बजट खत्म: {c['title']}",
                    "message": f"अब ${b['remaining']:,.0f} बचा है (${b['total']:,.0f} में से, {b['spentPct']}% spent)।",
                    "url": c["url"],
                    "timestamp": now_iso,
                })
            elif spent_delta >= 50:
                new_alerts.append({
                    "id": f"burn:{cid}:{now_iso}",
                    "type": "budget_burn",
                    "severity": "info",
                    "campaignId": cid,
                    "category": c["primaryCategory"],
                    "title": f"📉 बजट कम हुआ: {c['title']}",
                    "message": f"पिछले sync से ${spent_delta:,.0f} खर्च हुआ · अब ${b['remaining']:,.0f} बचा है ({b['spentPct']}% used)।",
                    "url": c["url"],
                    "timestamp": now_iso,
                })

            # Budget topped up (increased by >= $100)
            old_total = float((old.get("budget") or {}).get("total", 0))
            if b["total"] - old_total >= 100:
                new_alerts.append({
                    "id": f"topup:{cid}:{now_iso}",
                    "type": "budget_increase",
                    "severity": "high",
                    "campaignId": cid,
                    "category": c["primaryCategory"],
                    "title": f"💰 बजट बढ़ा (Top-Up): {c['title']}",
                    "message": f"बजट ${old_total:,.0f} से बढ़कर ${b['total']:,.0f} हो गया!",
                    "url": c["url"],
                    "timestamp": now_iso,
                })

    if first_run:
        live_count = sum(1 for c in current if c["status"] == "live")
        new_alerts.insert(0, {
            "id": f"init:{now_iso[:10]}",
            "type": "system",
            "severity": "high",
            "campaignId": "",
            "category": "all",
            "title": f"Live Sync Active: {live_count} Active Campaigns Loaded",
            "message": "Auto-categorized into Podcast, Logo/Brand, Gaming/GTA & YouTubers/Streamers.",
            "url": f"{BASE_URL}/campaigns",
            "timestamp": now_iso,
        })

    # Deduplicate by id, newest first
    merged = new_alerts + existing_alerts
    deduped = []
    seen = set()
    for a in merged:
        aid = a.get("id")
        if aid in seen:
            continue
        seen.add(aid)
        deduped.append(a)
    return deduped[:MAX_ALERTS]


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    now_iso = utc_now_iso()

    prev_payload = load_json(CAMPAIGNS_FILE, {"campaigns": []})
    prev_map = {c["id"]: c for c in prev_payload.get("campaigns", [])}
    existing_alerts = load_json(ALERTS_FILE, {"alerts": []}).get("alerts", [])

    print(f"[{now_iso}] Fetching Reach Clipping directory...")
    directory = parse_directory()
    live_entries = [e for e in directory if e["status"] == "live"]
    ended_entries = [e for e in directory if e["status"] == "ended"][:MAX_ENDED_ARCHIVE]
    selected = live_entries + ended_entries
    print(f"Found {len(live_entries)} live and {len(ended_entries)} archived campaigns to sync.")

    yt_api_key = os.getenv("YOUTUBE_API_KEY", "").strip()
    if yt_api_key:
        print("YOUTUBE_API_KEY detected: fetching live competitor YouTube Shorts for active campaigns...")

    campaigns: list[dict[str, Any]] = []
    errors = 0
    for idx, entry in enumerate(selected, 1):
        try:
            item = parse_campaign_page(entry)
            prev = prev_map.get(item["id"])
            item["firstSeenAt"] = prev.get("firstSeenAt", now_iso) if prev else now_iso
            item["lastSyncedAt"] = now_iso
            item["isNew"] = (prev is None) if len(prev_map) > 0 else False

            if yt_api_key and item["status"] == "live":
                q = (item.get("competitorSearch") or {}).get("query", "")
                yt_clips = fetch_youtube_competitor_clips(yt_api_key, q, max_results=6)
                item["competitorClips"] = yt_clips or (prev.get("competitorClips", []) if prev else [])
            elif prev and prev.get("competitorClips"):
                item["competitorClips"] = prev.get("competitorClips", [])

            # Track budget movement since last sync so user sees whose budget is dropping!
            if prev and item["status"] == "live":
                old_b = prev.get("budget") or {}
                old_spent = float(old_b.get("spent", 0))
                old_total = float(old_b.get("total", 0))
                spent_delta = round(item["budget"]["spent"] - old_spent, 2)
                total_delta = round(item["budget"]["total"] - old_total, 2)
                if spent_delta != 0 or total_delta != 0:
                    item["budget"]["prevSpent"] = old_spent
                    item["budget"]["spentDelta"] = spent_delta
                    item["budget"]["totalDelta"] = total_delta
                    item["budget"]["changedAt"] = now_iso
                else:
                    # Keep last meaningful change visible until a new change arrives
                    item["budget"]["prevSpent"] = old_b.get("prevSpent", old_spent)
                    item["budget"]["spentDelta"] = float(old_b.get("spentDelta", 0))
                    item["budget"]["totalDelta"] = float(old_b.get("totalDelta", 0))
                    item["budget"]["changedAt"] = old_b.get("changedAt", "")
            else:
                item["budget"].setdefault("prevSpent", item["budget"]["spent"])
                item["budget"].setdefault("spentDelta", 0.0)
                item["budget"].setdefault("totalDelta", 0.0)
                item["budget"].setdefault("changedAt", "")

            campaigns.append(item)
            print(
                f"  [{idx}/{len(selected)}] {item['status'].upper():5s} | "
                f"{item['primaryCategory']:8s} | {item['logoRule']:11s} | "
                f"${item['budget']['remaining']:>8,.0f} left | {item['slug']}"
            )
        except Exception as exc:
            errors += 1
            print(f"  [{idx}/{len(selected)}] ERROR {entry['slug']}: {exc}", file=sys.stderr)
            prev = prev_map.get(f"reach:{entry['slug']}")
            if prev:
                campaigns.append(prev)

    if not campaigns:
        print("No campaigns fetched; keeping existing files.", file=sys.stderr)
        return 1

    # Compute summary stats
    live = [c for c in campaigns if c["status"] == "live"]
    category_counts: dict[str, int] = {}
    for c in live:
        cat = c["primaryCategory"]
        category_counts[cat] = category_counts.get(cat, 0) + 1

    alerts = build_alerts(prev_map, campaigns, now_iso, existing_alerts)

    output = {
        "updatedAt": now_iso,
        "source": f"{BASE_URL}/campaigns",
        "stats": {
            "liveCount": len(live),
            "endedCount": sum(1 for c in campaigns if c["status"] == "ended"),
            "totalLiveBudget": round(sum(c["budget"]["total"] for c in live), 2),
            "totalLiveRemaining": round(sum(c["budget"]["remaining"] for c in live), 2),
            "categoryCounts": category_counts,
            "syncErrors": errors,
        },
        "campaigns": campaigns,
    }

    CAMPAIGNS_FILE.write_text(json.dumps(output, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    ALERTS_FILE.write_text(
        json.dumps({"updatedAt": now_iso, "alerts": alerts}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )

    print(f"Saved {len(campaigns)} campaigns to {CAMPAIGNS_FILE} and {len(alerts)} alerts to {ALERTS_FILE}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
