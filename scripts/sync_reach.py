#!/usr/bin/env python3
"""
Sync public campaign data and live budgets from reachclipping.com.
Zero external dependencies (Python 3 stdlib only) — designed for GitHub Actions & GitHub Pages.
"""

from __future__ import annotations

import html as html_lib
import json
import math
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
CAMPAIGNS_FILE = DATA_DIR / "campaigns.json"
ALERTS_FILE = DATA_DIR / "alerts.json"
WATCHLIST_CONFIG = ROOT / "watchlist_channels.json"
WATCHLIST_OUT = DATA_DIR / "watchlist_videos.json"

CORE_NICHES = {"podcast", "logo", "gaming", "youtuber"}
MAX_BUDGET_HISTORY = 48

BASE_URL = "https://reachclipping.com"
USER_AGENT = "ClippingCommandCenter/1.0 (+github-pages-sync)"
REQUEST_TIMEOUT = 15
MAX_ENDED_ARCHIVE = 15
MAX_ALERTS = 150

# Auto-categorization rules (easy to customize!)
CATEGORY_RULES: list[tuple[str, list[str]]] = [
    ("reposting", [
        "reposting", "repost campaign", "repost", "mirroring",
    ]),
    ("music", [
        "song clipping", "song", "music", "audio promo", "sound campaign",
        "aura edits", "aura edit", "coco jones", "album", "single",
    ]),
    ("sports", [
        "sports", "nba", "lebron", "cfb", "nfl", "ufc", "mma", "boxing",
        "football", "basketball", "clash x hoh", "house of highlights", "hoh",
        "arman tsarukyan", "sean o'malley", "shannon briggs", "benavidez",
        "double coverage", "agatha", "topps",
    ]),
    ("podcast", [
        "podcast", "podcasts", "mindful", "threadguy", "brez", "interview",
        "episode", "talk show", "conversation", "clip the pod", "20vc",
        "gurudev", "joe rogan",
    ]),
    ("gaming", [
        "fortnite", "gta", "gaming", "game", "gameplay", "roblox", "minecraft",
        "valorant", "cod", "warzone", "call of duty", "fifa", "fc25", "fc26",
        "esports", "clix", "jynxzi", "absorber", "ohnepixel", "caedrel",
        "sypherpk", "nogla", "twitch", "kick", "dune awakening", "atomic heart",
    ]),
    ("logo", [
        "logo", "watermark", "branding", "buffalo wild wings", "bww", "expedia",
        "jbl", "tapcaps", "sponsor", "brand deal", "girlies cup", "kitsch",
        "modo rips", "boxabl", "product", "app promo", "banner",
    ]),
    ("business", [
        "business", "finance", "crypto", "investing", "trading", "startup",
        "venture", "saas", "ai tool", "higgsfield", "boxabl", "pbinvesting",
        "technology", "ios app", "mobile app", "coaching", "consulting",
    ]),
    ("entertainment", [
        "entertainment", "movie", "movies", "film", "trailer", "tv show",
        "documentary", "netflix", "lifestyle", "health", "wellness", "beauty",
        "news", "politics", "current events", "language learning", "education",
    ]),
    ("youtuber", [
        "ishowspeed", "speed", "jasontheween", "jason", "yugi", "yusuf",
        "yusuf7n", "lacy", "yourrage", "silky", "emiru", "marlon", "lanah",
        "hamden sisters", "sisters", "youtuber", "creator", "vlog", "core",
        "tjr", "hunter vess", "pilat", "reach clipping", "stevewilldoit",
        "bad taste", "sorted food", "jake paul", "fomo", "airrack", "streamer",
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
    if "facebook" in lower or "fb" in lower:
        found.append("Facebook")
    return found


def detect_campaign_format(title: str, description: str, deal_type: str, logo_rule: str) -> str:
    blob = f"{title} {description}".lower()
    if "watermark" in blob or logo_rule == "required":
        return "watermark"
    if "reposting" in blob or "repost campaign" in blob:
        return "reposting"
    if "song clipping" in blob or "watermark + song" in blob or "sound campaign" in blob:
        return "music"
    if "aura edit" in blob:
        return "edits"
    if deal_type == "pool":
        return "pool"
    return "clipping"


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

    # Specific priority ordering for primary category so every campaign type stands out clearly
    if "reposting" in matched and "repost" in primary_blob:
        primary = "reposting"
    elif "logo" in matched and ("watermark" in primary_blob or logo_rule == "required"):
        primary = "logo"
    elif "podcast" in matched:
        primary = "podcast"
    elif "sports" in matched and any(k in primary_blob for k in ("clash x hoh", "lebron", "cfb", "youngla", "arman", "double coverage", "shannon briggs", "sports")):
        primary = "sports"
    elif "music" in matched and any(k in primary_blob for k in ("song", "music", "aura edit", "coco jones")):
        primary = "music"
    elif "gaming" in matched and any(k in primary_blob for k in ("fortnite", "gta", "gaming", "game", "roblox", "minecraft", "valorant", "jynxzi", "absorber", "clix", "sypherpk", "ohnepixel", "dune awakening", "atomic heart")):
        primary = "gaming"
    elif "logo" in matched and any(k in primary_blob for k in ("buffalo wild wings", "bww", "expedia", "jbl", "tapcaps", "girlies cup", "boxabl", "kitsch", "modo rips", "topps")):
        primary = "logo"
    elif "business" in matched and any(k in secondary_blob for k in ("finance", "trading", "technology", "ios app", "mobile app", "business")):
        primary = "business"
    elif "youtuber" in matched:
        primary = "youtuber"
    elif "entertainment" in matched:
        primary = "entertainment"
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

    # Smart disambiguation for short/generic tags so YouTube returns real clipper uploads
    generic_overrides = {
        "core": "CORE streamer clips",
        "reach": "Reach Clipping campaign",
        "doublecoverage": "Double Coverage Shannon Briggs clips",
        "absorberfortnite": "Absorber Fortnite clips",
        "mikiagrawal": "Miki Agrawal Mindful Podcast",
        "themindfulpodcast": "The Mindful Podcast Miki Agrawal",
        "hamdensisters": "Hamden Sisters",
    }
    first_key = re.sub(r"[^a-z0-9]", "", primary_tag.lower())
    if first_key in generic_overrides:
        yt_query = generic_overrides[first_key]
        plain_query = yt_query
    elif clean_tags:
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


YT_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
# YouTube search `sp=` tokens: This Month + Sort by Views / Upload Date (Recent)
YT_SP_MONTH_VIEWS = "CAMSBggEEAEYAQ%3D%3D"
YT_SP_MONTH_RECENT = "CAISBAgCEAE%3D"


def _parse_yt_views(text: str) -> int:
    if not text:
        return 0
    s = text.lower().replace(",", "").replace("views", "").replace("view", "").strip()
    m = re.search(r"([\d.]+)\s*([kmb])?", s)
    if not m:
        return 0
    val = float(m.group(1))
    mult = {"k": 1_000, "m": 1_000_000, "b": 1_000_000_000}.get(m.group(2) or "", 1)
    return int(val * mult)


def _parse_yt_age_days(text: str) -> float | None:
    if not text:
        return None
    s = text.lower().strip()
    if "just now" in s or "moment" in s or "streamed" in s and "min" in s:
        return 0.05
    m = re.search(r"(\d+)\s*(min|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|month|months|y|yr|year|years)\b", s)
    if not m:
        return None
    n = int(m.group(1))
    unit = m.group(2)
    if unit.startswith("min"):
        return max(0.05, n / 1440.0)
    if unit.startswith("h"):
        return max(0.05, n / 24.0)
    if unit.startswith("d"):
        return float(n)
    if unit.startswith("w"):
        return float(n * 7)
    if unit.startswith("mo"):
        return float(n * 30)
    if unit.startswith("y"):
        return float(n * 365)
    return None


def _parse_yt_duration_sec(text: str) -> int:
    if not text:
        return 0
    parts = [p.strip() for p in text.split(":") if p.strip().isdigit()]
    secs = 0
    for p in parts:
        secs = secs * 60 + int(p)
    return secs


def _compute_viral_score(views: int, age_days: float, duration_sec: int) -> tuple[int, float]:
    safe_days = max(age_days, 0.5)
    vpd = round(views / safe_days, 1)
    vel_score = min(78.0, math.log10(max(vpd, 1.0)) * 14.5)
    recency_bonus = max(0.0, 12.0 * (1.0 - min(age_days, 30.0) / 30.0))
    if 0 < duration_sec <= 90:
        clip_bonus = 10.0
    elif 90 < duration_sec <= 240:
        clip_bonus = 6.0
    else:
        clip_bonus = 2.0
    return int(round(min(100.0, vel_score + recency_bonus + clip_bonus))), vpd


def _fetch_yt_html(url: str, timeout: int = 18) -> str:
    req = urllib.request.Request(
        url,
        headers={"User-Agent": YT_BROWSER_UA, "Accept-Language": "en-US,en;q=0.9"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def _parse_yt_initial_data(page_html: str, query: str) -> list[dict[str, Any]]:
    m = re.search(r"var ytInitialData\s*=\s*(\{.*?\});\s*</script>", page_html, re.DOTALL)
    if not m:
        return []
    try:
        data = json.loads(m.group(1))
    except json.JSONDecodeError:
        return []

    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    def add_clip(vid: str, title: str, channel: str, views_txt: str, pub_txt: str, dur_txt: str, is_short_hint: bool = False) -> None:
        if not vid or vid in seen_ids or not title:
            return
        age_days = _parse_yt_age_days(pub_txt)
        eff_age = age_days if age_days is not None else 15.0
        views = _parse_yt_views(views_txt)
        dur_sec = _parse_yt_duration_sec(dur_txt)
        if is_short_hint and dur_sec == 0:
            dur_sec = 45
            dur_txt = dur_txt or "Short"
        score, vpd = _compute_viral_score(views, eff_age, dur_sec)
        clip_kind = "short_clip" if (is_short_hint or (0 < dur_sec <= 90)) else ("mini_clip" if 0 < dur_sec <= 240 else "long_video")
        seen_ids.add(vid)
        items.append({
            "videoId": vid,
            "platform": "YouTube",
            "title": html_lib.unescape(title)[:130],
            "channel": html_lib.unescape(channel or "YouTube Creator")[:60],
            "publishedText": pub_txt or "Recent",
            "ageDays": round(eff_age, 2),
            "durationText": dur_txt or "",
            "durationSec": dur_sec,
            "clipKind": clip_kind,
            "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "url": f"https://www.youtube.com/shorts/{vid}" if clip_kind == "short_clip" else f"https://www.youtube.com/watch?v={vid}",
            "views": views,
            "viewsText": views_txt or f"{views:,} views",
            "viewsPerDay": vpd,
            "viralScore": score,
            "query": query,
            "likes": 0,
        })

    def walk(node: object) -> None:
        if isinstance(node, dict):
            vr = node.get("videoRenderer")
            if isinstance(vr, dict):
                vid = (vr.get("videoId") or "").strip()
                title = "".join(r.get("text", "") for r in vr.get("title", {}).get("runs", [])).strip()
                views_txt = (
                    vr.get("viewCountText", {}).get("simpleText")
                    or vr.get("shortViewCountText", {}).get("simpleText")
                    or ""
                )
                pub_txt = vr.get("publishedTimeText", {}).get("simpleText") or ""
                dur_txt = vr.get("lengthText", {}).get("simpleText") or ""
                channel = "".join(r.get("text", "") for r in vr.get("ownerText", {}).get("runs", [])).strip()
                nav_url = str(vr.get("navigationEndpoint", {}).get("commandMetadata", {}).get("webCommandMetadata", {}).get("url", ""))
                add_clip(vid, title, channel, views_txt, pub_txt, dur_txt, is_short_hint="/shorts/" in nav_url)
                return

            # Also parse YouTube Shorts shelf cards (`shortsLockupViewModel`)
            sl = node.get("shortsLockupViewModel")
            if isinstance(sl, dict):
                vid = (
                    sl.get("onTap", {})
                    .get("innertubeCommand", {})
                    .get("reelWatchEndpoint", {})
                    .get("videoId", "")
                    .strip()
                )
                if not vid:
                    m_vid = re.search(r"([A-Za-z0-9_-]{11})", str(sl.get("entityId", "")))
                    if m_vid:
                        vid = m_vid.group(1)
                meta = sl.get("overlayMetadata", {})
                title = str(meta.get("primaryText", {}).get("content", "")).strip()
                views_txt = str(meta.get("secondaryText", {}).get("content", "")).strip()
                add_clip(vid, title, "YouTube Shorts", views_txt, "Recent Short", "Short", is_short_hint=True)
                return

            for val in node.values():
                if isinstance(val, (dict, list)):
                    walk(val)
        elif isinstance(node, list):
            for el in node:
                walk(el)

    walk(data)
    items.sort(key=lambda x: (x["viralScore"], x["viewsPerDay"], x["views"]), reverse=True)
    return items


def fetch_youtube_competitor_no_key(query: str, max_results: int = 10) -> list[dict[str, Any]]:
    """Zero-API-key YouTube Shorts & video scanner (same ytInitialData method as yt-ranking-tracker)."""
    if not query:
        return []
    encoded = urllib.parse.quote_plus(query)
    collected: list[dict[str, Any]] = []
    seen: set[str] = set()
    for sp in (YT_SP_MONTH_VIEWS, YT_SP_MONTH_RECENT):
        url = f"https://www.youtube.com/results?search_query={encoded}&sp={sp}"
        try:
            page_html = _fetch_yt_html(url, timeout=18)
            rows = _parse_yt_initial_data(page_html, query)
            for r in rows:
                if r["videoId"] not in seen:
                    seen.add(r["videoId"])
                    collected.append(r)
        except Exception:
            continue
        if len(collected) >= max_results:
            break
    collected.sort(key=lambda x: (x["viralScore"], x["viewsPerDay"], x["views"]), reverse=True)
    return collected[:max_results]


def fetch_youtube_competitor_clips(api_key: str, query: str, max_results: int = 8) -> list[dict[str, Any]]:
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
        "campaignFormat": detect_campaign_format(title, meta_desc, deal_type, logo_rule),
        "requiresApplication": False,
        "isVerified": True,
        "creatorCount": None,
        "submissionCount": None,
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


CLIP_FARM_URL = "https://contentrewards.com/clip-farm"
DISCOVER_BASE_URL = "https://contentrewards.com/c/discover"
DISCOVER_NEWEST_URL = "https://contentrewards.com/c/discover?section=new&sort=newest"
# Always poll ?section=new&sort=newest FIRST so every newly launched campaign is caught immediately!
DISCOVER_FEED_URLS = [
    DISCOVER_NEWEST_URL,
    DISCOVER_BASE_URL,
]
# Targeted niche queries matching user's exact niches
DISCOVER_QUERIES = ["podcast", "gaming", "gta", "watermark", "logo", "ishowspeed", "repost"]


def _clean_cr_money_text(text: str) -> str:
    return re.sub(r"\$\s*\$+", "$", str(text or "")).replace("\u2066", "").replace("\u2069", "").strip()


def _extract_cr_campaigns_from_html(page_html: str) -> list[dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    for m in re.finditer(r"self\.__next_f\.push\(\[\d+,(\".*?\")\]\)</script>", page_html, re.S):
        s = m.group(1)
        if "budgetTotalRaw" not in s:
            continue
        try:
            dec = json.loads(s)
        except json.JSONDecodeError:
            continue
        for cm in re.finditer(r'"campaigns":\[', dec):
            try:
                arr, _ = json.JSONDecoder().raw_decode(dec[cm.end() - 1:])
                if isinstance(arr, list):
                    for c in arr:
                        if isinstance(c, dict) and c.get("id") and "budgetTotalRaw" in c:
                            found[str(c["id"])] = c
            except (json.JSONDecodeError, ValueError):
                continue
    return list(found.values())


def _normalize_cr_campaign(raw: dict[str, Any], default_source: str = "discover") -> dict[str, Any] | None:
    cid = str(raw.get("id") or "").strip()
    if not cid:
        return None
    title = _clean_cr_money_text(raw.get("title") or "")
    desc = str(raw.get("description") or "").strip()
    brand = _clean_cr_money_text(raw.get("brand") or "")
    handle = str(raw.get("organizationProfileHandle") or "").strip().lower()
    is_clipfarm = handle == "clip-farm" or "clip farm" in brand.lower() or default_source == "clipfarm"
    source_key = "clipfarm" if is_clipfarm else "discover"
    source_name = "Clip Farm (Content Rewards)" if is_clipfarm else (f"{brand} (CR Discover)" if brand else "Content Rewards Discover")

    group = raw.get("group") or {}
    group_name = _clean_cr_money_text(group.get("name") or "")
    native_cat = str(raw.get("category") or "").strip()
    raw_type = str(raw.get("type") or "cpm").lower()
    deal_type = "pool" if "pool" in raw_type or "pool" in title.lower() else "per_view"

    budget_total = float(raw.get("budgetTotalRaw") or 0.0)
    budget_spent = float(raw.get("budgetSpentRaw") or 0.0)
    budget_rem = float(
        raw.get("availableBudgetRaw")
        if raw.get("availableBudgetRaw") is not None
        else max(0.0, budget_total - budget_spent)
    )
    spent_pct = float(
        raw.get("progressPercentage")
        if raw.get("progressPercentage") is not None
        else (round(min(100.0, (budget_spent / budget_total) * 100.0), 1) if budget_total > 0 else 0.0)
    )

    rate_raw = _clean_cr_money_text(raw.get("ratePer1kLabel") or "")
    cpm_val = float(raw.get("payoutSortRaw") or 0.0)
    cpm = cpm_val if cpm_val > 0 else None
    max_cents = raw.get("maxPayoutCents")
    max_payout = round(float(max_cents) / 100.0, 2) if max_cents else None
    pay_label = (
        f"{rate_raw} per 1K views"
        if rate_raw and deal_type != "pool"
        else (
            f"${budget_total:,.0f} prize pool"
            if deal_type == "pool"
            else (f"${cpm:.2f} per 1K views" if cpm else "Per view")
        )
    )

    plat_map = {
        "tiktok": "TikTok",
        "instagram": "Instagram",
        "youtube": "YouTube",
        "x": "X",
        "twitter": "X",
        "facebook": "Facebook",
    }
    platforms = []
    for p in (raw.get("platforms") or []):
        label = plat_map.get(str(p).lower())
        if label and label not in platforms:
            platforms.append(label)

    blob_low = f"{title} {desc} {native_cat}".lower()
    if "watermark" in blob_low or "logo required" in blob_low or "must include logo" in blob_low:
        logo_rule = "required"
    elif "no logo" in blob_low or "without logo" in blob_low:
        logo_rule = "banned"
    else:
        logo_rule = "unspecified"

    creator = (
        group_name
        or brand
        or re.split(r"\s+x\s+|\s+Official|\s+Pool|\s+Clipping|\s+Watermark|\s+Reposting", title, maxsplit=1)[0].strip()
        or "Content Rewards"
    )
    primary_cat, cats = detect_categories(cid, f"{title} {native_cat}", creator, desc, logo_rule)

    # Respect native Content Rewards categories cleanly
    nc_low = native_cat.lower()
    if "podcast" in nc_low:
        if "podcast" not in cats:
            cats.append("podcast")
        primary_cat = "podcast"
    elif nc_low in ("gaming", "roblox", "fortnite", "minecraft", "esports"):
        if "gaming" not in cats:
            cats.append("gaming")
        if primary_cat in ("other", "entertainment"):
            primary_cat = "gaming"
    elif nc_low in ("streamer",):
        if "youtuber" not in cats:
            cats.append("youtuber")
        if primary_cat in ("other", "entertainment"):
            primary_cat = "youtuber"
    elif nc_low in ("sports",):
        if "sports" not in cats:
            cats.append("sports")
        if primary_cat in ("other", "entertainment"):
            primary_cat = "sports"
    elif "music" in nc_low or "hip-hop" in nc_low:
        if "music" not in cats:
            cats.append("music")
        if primary_cat in ("other", "entertainment"):
            primary_cat = "music"
    elif nc_low in ("consumer brand", "beauty brand"):
        if "logo" not in cats:
            cats.append("logo")
        if primary_cat in ("other", "entertainment"):
            primary_cat = "logo"
    elif nc_low in ("finance", "trading", "business", "technology", "ios app", "mobile app", "coaching & consulting"):
        if "business" not in cats:
            cats.append("business")
        if primary_cat in ("other", "entertainment"):
            primary_cat = "business"
    elif nc_low in ("movies & tv", "documentary", "lifestyle", "health & wellness", "news & politics", "politics", "current events", "language learning", "entertainment"):
        if "entertainment" not in cats:
            cats.append("entertainment")
        if primary_cat == "other":
            primary_cat = "entertainment"

    ordered_cats = [primary_cat] + [x for x in cats if x != primary_cat]

    launched_ms = raw.get("launchedAtMs")
    launched_iso = ""
    if launched_ms:
        try:
            launched_iso = datetime.fromtimestamp(float(launched_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except (ValueError, OSError):
            launched_iso = ""

    clean_tag_base = re.sub(r"[^A-Za-z0-9]", "", title.split(" ")[0] if source_key == "discover" else creator)[:24]
    inferred_tags = [f"#{clean_tag_base}"] if clean_tag_base else []
    for m_hash in re.finditer(r"#([A-Za-z0-9_]{2,35})", f"{title} {desc}"):
        t = f"#{m_hash.group(1)}"
        if t not in inferred_tags:
            inferred_tags.append(t)

    yt_q = re.sub(r"\b(Campaign|Official|Clipping|Pool|Wave\s*\d+|Reposting|x\s+ClipFarm)\b", "", title, flags=re.I)
    yt_q = re.sub(r'["“”()]+', " ", yt_q)
    yt_q = re.sub(r"\s+", " ", yt_q).strip()

    req_list = []
    if desc:
        for s in re.split(r"(?<=[.!?])\s+", desc.replace("\n", " ").strip()):
            if s.strip():
                req_list.append(s.strip())
    if logo_rule == "required":
        req_list.append("Brand logo / watermark must be included in the video.")
    if raw.get("requiresApplication"):
        req_list.append("Application required before posting (pre-approval needed).")
    req_list.append(f"Platforms: {', '.join(platforms) or 'Check Content Rewards brief'}.")
    req_list.append("Full rules & source assets are inside the Content Rewards campaign page (Join to unlock).")

    red_flags = []
    if raw.get("requiresApplication"):
        red_flags.append("Pre-approval / Application required before submitting clips.")
    if logo_rule == "required":
        red_flags.append("Watermark / Logo MUST stay visible on every clip.")
    if spent_pct >= 70:
        red_flags.append(f"Low budget warning: {spent_pct:.1f}% already spent (${budget_rem:,.0f} remaining).")
    red_flags.append("Other creators' submissions are hidden by Content Rewards (use Other Clippers YT/IG/TT finder below).")

    slug_short = cid[:8]
    cs = build_competitor_search(title, creator, slug_short, inferred_tags)
    if yt_q:
        cs["query"] = yt_q
        q_enc = urllib.parse.quote_plus(yt_q)
        cs["links"]["youtubeViral"] = f"https://www.youtube.com/results?search_query={q_enc}&sp=CAMSAggE"
        cs["links"]["youtubeLatest"] = f"https://www.youtube.com/results?search_query={q_enc}&sp=CAISBAgCEAE%253D"

    return {
        "id": f"cr:{cid}",
        "slug": slug_short,
        "source": source_key,
        "sourceName": source_name,
        "agency": brand or ("Clip Farm" if is_clipfarm else "Content Rewards"),
        "title": title,
        "creator": creator,
        "nativeCategory": native_cat,
        "status": "live",
        "dealType": deal_type,
        "campaignFormat": detect_campaign_format(title, desc, deal_type, logo_rule),
        "requiresApplication": bool(raw.get("requiresApplication")),
        "isVerified": bool(raw.get("isVerified", False)),
        "creatorCount": int(raw.get("creatorCountRaw") or 0),
        "submissionCount": int(raw.get("submissionCountRaw") or 0),
        "primaryCategory": primary_cat,
        "categories": ordered_cats,
        "url": f"https://contentrewards.com/c/campaigns/{cid}",
        "whopUrl": "https://whop.com/clip-farm-official/" if is_clipfarm else "",
        "discordUrl": "https://discord.gg/clipfarm" if is_clipfarm else "",
        "thumbnail": str(raw.get("thumbnail") or ""),
        "payLabel": pay_label,
        "cpm": cpm,
        "minPayout": None,
        "maxPayout": max_payout,
        "mvr": None,
        "budget": {
            "total": round(budget_total, 2),
            "spent": round(budget_spent, 2),
            "remaining": round(budget_rem, 2),
            "spentPct": round(spent_pct, 2),
            "currency": "USD",
            "hasLiveApi": True,
            "source": "content-rewards",
            "updatedAt": utc_now_iso(),
        },
        "platforms": platforms,
        "logoRule": logo_rule,
        "aspectRatio": "9:16",
        "duration": "Check brief",
        "captionsRequired": True,
        "submitWindow": "Check brief",
        "audienceReq": "See Content Rewards brief",
        "hashtags": inferred_tags[:4],
        "requirements": req_list[:10],
        "finalRules": [],
        "redFlags": red_flags,
        "hooks": [],
        "resources": [
            {"label": "Clip Farm Page ↗", "url": CLIP_FARM_URL} if is_clipfarm else {"label": "CR Discover ↗", "url": DISCOVER_BASE_URL},
        ],
        "competitorSearch": cs,
        "competitorClips": [],
        "summary": desc[:320],
        "faq": "",
        "launchedAt": launched_iso,
    }


def fetch_clip_farm_campaigns() -> list[dict[str, Any]]:
    """Fetch public live campaigns from contentrewards.com/clip-farm."""
    req = urllib.request.Request(
        CLIP_FARM_URL,
        headers={"User-Agent": YT_BROWSER_UA, "Accept-Language": "en-US,en;q=0.9"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        page_html = resp.read().decode("utf-8", errors="ignore")
    raw_camps = _extract_cr_campaigns_from_html(page_html)
    out = []
    for raw in raw_camps:
        item = _normalize_cr_campaign(raw, default_source="clipfarm")
        if item:
            out.append(item)
    return out


def fetch_discover_campaigns() -> list[dict[str, Any]]:
    """Fetch public live campaigns from ?section=new&sort=newest FIRST, then Discover + niche queries."""
    dedup: dict[str, dict[str, Any]] = {}
    urls = list(DISCOVER_FEED_URLS) + [f"{DISCOVER_BASE_URL}?q={urllib.parse.quote_plus(q)}" for q in DISCOVER_QUERIES if q]
    for url in urls:
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": YT_BROWSER_UA, "Accept-Language": "en-US,en;q=0.9"},
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                page_html = resp.read().decode("utf-8", errors="ignore")
            for raw in _extract_cr_campaigns_from_html(page_html):
                cid = str(raw.get("id") or "").strip()
                if not cid or cid in dedup:
                    continue
                item = _normalize_cr_campaign(raw, default_source="discover")
                if item:
                    dedup[cid] = item
        except Exception as exc:
            print(f"  [DISCOVER {url}] WARN: {exc}", file=sys.stderr)
            continue
    return list(dedup.values())


def compute_opportunity_score(c: dict[str, Any]) -> tuple[int, str]:
    """Compute a 0-100 Pro Clipper Opportunity Score for any campaign."""
    if c.get("status") != "live":
        return 0, "skip"
    b = c.get("budget") or {}
    total = float(b.get("total") or 0)
    rem = float(b.get("remaining") or 0)
    spent_pct = float(b.get("spentPct") or 0)

    # Dead campaign penalty
    if total > 0 and (rem < 100 or spent_pct >= 96):
        return 8, "skip"

    score = 0.0
    # 1. CPM / Pay attractiveness (0..26)
    cpm = float(c.get("cpm") or 0)
    if c.get("dealType") == "pool":
        score += 22 if total >= 15000 else (18 if total >= 8000 else 13)
    elif cpm >= 2.0:
        score += 26
    elif cpm >= 1.5:
        score += 22
    elif cpm >= 1.0:
        score += 17
    elif cpm >= 0.7:
        score += 12
    elif cpm > 0:
        score += 7
    else:
        score += 10

    # 2. Budget freshness (0..24)
    fresh_pct = max(0.0, 100.0 - spent_pct)
    score += (fresh_pct / 100.0) * 24.0

    # 3. Remaining pool size (0..18)
    if rem >= 20000:
        score += 18
    elif rem >= 10000:
        score += 15
    elif rem >= 5000:
        score += 12
    elif rem >= 2000:
        score += 9
    elif rem >= 500:
        score += 5
    else:
        score += 1

    # 4. Competition / clipper count (0..14)
    creators = c.get("creatorCount")
    if creators is None:
        score += 8
    elif creators <= 30:
        score += 14
    elif creators <= 100:
        score += 10
    elif creators <= 250:
        score += 6
    else:
        score += 2

    # 5. Core niche match (0..10)
    cats = set(c.get("categories") or [c.get("primaryCategory")])
    if cats & CORE_NICHES:
        score += 10

    # 6. Direct join / no application bonus (0..8)
    if not c.get("requiresApplication"):
        score += 5
    mvr = c.get("mvr")
    if mvr is not None and mvr <= 10000:
        score += 3
    elif c.get("isVerified"):
        score += 2

    final = int(round(max(0, min(100, score))))
    tier = "gold" if final >= 80 else ("strong" if final >= 65 else ("ok" if final >= 45 else "skip"))
    return final, tier


def update_budget_history_and_burn(item: dict[str, Any], prev: dict[str, Any] | None, now_iso: str) -> None:
    """Maintain rolling budgetHistory snapshots and compute hourly/daily burn rate + ETA."""
    b = item["budget"]
    now_dt = datetime.fromisoformat(now_iso.replace("Z", "+00:00"))
    hist: list[dict[str, Any]] = list(((prev or {}).get("budget") or {}).get("history") or [])

    # Append snapshot only if empty or spent/total changed or >= 45 min elapsed
    should_append = not hist
    if hist:
        last = hist[-1]
        last_dt = datetime.fromisoformat(str(last["t"]).replace("Z", "+00:00"))
        elapsed_min = (now_dt - last_dt).total_seconds() / 60.0
        if float(last.get("spent", -1)) != b["spent"] or float(last.get("total", -1)) != b["total"] or elapsed_min >= 45:
            should_append = True
    if should_append:
        hist.append({"t": now_iso, "spent": round(b["spent"], 2), "total": round(b["total"], 2)})
        hist = hist[-MAX_BUDGET_HISTORY:]

    burn_per_hour = 0.0
    eta_hours = None
    if len(hist) >= 2:
        first = hist[0]
        last = hist[-1]
        try:
            dt_hrs = (
                datetime.fromisoformat(last["t"].replace("Z", "+00:00"))
                - datetime.fromisoformat(first["t"].replace("Z", "+00:00"))
            ).total_seconds() / 3600.0
            spent_diff = float(last["spent"]) - float(first["spent"])
            if dt_hrs >= 0.15 and spent_diff > 0:
                burn_per_hour = round(spent_diff / dt_hrs, 2)
                if burn_per_hour > 0 and b["remaining"] > 0:
                    eta_hours = round(b["remaining"] / burn_per_hour, 1)
        except Exception:
            pass

    b["history"] = hist
    b["burnPerHour"] = burn_per_hour
    b["burnPerDay"] = round(burn_per_hour * 24.0, 2)
    b["etaHours"] = eta_hours


def send_webhook_alerts(alerts: list[dict[str, Any]]) -> None:
    """Optionally push NEW / Top-Up / Critical alerts to Discord & Telegram via GitHub Secrets."""
    discord_url = os.getenv("DISCORD_WEBHOOK_URL", "").strip()
    tg_token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
    tg_chat = os.getenv("TELEGRAM_CHAT_ID", "").strip()
    if not discord_url and not (tg_token and tg_chat):
        return

    actionable = [
        a for a in alerts
        if a.get("type") in ("new_campaign", "budget_increase", "critical_budget")
    ][:5]
    if not actionable:
        return

    for a in actionable:
        text = f"**{a.get('title','')}**\n{a.get('message','')}\n{a.get('url','')}"
        if discord_url:
            try:
                body = json.dumps({"content": text[:1900]}).encode("utf-8")
                req = urllib.request.Request(
                    discord_url,
                    data=body,
                    headers={"Content-Type": "application/json", "User-Agent": USER_AGENT},
                )
                urllib.request.urlopen(req, timeout=10).read()
            except Exception as exc:
                print(f"  [DISCORD WARN] {exc}", file=sys.stderr)
        if tg_token and tg_chat:
            try:
                tg_text = f"{a.get('title','')}\n{a.get('message','')}\n{a.get('url','')}"
                body = urllib.parse.urlencode({"chat_id": tg_chat, "text": tg_text[:3900]}).encode("utf-8")
                req = urllib.request.Request(
                    f"https://api.telegram.org/bot{tg_token}/sendMessage",
                    data=body,
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                )
                urllib.request.urlopen(req, timeout=10).read()
            except Exception as exc:
                print(f"  [TELEGRAM WARN] {exc}", file=sys.stderr)


def _resolve_yt_channel_id(ref: str) -> tuple[str, str]:
    raw = str(ref or "").strip()
    if re.fullmatch(r"UC[A-Za-z0-9_-]{20,}", raw):
        return raw, raw
    url = raw if raw.startswith("http") else f"https://www.youtube.com/{raw if raw.startswith('@') else '@' + raw}"
    page = _fetch_yt_html(url, timeout=15)
    m = re.search(r'"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"', page) or re.search(r"channel_id=(UC[A-Za-z0-9_-]{20,})", page)
    if not m:
        raise ValueError(f"Could not resolve channel ID for {ref}")
    t = re.search(r'<meta property="og:title" content="([^"]+)"', page)
    return m.group(1), html_lib.unescape(t.group(1)) if t else raw


def sync_watchlist_channels(now_iso: str) -> None:
    """Sync top clipper YouTube channels via free official RSS feeds."""
    cfg = load_json(WATCHLIST_CONFIG, {"channels": []})
    refs = cfg.get("channels") or []
    results = []
    for ref in refs[:25]:
        try:
            ref_str = ref.get("ref") if isinstance(ref, dict) else str(ref)
            niche = ref.get("niche", "all") if isinstance(ref, dict) else "all"
            cid, title = _resolve_yt_channel_id(ref_str)
            rss_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}"
            xml_text = fetch_text(rss_url)
            root = ET.fromstring(xml_text)
            ns = {"atom": "http://www.w3.org/2005/Atom", "yt": "http://www.youtube.com/xml/schemas/2015", "media": "http://search.yahoo.com/mrss/"}
            vids = []
            for entry in root.findall("atom:entry", ns)[:6]:
                vid = (entry.findtext("yt:videoId", "", ns) or "").strip()
                vtitle = (entry.findtext("atom:title", "", ns) or "").strip()
                pub = (entry.findtext("atom:published", "", ns) or "").strip()
                stat = entry.find(".//media:statistics", ns)
                views = int(stat.attrib.get("views", 0)) if stat is not None else 0
                if vid:
                    vids.append({
                        "videoId": vid,
                        "title": vtitle,
                        "url": f"https://www.youtube.com/watch?v={vid}",
                        "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                        "publishedAt": pub,
                        "views": views,
                    })
            results.append({"channelId": cid, "title": title, "ref": ref_str, "niche": niche, "videos": vids})
        except Exception as exc:
            print(f"  [WATCHLIST WARN] {ref}: {exc}", file=sys.stderr)
    WATCHLIST_OUT.write_text(
        json.dumps({"updatedAt": now_iso, "channels": results}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )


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
        print("YOUTUBE_API_KEY detected: using official YouTube Data API v3 for competitor clips.")
    else:
        print("Using zero-API-key YouTube ytInitialData scanner (like yt-ranking-tracker) for competitor Shorts!")

    campaigns: list[dict[str, Any]] = []
    errors = 0
    for idx, entry in enumerate(selected, 1):
        try:
            item = parse_campaign_page(entry)
            prev = prev_map.get(item["id"])
            item["firstSeenAt"] = prev.get("firstSeenAt", now_iso) if prev else now_iso
            item["lastSyncedAt"] = now_iso
            item["isNew"] = (prev is None) if len(prev_map) > 0 else False

            if item["status"] == "live":
                cs = item.get("competitorSearch") or {}
                q = cs.get("query", "")
                if yt_api_key:
                    yt_clips = fetch_youtube_competitor_clips(yt_api_key, q, max_results=10)
                else:
                    # Prefer hashtag query; also fallback to creator clips if sparse
                    yt_clips = fetch_youtube_competitor_no_key(q, max_results=10)
                    if len(yt_clips) < 4 and item.get("creator"):
                        extra = fetch_youtube_competitor_no_key(f"{item['creator']} clips", max_results=6)
                        seen_vids = {v["videoId"] for v in yt_clips}
                        for ev in extra:
                            if ev["videoId"] not in seen_vids:
                                yt_clips.append(ev)
                                seen_vids.add(ev["videoId"])
                        yt_clips = yt_clips[:10]

                prev_clips = prev.get("competitorClips", []) if prev else []
                prev_vids = {v.get("videoId") for v in prev_clips}
                if yt_clips:
                    for v in yt_clips:
                        v["isNew"] = (v.get("videoId") not in prev_vids) if prev_vids else False
                        v.setdefault("firstSeenAt", now_iso)
                    item["competitorClips"] = yt_clips
                else:
                    item["competitorClips"] = prev_clips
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
                f"  [REACH {idx}/{len(selected)}] {item['status'].upper():5s} | "
                f"{item['primaryCategory']:9s} | {item['logoRule']:11s} | "
                f"${item['budget']['remaining']:>8,.0f} left | {item['slug']}"
            )
        except Exception as exc:
            errors += 1
            print(f"  [REACH {idx}/{len(selected)}] ERROR {entry['slug']}: {exc}", file=sys.stderr)
            prev = prev_map.get(f"reach:{entry['slug']}")
            if prev:
                campaigns.append(prev)

    # Sync Clip Farm + full Content Rewards Discover (deduped by campaign UUID & Reach URLs)
    seen_cr_ids: set[str] = set()
    reach_titles_norm = {re.sub(r"[^a-z0-9]", "", (c.get("title") or "").lower()) for c in campaigns if c.get("status") == "live"}

    def ingest_cr_list(label: str, items_list: list[dict[str, Any]], fetch_yt_limit: int = 20) -> None:
        yt_fetched = 0
        had_cr_prev = any(k.startswith("cr:") or k.startswith("clipfarm:") for k in prev_map)
        for c_idx, item in enumerate(items_list, 1):
            cid = item["id"]
            if cid in seen_cr_ids:
                continue
            # Avoid duplicating a live Reach campaign already listed directly from reachclipping.com
            tnorm = re.sub(r"[^a-z0-9]", "", (item.get("title") or "").lower())
            if item.get("agency", "").lower() == "reach" and tnorm in reach_titles_norm:
                continue
            seen_cr_ids.add(cid)

            # Match previous state across old "clipfarm:<uuid>" or new "cr:<uuid>" id
            legacy_id = cid.replace("cr:", "clipfarm:")
            prev = prev_map.get(cid) or prev_map.get(legacy_id)
            item["firstSeenAt"] = prev.get("firstSeenAt", item.get("launchedAt") or now_iso) if prev else (item.get("launchedAt") or now_iso)
            item["lastSyncedAt"] = now_iso
            item["isNew"] = (prev is None) if had_cr_prev else False

            # Track budget delta since last sync
            if prev:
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
                    item["budget"]["prevSpent"] = old_b.get("prevSpent", old_spent)
                    item["budget"]["spentDelta"] = float(old_b.get("spentDelta", 0))
                    item["budget"]["totalDelta"] = float(old_b.get("totalDelta", 0))
                    item["budget"]["changedAt"] = old_b.get("changedAt", "")
            else:
                item["budget"].setdefault("prevSpent", item["budget"]["spent"])
                item["budget"].setdefault("spentDelta", 0.0)
                item["budget"].setdefault("totalDelta", 0.0)
                item["budget"].setdefault("changedAt", "")

            # Prioritize zero-key YouTube competitor Shorts for core niches (keeps sync super fast!)
            prev_clips = prev.get("competitorClips", []) if prev else []
            is_core = item["primaryCategory"] in ("podcast", "logo", "gaming", "youtuber", "sports")
            should_fetch_yt = yt_fetched < fetch_yt_limit and (is_core or not prev_clips)
            if should_fetch_yt:
                q = (item.get("competitorSearch") or {}).get("query", "")
                if yt_api_key:
                    yt_clips = fetch_youtube_competitor_clips(yt_api_key, q, max_results=6)
                else:
                    yt_clips = fetch_youtube_competitor_no_key(q, max_results=6)
                yt_fetched += 1
                prev_vids = {v.get("videoId") for v in prev_clips}
                if yt_clips:
                    for v in yt_clips:
                        v["isNew"] = (v.get("videoId") not in prev_vids) if prev_vids else False
                        v.setdefault("firstSeenAt", now_iso)
                    item["competitorClips"] = yt_clips
                else:
                    item["competitorClips"] = prev_clips
            else:
                item["competitorClips"] = prev_clips

            campaigns.append(item)
        print(f"  [{label}] Ingested {len(items_list)} campaigns (YT scanned: {yt_fetched}).")

    print(f"[{now_iso}] Fetching Clip Farm (contentrewards.com/clip-farm)...")
    try:
        cf_items = fetch_clip_farm_campaigns()
        ingest_cr_list("CLIPFARM", cf_items, fetch_yt_limit=18)
    except Exception as exc:
        errors += 1
        print(f"  [CLIPFARM] ERROR: {exc}", file=sys.stderr)
        for pid, pval in prev_map.items():
            if pval.get("source") == "clipfarm":
                campaigns.append(pval)

    print(f"[{now_iso}] Fetching Content Rewards Discover (all public + niche queries)...")
    try:
        disc_items = fetch_discover_campaigns()
        ingest_cr_list("DISCOVER", disc_items, fetch_yt_limit=22)
    except Exception as exc:
        errors += 1
        print(f"  [DISCOVER] ERROR: {exc}", file=sys.stderr)
        for pid, pval in prev_map.items():
            if pval.get("source") == "discover":
                campaigns.append(pval)

    if not campaigns:
        print("No campaigns fetched; keeping existing files.", file=sys.stderr)
        return 1

    # Compute Opportunity Score + Budget Burn Rate / ETA for every campaign
    for c in campaigns:
        prev = prev_map.get(c["id"]) or prev_map.get(c["id"].replace("cr:", "clipfarm:"))
        if c["status"] == "live":
            update_budget_history_and_burn(c, prev, now_iso)
        opp_score, opp_tier = compute_opportunity_score(c)
        c["opportunityScore"] = opp_score
        c["opportunityTier"] = opp_tier

    # Sync optional Top Clippers YouTube RSS Watchlist
    sync_watchlist_channels(now_iso)

    # Compute summary stats
    live = [c for c in campaigns if c["status"] == "live"]
    category_counts: dict[str, int] = {}
    by_source: dict[str, int] = {}
    for c in live:
        cat = c["primaryCategory"]
        category_counts[cat] = category_counts.get(cat, 0) + 1
        src = c.get("source", "other")
        by_source[src] = by_source.get(src, 0) + 1

    alerts = build_alerts(prev_map, campaigns, now_iso, existing_alerts)
    newly_emitted = [a for a in alerts if a.get("id") not in {ea.get("id") for ea in existing_alerts}]
    if len(prev_map) > 0 and newly_emitted:
        send_webhook_alerts(newly_emitted)

    output = {
        "updatedAt": now_iso,
        "source": "reachclipping + clipfarm (contentrewards)",
        "stats": {
            "liveCount": len(live),
            "endedCount": sum(1 for c in campaigns if c["status"] == "ended"),
            "totalLiveBudget": round(sum(c["budget"]["total"] for c in live), 2),
            "totalLiveRemaining": round(sum(c["budget"]["remaining"] for c in live), 2),
            "categoryCounts": category_counts,
            "bySource": by_source,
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
