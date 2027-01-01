(() => {
  "use strict";

  const CORE_NICHES = new Set(["podcast", "logo", "gaming", "youtuber"]);

  const CATEGORY_META = {
    all: { label: "सभी Campaigns", icon: "🌐", cls: "cat-other" },
    core: { label: "मेरे मेन Niches", icon: "⭐", cls: "cat-other" },
    podcast: { label: "Podcast", icon: "🎙️", cls: "cat-podcast" },
    logo: { label: "Logo / Watermark", icon: "🏷️", cls: "cat-logo" },
    gaming: { label: "Gaming / GTA", icon: "🎮", cls: "cat-gaming" },
    youtuber: { label: "YouTubers & Streamers", icon: "📺", cls: "cat-youtuber" },
    sports: { label: "Sports & MMA", icon: "🏀", cls: "cat-sports" },
    music: { label: "Music & Edits", icon: "🎵", cls: "cat-music" },
    reposting: { label: "Reposting", icon: "🔁", cls: "cat-reposting" },
    business: { label: "Business & Tech", icon: "💼", cls: "cat-business" },
    entertainment: { label: "Movies / Lifestyle", icon: "🎬", cls: "cat-entertainment" },
    other: { label: "Other", icon: "📦", cls: "cat-other" },
  };

  const FORMAT_LABELS = {
    clipping: "✂️ Clipping",
    watermark: "🏷️ Watermark",
    reposting: "🔁 Reposting",
    music: "🎵 Song/Music",
    edits: "✨ Aura Edits",
    pool: "🏆 Pool",
  };

  const STORE_KEYS = {
    tracker: "clipradar_tracker_v1",
    manual: "clipradar_manual_campaigns_v1",
    clips: "clipradar_clips_v1",
    seenAlerts: "clipradar_seen_alerts_v1",
    seenCampaigns: "clipradar_seen_campaigns_v1",
    checks: "clipradar_checks_v1",
    lang: "clipradar_lang_v1",
    inspo: "clipradar_inspo_v1",
    theme: "clipradar_theme_v1",
  };

  const state = {
    payload: null,
    alerts: [],
    watchlistData: null,
    hideDead: true,
    activeCategory: "all",
    activeTimeWindow: "all",
    launchTabWindow: "all",
    exactDate: "",
    activeView: "campaigns",
    lang: loadStore(STORE_KEYS.lang, "hi"),
    tracker: loadStore(STORE_KEYS.tracker, {}),
    manualCampaigns: loadStore(STORE_KEYS.manual, []),
    clips: loadStore(STORE_KEYS.clips, []),
    seenAlerts: new Set(loadStore(STORE_KEYS.seenAlerts, [])),
    seenCampaigns: new Set(loadStore(STORE_KEYS.seenCampaigns, [])),
    checks: loadStore(STORE_KEYS.checks, {}),
    inspo: loadStore(STORE_KEYS.inspo, {}),
    openCampaignId: null,
    prevView: "campaigns",
    showAllAgencies: false,
  };

  const $ = (id) => document.getElementById(id);
  let updateAiStatusUi = () => {};

  function loadStore(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveStore(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      console.warn("Storage write failed:", e);
    }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtMoney(n) {
    const val = Number(n || 0);
    if (!Number.isFinite(val)) return "$0";
    return "$" + val.toLocaleString(undefined, { maximumFractionDigits: val < 10 && val > 0 ? 2 : 0 });
  }

  function fmtNum(n) {
    const val = Number(n || 0);
    if (val >= 1_000_000) return (val / 1_000_000).toFixed(val >= 10_000_000 ? 0 : 1) + "M";
    if (val >= 1_000) return (val / 1_000).toFixed(val >= 10_000 ? 0 : 1) + "K";
    return val.toLocaleString();
  }

  function timeAgo(iso) {
    if (!iso) return "—";
    const diff = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diff) || diff < 0) return "अभी-अभी";
    const min = Math.floor(diff / 60000);
    if (min < 1) return "अभी-अभी";
    if (min < 60) return `${min} मिनट पहले`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr} घंटे पहले`;
    const days = Math.floor(hr / 24);
    return `${days} दिन पहले`;
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  // Smart Hinglish converter for English clipping rules & requirements
  function toHinglish(raw) {
    const text = String(raw || "").trim();
    if (!text) return "";
    const low = text.toLowerCase();

    // Direct pattern translations for common Reach/Content Rewards rules
    if (/logos?\s+(?:of any kind\s+)?(?:are|is)\s+(?:not\s+allowed|prohibited|banned)|no\s+logos?\s+allowed/.test(low)) {
      return "🚫 किसी भी तरह का Logo / Watermark लगाना मना है।";
    }
    if (/must\s+include\s+(?:the\s+)?logo|logo\s+required|watermark\s+required/.test(low)) {
      return "🏷️ Video में Brand का Logo / Watermark लगाना ज़रूरी है।";
    }
    if (/one strike and you(?:'|’)?re out|removes you from every reach campaign/.test(low)) {
      return "⛔ One Strike = Permanent Ban! नियम तोड़ने या botting/AI पकड़े जाने पर सारी campaigns से हमेशा के लिए ban।";
    }
    if (/botting|manipulated in any way|fake views|engagement.*manipulat/.test(low)) {
      return "🚫 Fake views / botting / reposts / collab posts या views बढ़ाना सख़्त मना है।";
    }
    if (/ai[- ]generated content/.test(low)) {
      return "🤖 AI-generated content डालना मना है।";
    }
    if (/within\s+(\d+\s*(?:minutes?|mins?|hours?|hrs?))\s+of\s+posting/i.test(text)) {
      const m = text.match(/within\s+(\d+\s*(?:minutes?|mins?|hours?|hrs?))\s+of\s+posting/i);
      return `⏱️ Video पोस्ट करने के ${m[1]} के अंदर लिंक submit करना ज़रूरी है।`;
    }
    if (/vertical\s*9:16|aspect ratio.*9:16/.test(low) && /(\d+)\s*(?:to|-|–)\s*(\d+)\s*seconds?/.test(low)) {
      const dm = low.match(/(\d+)\s*(?:to|-|–)\s*(\d+)\s*seconds?/);
      const cap = /caption/.test(low) ? " और screen पर burned-in English captions ज़रूरी हैं।" : "।";
      return `📱 Video Vertical 9:16 (Reels/Shorts size) और ${dm[1]} से ${dm[2]} सेकंड लंबा होना चाहिए${cap}`;
    }
    if (/(\d+)%\s*(?:native\s+)?english[- ]speaking|audience must be at least\s*(\d+)%/.test(low)) {
      const pm = low.match(/(\d+)%/);
      return `🌍 कम से कम ${pm ? pm[1] : 50}% audience English-speaking देशों (USA, CA, UK, AU, NZ) से होनी चाहिए।`;
    }
    if (/vastly different niche|usual audience.*niche/.test(low)) {
      return "🎯 Account की पुरानी audience किसी बिल्कुल अलग niche की नहीं होनी चाहिए।";
    }
    if (/minimum view requirement|mvr|payouts? start once/.test(low)) {
      const vm = text.match(/([\d,]+)\s*views?/i);
      return `💰 Payout तभी शुरू होगा जब video कम से कम ${vm ? vm[1] : "MVR"} views पूरे कर ले और approve हो जाए।`;
    }
    if (/only be posted on|can only be posted/.test(low)) {
      const plats = [];
      if (low.includes("tiktok")) plats.push("TikTok");
      if (low.includes("instagram")) plats.push("Instagram Reels");
      if (low.includes("youtube")) plats.push("YouTube Shorts");
      if (/\bx\b|twitter/.test(low)) plats.push("X");
      return `📲 सिर्फ़ इन्हीं platforms पर डालें: ${plats.join(", ") || "allowed platforms"}।`;
    }
    if (/hashtags?/.test(low) && /#[A-Za-z0-9_]+/.test(text)) {
      const tags = text.match(/#[A-Za-z0-9_]+/g) || [];
      return `#️⃣ Caption में ये hashtags लगाना ज़रूरी है: ${tags.join(" ")}`;
    }
    if (/caption or text overlay.*must.*mention|must.*mention/.test(low)) {
      const cleaned = text
        .replace(/your caption or text overlay\s+must\s+mention/i, "")
        .replace(/must\s+mention/i, "")
        .trim();
      return `✍️ Caption या video के ऊपर text में ये नाम लिखना ज़रूरी है: ${cleaned}`;
    }
    if (/negative light/.test(low)) {
      return "⚠️ Creator या Podcast की negative image बनाने वाले clips मना हैं।";
    }
    if (/out-of-context|misleading edits|hate farming|rage-bait/.test(low)) {
      return "⚠️ Out-of-context, misleading edits, hate farming या rage-bait clips मना हैं।";
    }
    if (/health or medical claims|criticize other brands/.test(low)) {
      return "⚠️ Health/medical claims या किसी दूसरे brand का नाम लेकर बुराई करना मना है।";
    }
    if (/non-content-matching|repetitive/.test(low)) {
      return "🚫 Bar-bar एक जैसे thumbnails या topic से match न होने वाले captions मना हैं।";
    }
    if (/primary focus/.test(low)) {
      return "🎬 Main creator/topic video का मुख्य हिस्सा (primary focus) होना चाहिए।";
    }
    if (/only feature.*intro/.test(low)) {
      return "🚫 अगर main person सिर्फ़ intro में दिखे और बाकी edit में नहीं, तो video reject होगा।";
    }
    if (/must be sourced from|sourced from/.test(low)) {
      return `🎞️ Footage सिर्फ़ official source से लें: ${text.replace(/content\s+must\s+be\s+sourced\s+from/i, "").trim()}`;
    }
    if (/read every section/.test(low)) {
      return "📖 पहला clip डालने से पहले campaign का पूरा page ज़रूर पढ़ें।";
    }
    if (/meet every quality standard/.test(low)) {
      return "✅ Requirements में दिए गए हर quality standard को पूरा करना ज़रूरी है।";
    }

    // Fallback smart phrase-level Hinglish replacement (preserves exact names, numbers & hashtags!)
    return text
      .replace(/\bmust not\b/gi, "बिल्कुल नहीं होना चाहिए")
      .replace(/\bcannot be\b/gi, "नहीं हो सकता")
      .replace(/\bnot allowed\b/gi, "allowed नहीं है")
      .replace(/\bmust be\b/gi, "होना ज़रूरी है")
      .replace(/\bmust\b/gi, "ज़रूर")
      .replace(/\bdo not\b/gi, "मत करें:")
      .replace(/\bno\s+/gi, "मना है: ")
      .replace(/\bwill be rejected\b/gi, "reject हो जाएगा")
      .replace(/\bwon't be approved\b/gi, "approve नहीं होगा")
      .replace(/\bapproved for payout\b/gi, "payout के लिए approve")
      .replace(/\bburned-in captions\b/gi, "screen पर captions")
      .replace(/\bsubmitted videos?\b/gi, "submit किए video")
      .replace(/\bminimum view requirement\b/gi, "कम से कम views (MVR)")
      .replace(/\bbefore you post\b/gi, "post करने से पहले")
      .replace(/\bwithin\b/gi, "के अंदर")
      .replace(/\bof posting\b/gi, "post करने के")
      .replace(/\brequired\b/gi, "ज़रूरी");
  }

  function renderLocalizedText(raw) {
    if (state.lang === "en") return `<span class="req-hi">${esc(raw)}</span>`;
    const hi = toHinglish(raw);
    if (state.lang === "hi") return `<span class="req-hi">${esc(hi)}</span>`;
    return `<span class="req-hi">${esc(hi)}</span><span class="req-en">EN: ${esc(raw)}</span>`;
  }

  function getAllCampaigns() {
    const synced = state.payload?.campaigns || [];
    return [...state.manualCampaigns, ...synced];
  }

  function budgetClass(c) {
    if (c.status === "ended") return "fill-ended";
    const pct = Number(c.budget?.spentPct || 0);
    if (pct >= 70) return "fill-low";
    if (pct >= 50) return "fill-mid";
    return "fill-fresh";
  }

  function budgetDeltaHtml(c) {
    if (c.status === "ended") return `<span class="delta-flat">Campaign खत्म</span>`;
    const b = c.budget || {};
    const sd = Number(b.spentDelta || 0);
    const td = Number(b.totalDelta || 0);
    const when = b.changedAt ? ` (${timeAgo(b.changedAt)})` : "";
    if (td > 0) return `<span class="delta-up">▲ Top-Up +${fmtMoney(td)}${esc(when)}</span>`;
    if (sd > 0) return `<span class="delta-burn">▼ -${fmtMoney(sd)} खर्च हुआ${esc(when)}</span>`;
    if (b.hasLiveApi) return `<span class="delta-flat">• पिछले sync से change नहीं</span>`;
    return `<span class="delta-flat">• Manual / Directory डेटा</span>`;
  }

  function logoBadgeHtml(rule) {
    if (rule === "banned") return `<span class="badge badge-logo-banned">🚫 No Logo</span>`;
    if (rule === "required") return `<span class="badge badge-logo-ok">🏷️ Logo ज़रूरी</span>`;
    if (rule === "allowed") return `<span class="badge badge-logo-ok">✓ Logo Allowed</span>`;
    return "";
  }

  async function loadData(showFeedback = false) {
    try {
      const bust = `?t=${Date.now()}`;
      const [cRes, aRes, wRes] = await Promise.all([
        fetch(`data/campaigns.json${bust}`, { cache: "no-store" }),
        fetch(`data/alerts.json${bust}`, { cache: "no-store" }),
        fetch(`data/watchlist_videos.json${bust}`, { cache: "no-store" }).catch(() => null),
      ]);
      if (!cRes.ok) throw new Error(`campaigns.json HTTP ${cRes.status}`);
      state.payload = await cRes.json();
      state.alerts = aRes.ok ? (await aRes.json()).alerts || [] : [];
      state.watchlistData = wRes && wRes.ok ? await wRes.json() : { channels: [] };

      detectNewCampaignNotifications();
      renderAll();
      if (showFeedback) showToast("✓ ताज़ा campaign data load हो गया");
    } catch (err) {
      console.error(err);
      $("resultsCount").textContent = "data/campaigns.json load नहीं हुआ। GitHub Pages या local server पर खोलें।";
      showToast("Data load fail हुआ");
    }
  }

  function detectNewCampaignNotifications() {
    const live = (state.payload?.campaigns || []).filter((c) => c.status === "live");
    const firstVisit = state.seenCampaigns.size === 0;
    const newlyFound = [];

    for (const c of live) {
      if (!state.seenCampaigns.has(c.id)) {
        if (!firstVisit) newlyFound.push(c);
        state.seenCampaigns.add(c.id);
      }
    }
    saveStore(STORE_KEYS.seenCampaigns, [...state.seenCampaigns]);

    if (newlyFound.length > 0 && "Notification" in window && Notification.permission === "granted") {
      const first = newlyFound[0];
      new Notification(`🚀 नया Campaign: ${first.title}`, {
        body: `${CATEGORY_META[first.primaryCategory]?.label || first.primaryCategory} · ${fmtMoney(first.budget?.total)} बजट`,
      });
    }
  }

  function getUnreadAlerts() {
    return state.alerts.filter((a) => !state.seenAlerts.has(a.id));
  }

  function getCampaignTimestamp(c) {
    // Prefer exact server launch time (launchedAt); fallback to firstSeenAt only if missing
    const iso = c.launchedAt || c.firstSeenAt || "";
    const ms = iso ? new Date(iso).getTime() : 0;
    return { iso, ms: Number.isFinite(ms) ? ms : 0, isExact: Boolean(c.launchedAt) };
  }

  function istDateStr(ms) {
    if (!ms) return "";
    // Format YYYY-MM-DD in Asia/Kolkata (IST)
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    const map = {};
    parts.forEach((p) => { map[p.type] = p.value; });
    return `${map.year}-${map.month}-${map.day}`;
  }

  function fmtIstDateTime(ms) {
    if (!ms) return "—";
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
    }).format(new Date(ms)) + " IST";
  }

  function getIstDayBounds() {
    const nowMs = Date.now();
    const today = istDateStr(nowMs);
    const yesterday = istDateStr(nowMs - 86_400_000);
    return { nowMs, today, yesterday };
  }

  function matchesTimeWindow(c, windowKey, exactDate) {
    const { iso, ms } = getCampaignTimestamp(c);
    if (!ms) return windowKey === "all" && !exactDate;
    const { nowMs, today, yesterday } = getIstDayBounds();
    const ageHrs = (nowMs - ms) / 3_600_000;
    const cDay = istDateStr(ms);

    if (exactDate) return cDay === exactDate;
    if (windowKey === "all") return true;
    if (windowKey === "3h") return ageHrs >= -0.1 && ageHrs <= 3;
    if (windowKey === "7h") return ageHrs >= -0.1 && ageHrs <= 7;
    if (windowKey === "10h") return ageHrs >= -0.1 && ageHrs <= 10;
    if (windowKey === "24h") return ageHrs >= -0.1 && ageHrs <= 24;
    if (windowKey === "today") return cDay === today;
    if (windowKey === "yesterday") return cDay === yesterday;
    return true;
  }

  function launchStampHtml(c) {
    const { iso, ms, isExact } = getCampaignTimestamp(c);
    if (!ms) return "";
    const ageHrs = (Date.now() - ms) / 3_600_000;
    const isFresh = isExact && ageHrs <= 24;
    const prefix = isExact ? "🕒 Launch" : "👁️ Tracked";
    return `<div class="launch-stamp ${isFresh ? "" : "old"}">${prefix}: ${esc(timeAgo(iso))} · ${esc(fmtIstDateTime(ms))}</div>`;
  }

  function renderTimeCounts() {
    const statusMode = $("filterStatus")?.value || "live";
    const sourceMode = $("filterSource")?.value || "all";
    const pool = getAllCampaigns().filter((c) => {
      if (statusMode !== "all" && c.status !== statusMode) return false;
      if (sourceMode !== "all" && c.source !== sourceMode) return false;
      return true;
    });
    const keys = { all: pool.length, "3h": 0, "7h": 0, "10h": 0, "24h": 0, today: 0, yesterday: 0 };
    for (const c of pool) {
      if (matchesTimeWindow(c, "3h", "")) keys["3h"] += 1;
      if (matchesTimeWindow(c, "7h", "")) keys["7h"] += 1;
      if (matchesTimeWindow(c, "10h", "")) keys["10h"] += 1;
      if (matchesTimeWindow(c, "24h", "")) keys["24h"] += 1;
      if (matchesTimeWindow(c, "today", "")) keys.today += 1;
      if (matchesTimeWindow(c, "yesterday", "")) keys.yesterday += 1;
    }
    if ($("tcAll")) $("tcAll").textContent = keys.all;
    if ($("tc3h")) $("tc3h").textContent = keys["3h"];
    if ($("tc7h")) $("tc7h").textContent = keys["7h"];
    if ($("tc10h")) $("tc10h").textContent = keys["10h"];
    if ($("tc24h")) $("tc24h").textContent = keys["24h"];
    if ($("tcToday")) $("tcToday").textContent = keys.today;
    if ($("tcYesterday")) $("tcYesterday").textContent = keys.yesterday;
    if ($("launches24hCount")) $("launches24hCount").textContent = keys["24h"];
  }

  function renderLaunchesTimeline() {
    const wrap = $("launchesTimeline");
    const strip = $("launchesSummaryStrip");
    if (!wrap || !strip) return;

    const pickDate = $("launchTabDate")?.value || "";
    const catFilter = $("launchTabCat")?.value || "all";

    let live = getAllCampaigns().filter((c) => c.status === "live" && !window.ClipRadarPro?.isExhaustedOrEnded?.(c));
    const endedOrOut = getAllCampaigns().filter((c) => {
      if (!window.ClipRadarPro?.isExhaustedOrEnded?.(c)) return false;
      if (catFilter === "core") return (c.categories || [c.primaryCategory]).some((x) => CORE_NICHES.has(x));
      if (catFilter !== "all") return (c.categories || [c.primaryCategory]).includes(catFilter);
      return true;
    });
    if (catFilter === "core") {
      live = live.filter((c) => (c.categories || [c.primaryCategory]).some((x) => CORE_NICHES.has(x)));
    } else if (catFilter !== "all") {
      live = live.filter((c) => (c.categories || [c.primaryCategory]).includes(catFilter));
    }

    // Sort strictly by exact launch timestamp (exact launchedAt first, then firstSeenAt)
    live.sort((a, b) => {
      const ta = getCampaignTimestamp(a);
      const tb = getCampaignTimestamp(b);
      if (ta.isExact !== tb.isExact) return ta.isExact ? -1 : 1;
      return tb.ms - ta.ms;
    });

    const exactPool = live.filter((c) => c.launchedAt);
    const c3h = exactPool.filter((c) => matchesTimeWindow(c, "3h", ""));
    const c7h = exactPool.filter((c) => matchesTimeWindow(c, "7h", ""));
    const c10h = exactPool.filter((c) => matchesTimeWindow(c, "10h", ""));
    const c24h = exactPool.filter((c) => matchesTimeWindow(c, "24h", ""));
    const cToday = exactPool.filter((c) => matchesTimeWindow(c, "today", ""));
    const cYest = exactPool.filter((c) => matchesTimeWindow(c, "yesterday", ""));

    strip.innerHTML = `
      <div class="kpi-card accent-green"><span class="kpi-label">⚡ पिछले 3 घंटे (3h)</span><strong class="kpi-value">${c3h.length}</strong><span class="kpi-sub">बिल्कुल fresh launches</span></div>
      <div class="kpi-card accent-blue"><span class="kpi-label">🔥 पिछले 7 घंटे (7h)</span><strong class="kpi-value">${c7h.length}</strong><span class="kpi-sub">जल्दी join करने का मौका</span></div>
      <div class="kpi-card accent-blue"><span class="kpi-label">⏱️ पिछले 10 घंटे (10h)</span><strong class="kpi-value">${c10h.length}</strong><span class="kpi-sub">Same-day wave</span></div>
      <div class="kpi-card accent-purple"><span class="kpi-label">🌞 आज (Today IST)</span><strong class="kpi-value">${cToday.length}</strong><span class="kpi-sub">कल (Yesterday): ${cYest.length}</span></div>
    `;

    let groups;
    const ltLabels = {
      "3h": "⚡ पिछले 3 घंटे (Last 3 Hours)",
      "7h": "🔥 पिछले 7 घंटे (Last 7 Hours)",
      "10h": "⏱️ पिछले 10 घंटे (Last 10 Hours)",
      "24h": "📅 पिछले 24 घंटे (Last 24 Hours)",
      today: "🌞 आज Launch हुए (Today IST)",
      yesterday: "🌙 कल Launch हुए (Yesterday IST)",
    };
    if (pickDate) {
      const dayList = live.filter((c) => matchesTimeWindow(c, "all", pickDate));
      groups = [{ title: `📆 ${pickDate} को Launch हुए Campaigns (${dayList.length})`, items: dayList }];
    } else if (state.launchTabWindow && state.launchTabWindow !== "all") {
      const filtered = exactPool.filter((c) => matchesTimeWindow(c, state.launchTabWindow, ""));
      groups = [{ title: `${ltLabels[state.launchTabWindow] || state.launchTabWindow} · ${filtered.length}`, items: filtered }];
    } else {
      const shownIds = new Set();
      const takeUnique = (arr) => arr.filter((x) => {
        if (shownIds.has(x.id)) return false;
        shownIds.add(x.id);
        return true;
      });
      const g3 = takeUnique(c3h);
      const g7 = takeUnique(c7h);
      const g10 = takeUnique(c10h);
      const g24 = takeUnique(c24h);
      const gYest = takeUnique(cYest);
      const gEarlier = exactPool.filter((x) => !shownIds.has(x.id)).slice(0, 12);
      const gReach = live.filter((c) => !c.launchedAt);

      groups = [
        { title: `⚡ पिछले 3 घंटे (Last 3 Hours) · ${g3.length}`, items: g3 },
        { title: `🔥 3 से 7 घंटे पहले (Last 7 Hours) · ${g7.length}`, items: g7 },
        { title: `⏱️ 7 से 10 घंटे पहले (Last 10 Hours) · ${g10.length}`, items: g10 },
        { title: `📅 10 से 24 घंटे पहले (Last 24 Hours) · ${g24.length}`, items: g24 },
        { title: `🌙 कल (Yesterday IST) · ${gYest.length}`, items: gYest },
        { title: `🗓️ इससे पहले Launch हुए (Top 12) · ${gEarlier.length}`, items: gEarlier },
        { title: `🔵 Reach Clipping (Active Live — exact time site पर नहीं) · ${gReach.length}`, items: gReach },
        { title: `🏁 Ended / Budget Khatam (सबसे नीचे — Reference Only) · ${endedOrOut.length}`, items: endedOrOut, isEndedGroup: true },
      ];
    }

    wrap.innerHTML = groups.map((g) => `
      <div class="tl-group ${g.isEndedGroup ? "tl-group-ended" : ""}">
        <div class="tl-head"><h3>${esc(g.title)}</h3></div>
        ${g.items.length ? `<div class="campaign-grid ${g.isEndedGroup ? "ended-grid" : ""}">${g.items.map(buildCardHtml).join("")}</div>` : `<div class="tl-empty">इस समय में कोई नया campaign launch नहीं मिला। (Auto-sync हर ~15 मिनट में नया चेक करता है!)</div>`}
      </div>
    `).join("");
    bindCardEvents(wrap);
  }

  function renderAll() {
    renderKPIs();
    renderTimeCounts();
    renderCategories();
    renderCampaigns();
    renderLaunchesTimeline();
    renderClippersFeed();
    renderWatchlistChannels();
    renderAccounts();
    renderWatchlist();
    renderEarnings();
    renderSettings();
    renderAlertBanner();
    renderAlertsDrawer();
    window.ClipRadarPro?.renderFloatingTimer();
    if (state.openCampaignId) openDetailDrawer(state.openCampaignId);
  }

  function renderAccounts() {
    const grid = $("accountsGrid");
    if (!grid || !window.ClipRadarPro) return;
    const list = window.ClipRadarPro.getAccounts();
    grid.innerHTML = list.map((acc, idx) => {
      const meta = CATEGORY_META[acc.niche] || CATEGORY_META.other;
      const stLabel = acc.status === "active" ? "✅ Active" : acc.status === "warming" ? "🟡 Warming" : "🔴 Shadowban";
      return `
        <div class="account-card ${esc(acc.status || "active")}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <strong>${esc(acc.name)}</strong>
            <button class="btn btn-sm btn-ghost" data-del-acc="${idx}" title="हटाएं">✕</button>
          </div>
          <div class="muted" style="font-size:12px">${esc(acc.handle || "")}</div>
          <div class="badges-row">
            <span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label)}</span>
            <span class="plat-pill">${stLabel}</span>
            <span class="plat-pill">USA/T1: ${esc(acc.tier1Pct ?? 50)}%</span>
          </div>
        </div>
      `;
    }).join("");
    grid.querySelectorAll("[data-del-acc]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = window.ClipRadarPro.getAccounts();
        cur.splice(Number(btn.dataset.delAcc), 1);
        window.ClipRadarPro.saveAccounts(cur);
        renderAll();
        showToast("Account हटा दिया");
      });
    });
  }

  function renderWatchlistChannels() {
    const wrap = $("watchlistChannelsWrap");
    if (!wrap) return;
    const channels = state.watchlistData?.channels || [];
    if (!channels.length) {
      wrap.innerHTML = `<div class="tl-empty" style="grid-column:1/-1">अभी कोई channel add नहीं है — repo की <code>watchlist_channels.json</code> में top clippers के <code>@handle</code> जोड़ें (जैसे <code>{"ref": "@SomeClipper", "niche": "podcast"}</code>)।</div>`;
      return;
    }
    const cards = [];
    for (const ch of channels) {
      for (const v of (ch.videos || []).slice(0, 4)) {
        cards.push(`
          <article class="yt-card">
            <a class="yt-thumb-link" href="${esc(v.url)}" target="_blank" rel="noopener">
              <img src="${esc(v.thumbnail)}" alt="${esc(v.title)}" loading="lazy" />
              <div class="yt-play-hover"><div class="yt-play-circle">▶</div></div>
            </a>
            <div class="yt-body">
              <a class="yt-title" href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.title)}</a>
              <div class="yt-channel"><span>${esc(ch.title)}</span><span>${esc(timeAgo(v.publishedAt))}</span></div>
              <div class="yt-stats"><strong>${fmtNum(v.views || 0)} views</strong> · <span>${esc(ch.niche || "all")}</span></div>
            </div>
          </article>
        `);
      }
    }
    wrap.innerHTML = cards.join("") || `<div class="tl-empty">कोई वीडियो अभी उपलब्ध नहीं।</div>`;
  }

  function getAllCompetitorVideos() {
    const out = [];
    const liveCampaigns = (state.payload?.campaigns || []).filter((c) => c.status === "live");
    for (const c of liveCampaigns) {
      for (const v of c.competitorClips || []) {
        out.push({
          ...v,
          campaignId: c.id,
          campaignSlug: c.slug,
          campaignTitle: c.title,
          campaignCategory: c.primaryCategory,
          campaignTag: (c.hashtags || [])[0] || "",
          csLinks: c.competitorSearch?.links || {},
        });
      }
    }
    return window.ClipRadarPro ? window.ClipRadarPro.annotateOutliers(out) : out;
  }

  function buildYtVideoCardHtml(v, showCampaignChip = true) {
    const score = Number(v.viralScore || 0);
    const kind = v.clipKind || "long_video";
    const kindLabel = kind === "short_clip" ? "SHORT" : kind === "mini_clip" ? "MINI" : "VIDEO";
    const kindCls = kind === "short_clip" ? "" : kind === "mini_clip" ? "mini" : "long";
    const isSaved = (state.inspo[v.campaignId] || []).some((x) => x.url === v.url);
    const dur = v.durationText || (kind === "short_clip" ? "Short" : "");
    const viewsLabel = v.viewsText || (v.views ? `${fmtNum(v.views)} views` : "—");
    const vpdLabel = v.viewsPerDay ? `${fmtNum(v.viewsPerDay)}/day` : "";

    return `
      <article class="yt-card ${v.isNew ? "is-new" : ""}">
        <a class="yt-thumb-link" href="${esc(v.url)}" target="_blank" rel="noopener">
          <img src="${esc(v.thumbnail)}" alt="${esc(v.title)}" loading="lazy" />
          <div class="yt-play-hover"><div class="yt-play-circle">▶</div></div>
          <div class="yt-top-badges">
            <span class="yt-score-pill ${score < 50 ? "mid" : ""}">🔥 ${score}</span>
            <div style="display:flex;gap:4px;">
              ${v.outlierRatio ? `<span class="outlier-badge">💥 ${v.outlierRatio}x</span>` : ""}
              ${v.isNew ? `<span class="badge badge-new">NEW</span>` : ""}
              <span class="yt-kind-pill ${kindCls}">${kindLabel}</span>
            </div>
          </div>
          ${dur ? `<span class="yt-dur-pill">${esc(dur)}</span>` : ""}
        </a>
        <div class="yt-body">
          <a class="yt-title" href="${esc(v.url)}" target="_blank" rel="noopener">${esc(v.title)}</a>
          <div class="yt-channel">
            <span>${esc(v.channel || "YouTube Creator")}</span>
            <span>${esc(v.publishedText || "")}</span>
          </div>
          <div class="yt-stats">
            <strong>${esc(viewsLabel)}</strong>
            ${vpdLabel ? `· <span>${esc(vpdLabel)}</span>` : ""}
          </div>
          ${showCampaignChip ? `<button class="yt-camp-chip" data-cf-open-camp="${esc(v.campaignId)}">${esc(v.campaignSlug)} ${esc(v.campaignTag)}</button>` : ""}
          <div class="yt-actions">
            <a class="btn btn-sm btn-primary" href="${esc(v.url)}" target="_blank" rel="noopener">▶ देखें</a>
            <div class="btn-row-tight">
              <button class="btn btn-sm btn-ghost" data-cf-save="${esc(v.videoId)}" data-cf-camp="${esc(v.campaignId)}" data-cf-url="${esc(v.url)}" data-cf-title="${esc(v.title)}" title="Save inspiration">${isSaved ? "✅" : "⭐"}</button>
              ${v.csLinks?.instagramTag ? `<a class="btn btn-sm btn-ghost" href="${esc(v.csLinks.instagramTag)}" target="_blank" rel="noopener" title="IG Reels">IG</a>` : ""}
              ${v.csLinks?.tiktokTag ? `<a class="btn btn-sm btn-ghost" href="${esc(v.csLinks.tiktokTag)}" target="_blank" rel="noopener" title="TikTok">TT</a>` : ""}
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function bindYtVideoEvents(container) {
    container.querySelectorAll("[data-cf-open-camp]").forEach((btn) => {
      btn.addEventListener("click", () => openDetailDrawer(btn.dataset.cfOpenCamp));
    });
    container.querySelectorAll("[data-cf-save]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cid = btn.dataset.cfCamp;
        const url = btn.dataset.cfUrl;
        const note = btn.dataset.cfTitle.slice(0, 60);
        const arr = state.inspo[cid] || [];
        const exists = arr.findIndex((x) => x.url === url);
        if (exists >= 0) {
          arr.splice(exists, 1);
          showToast("Saved inspiration से हटाया");
        } else {
          arr.unshift({ url, note, platform: "YT Short", savedAt: new Date().toISOString() });
          showToast("⭐ Inspiration save हो गई!");
        }
        state.inspo[cid] = arr;
        saveStore(STORE_KEYS.inspo, state.inspo);
        renderClippersFeed();
        if (state.openCampaignId === cid) openDetailDrawer(cid, "otherClippersSection");
      });
    });
  }

  function renderClippersFeed() {
    const grid = $("cfGrid");
    if (!grid) return;
    const allVideos = getAllCompetitorVideos();
    $("clippersFeedCount").textContent = allVideos.length;

    // Populate campaign selector once while preserving current value
    const campSel = $("cfCampaign");
    const curCamp = campSel.value || "all";
    const liveCampaigns = (state.payload?.campaigns || []).filter((c) => c.status === "live");
    campSel.innerHTML = `<option value="all">Campaign: सभी Live (${allVideos.length} videos)</option>` +
      liveCampaigns.map((c) => `<option value="${esc(c.id)}">${esc(c.slug)} (${(c.competitorClips || []).length} clips)</option>`).join("");
    if ([...campSel.options].some((o) => o.value === curCamp)) campSel.value = curCamp;

    const q = $("cfSearch").value.trim().toLowerCase();
    const campFilter = campSel.value;
    const catFilter = $("cfCategory").value;
    const kindFilter = $("cfKind").value;
    const sortBy = $("cfSort").value;

    let list = allVideos.filter((v) => {
      if (campFilter !== "all" && v.campaignId !== campFilter) return false;
      if (catFilter !== "all" && v.campaignCategory !== catFilter) return false;
      if (kindFilter === "outlier" && !v.outlierRatio) return false;
      if (kindFilter === "new_only" && !v.isNew) return false;
      if (["short_clip", "mini_clip", "long_video"].includes(kindFilter) && v.clipKind !== kindFilter) return false;
      if (q) {
        const hay = `${v.title} ${v.channel} ${v.campaignTitle} ${v.campaignSlug} ${v.campaignTag} ${v.query}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === "vpd") return Number(b.viewsPerDay || 0) - Number(a.viewsPerDay || 0);
      if (sortBy === "views") return Number(b.views || 0) - Number(a.views || 0);
      if (sortBy === "newest") return Number(a.ageDays || 999) - Number(b.ageDays || 999);
      return Number(b.viralScore || 0) - Number(a.viralScore || 0);
    });

    $("cfCount").textContent = `${list.length} auto-fetched videos दिख रहे हैं (${liveCampaigns.length} live campaigns से)`;
    if (!list.length) {
      grid.innerHTML = "";
      $("cfEmpty").classList.remove("hidden");
      return;
    }
    $("cfEmpty").classList.add("hidden");
    grid.innerHTML = list.map((v) => buildYtVideoCardHtml(v, true)).join("");
    bindYtVideoEvents(grid);
  }

  function renderKPIs() {
    const all = getAllCampaigns();
    const live = all.filter((c) => c.status === "live" && !window.ClipRadarPro?.isExhaustedOrEnded?.(c));
    const totalBudget = live.reduce((s, c) => s + Number(c.budget?.total || 0), 0);
    const totalRemaining = live.reduce((s, c) => s + Number(c.budget?.remaining || 0), 0);
    const fresh = live.filter((c) => Number(c.budget?.spentPct || 0) < 50).length;
    const urgent = live.filter((c) => Number(c.budget?.spentPct || 0) >= 70).length;

    $("kpiLive").textContent = live.length;
    $("kpiSyncTime").textContent = state.payload?.updatedAt ? `Sync: ${timeAgo(state.payload.updatedAt)}` : "Sync नहीं हुआ";
    $("kpiRemaining").textContent = fmtMoney(totalRemaining);
    $("kpiTotalBudget").textContent = `कुल ${fmtMoney(totalBudget)} में से`;
    $("kpiFresh").textContent = fresh;
    $("kpiUrgent").textContent = urgent;

    const totalEarn = state.clips.reduce((s, c) => s + Number(c.payout || 0), 0);
    const totalViews = state.clips.reduce((s, c) => s + Number(c.views || 0), 0);
    $("kpiEarnings").textContent = fmtMoney(totalEarn);
    $("kpiViews").textContent = `${fmtNum(totalViews)} views saved`;

    const trackedCount = Object.values(state.tracker).filter((t) => t?.status && t.status !== "none").length;
    $("trackerCount").textContent = trackedCount;
    $("unreadAlertsCount").textContent = getUnreadAlerts().length;
  }

  function renderAgencyOptions() {
    const sel = $("filterAgency");
    const bar = $("agencyBar");
    const cur = sel?.value || "all";
    const statusMode = $("filterStatus")?.value || "live";
    const counts = {};
    let totalLive = 0;
    for (const c of getAllCampaigns()) {
      if (statusMode !== "all" && c.status !== statusMode) continue;
      totalLive += 1;
      const ag = c.agency || (c.source === "reachclipping" ? "Reach" : c.source === "clipfarm" ? "Clip Farm" : c.creator || "Other");
      counts[ag] = (counts[ag] || 0) + 1;
    }
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    if (sel) {
      sel.innerHTML = `<option value="all">Agency: सभी (${sorted.length})</option>` +
        sorted.map(([name, cnt]) => `<option value="${esc(name)}">${esc(name)} (${cnt})</option>`).join("");
      if ([...sel.options].some((o) => o.value === cur)) sel.value = cur;
    }
    if (bar) {
      const visible = state.showAllAgencies ? sorted : sorted.slice(0, 12);
      const selectedVal = sel?.value || "all";
      const moreBtn = sorted.length > 12
        ? `<button class="agency-chip" id="btnToggleMoreAgencies">${state.showAllAgencies ? "कम दिखाएं ▲" : `+${sorted.length - 12} और Agencies ▼`}</button>`
        : "";
      bar.innerHTML =
        `<span class="agency-bar-label">🏢 Agency:</span>` +
        `<button class="agency-chip ${selectedVal === "all" ? "active" : ""}" data-agency="all">सभी Agencies <span class="count">${totalLive}</span></button>` +
        visible.map(([name, cnt]) =>
          `<button class="agency-chip ${selectedVal === name ? "active" : ""}" data-agency="${esc(name)}">${esc(name)} <span class="count">${cnt}</span></button>`
        ).join("") +
        moreBtn;

      bar.querySelectorAll("[data-agency]").forEach((btn) => {
        btn.addEventListener("click", () => {
          if (sel) sel.value = btn.dataset.agency;
          renderAgencyOptions();
          renderCampaigns();
        });
      });
      $("btnToggleMoreAgencies")?.addEventListener("click", () => {
        state.showAllAgencies = !state.showAllAgencies;
        renderAgencyOptions();
      });
    }
  }

  function renderCategories() {
    renderAgencyOptions();
    const statusMode = $("filterStatus").value;
    const sourceMode = $("filterSource")?.value || "all";
    const pool = getAllCampaigns().filter((c) => {
      if (statusMode !== "all" && c.status !== statusMode) return false;
      if (sourceMode !== "all" && c.source !== sourceMode) return false;
      return true;
    });
    const counts = { all: pool.length, core: 0 };
    Object.keys(CATEGORY_META).forEach((k) => { if (k !== "all" && k !== "core") counts[k] = 0; });

    for (const c of pool) {
      const cats = Array.isArray(c.categories) && c.categories.length ? c.categories : [c.primaryCategory || "other"];
      const unique = new Set(cats);
      if ([...unique].some((x) => CORE_NICHES.has(x))) counts.core += 1;
      unique.forEach((cat) => {
        counts[cat] = (counts[cat] || 0) + 1;
      });
    }

    $("categoryBar").innerHTML = Object.keys(CATEGORY_META)
      .filter((key) => key === "all" || key === "core" || counts[key] > 0)
      .map((key) => {
        const meta = CATEGORY_META[key];
        const active = state.activeCategory === key ? "active" : "";
        const extraCls = key === "core" ? "core-focus" : "";
        return `<button class="cat-chip ${extraCls} ${active}" data-cat="${key}">${meta.icon} ${esc(meta.label)} <span class="count">${counts[key] || 0}</span></button>`;
      })
      .join("");

    $("categoryBar").querySelectorAll(".cat-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeCategory = btn.dataset.cat;
        renderCategories();
        renderCampaigns();
      });
    });
  }

  function getFilteredCampaigns() {
    const q = $("searchInput").value.trim().toLowerCase();
    const sourceMode = $("filterSource")?.value || "all";
    const agencyMode = $("filterAgency")?.value || "all";
    const statusMode = $("filterStatus").value;
    const formatMode = $("filterFormat")?.value || "all";
    const dealType = $("filterDealType").value;
    const platform = $("filterPlatform").value;
    const logoRule = $("filterLogo").value;
    const appMode = $("filterApp")?.value || "all";
    const budgetFilter = $("filterBudget").value;
    const sortBy = $("sortBy").value;

    let list = getAllCampaigns().filter((c) => {
      if (sourceMode !== "all" && c.source !== sourceMode) return false;
      if (agencyMode !== "all") {
        const ag = c.agency || (c.source === "reachclipping" ? "Reach" : c.source === "clipfarm" ? "Clip Farm" : c.creator || "Other");
        if (ag !== agencyMode) return false;
      }
      if (statusMode !== "all" && c.status !== statusMode) return false;
      if (state.hideDead && statusMode === "live" && window.ClipRadarPro?.isDeadCampaign(c)) return false;
      if (!matchesTimeWindow(c, state.activeTimeWindow, state.exactDate)) return false;
      if (formatMode !== "all" && (c.campaignFormat || (c.dealType === "pool" ? "pool" : "clipping")) !== formatMode) return false;

      if (state.activeCategory === "core") {
        const cats = c.categories || [c.primaryCategory];
        if (!cats.some((x) => CORE_NICHES.has(x))) return false;
      } else if (state.activeCategory !== "all") {
        const cats = c.categories || [c.primaryCategory];
        if (!cats.includes(state.activeCategory)) return false;
      }

      if (dealType !== "all" && c.dealType !== dealType) return false;
      if (platform !== "all" && !(c.platforms || []).includes(platform)) return false;

      if (logoRule === "allowed_or_req" && !["allowed", "required"].includes(c.logoRule)) return false;
      if (logoRule === "banned" && c.logoRule !== "banned") return false;
      if (logoRule === "unspecified" && c.logoRule !== "unspecified") return false;

      if (appMode === "direct" && c.requiresApplication) return false;
      if (appMode === "apply" && !c.requiresApplication) return false;

      const spentPct = Number(c.budget?.spentPct || 0);
      const rem = Number(c.budget?.remaining || 0);
      const delta = Number(c.budget?.spentDelta || 0);
      const isOut = window.ClipRadarPro?.isExhaustedOrEnded ? window.ClipRadarPro.isExhaustedOrEnded(c) : c.status === "ended";
      if (budgetFilter === "fresh" && !(c.status === "live" && !isOut && spentPct < 50)) return false;
      if (budgetFilter === "mid" && !(c.status === "live" && !isOut && spentPct >= 50 && spentPct < 70)) return false;
      if (budgetFilter === "low" && !(c.status === "live" && spentPct >= 70)) return false;
      if (budgetFilter === "burning" && !(c.status === "live" && !isOut && delta > 0)) return false;
      if (budgetFilter === "min2k" && !(c.status === "live" && !isOut && rem >= 2000)) return false;

      if (q) {
        const hay = [
          c.title, c.creator, c.sourceName, c.slug, c.payLabel, c.summary, c.campaignFormat, c.nativeCategory,
          ...(c.categories || []),
          ...(c.hashtags || []),
          ...(c.platforms || []),
          ...(c.requirements || []),
          ...(c.hooks || []),
        ].join(" ").toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      // ALWAYS push ended / budget-exhausted campaigns below active live campaigns
      const aOut = window.ClipRadarPro?.isExhaustedOrEnded?.(a) ? 1 : 0;
      const bOut = window.ClipRadarPro?.isExhaustedOrEnded?.(b) ? 1 : 0;
      if (aOut !== bOut) return aOut - bOut;

      if (sortBy === "opp_score") {
        const sa = window.ClipRadarPro ? window.ClipRadarPro.computeOpportunityScore(a).score : 0;
        const sb = window.ClipRadarPro ? window.ClipRadarPro.computeOpportunityScore(b).score : 0;
        return sb - sa;
      }
      if (sortBy === "remaining_desc") return Number(b.budget?.remaining || 0) - Number(a.budget?.remaining || 0);
      if (sortBy === "freshness") return Number(a.budget?.spentPct || 0) - Number(b.budget?.spentPct || 0);
      if (sortBy === "cpm_desc") return Number(b.cpm || 0) - Number(a.cpm || 0);
      if (sortBy === "budget_desc") return Number(b.budget?.total || 0) - Number(a.budget?.total || 0);
      if (sortBy === "creators_asc") return Number(a.creatorCount ?? 9e9) - Number(b.creatorCount ?? 9e9);
      if (sortBy === "mvr_asc") return Number(a.mvr || 9e9) - Number(b.mvr || 9e9);
      if (sortBy === "newest") {
        const ta = getCampaignTimestamp(a);
        const tb = getCampaignTimestamp(b);
        if (ta.isExact !== tb.isExact) return ta.isExact ? -1 : 1;
        return tb.ms - ta.ms;
      }
      return 0;
    });

    return list;
  }

  function buildCardHtml(c) {
    const meta = CATEGORY_META[c.primaryCategory] || CATEGORY_META.other;
    const t = state.tracker[c.id] || {};
    const statusVal = t.status || "none";
    const b = c.budget || {};
    const pct = Number(b.spentPct || 0);
    const isEnded = c.status === "ended";
    const isBudgetOut = !isEnded && Boolean(window.ClipRadarPro?.isDeadCampaign?.(c));
    const isInactive = isEnded || isBudgetOut;
    const payShort = c.cpm ? `$${c.cpm}/1K` : (c.dealType === "pool" ? "Pool Split" : "Per View");

    const thumbHtml = c.thumbnail
      ? `<img class="card-thumb" src="${esc(c.thumbnail)}" alt="${esc(c.title)}" loading="lazy" onerror="this.style.display='none'" />`
      : "";

    const extraCats = (c.categories || [])
      .filter((k) => k !== c.primaryCategory)
      .map((k) => {
        const em = CATEGORY_META[k] || CATEGORY_META.other;
        return `<span class="badge ${em.cls}">${em.icon} ${esc(em.label.split(" ")[0])}</span>`;
      }).join("");

    return `
      <article class="card ${c.isNew && !isInactive ? "is-new" : ""} ${isInactive ? "is-ended" : ""}" data-id="${esc(c.id)}">
        <div class="card-thumb-wrap">
          ${thumbHtml}
          <div class="card-thumb-overlay"></div>
          <div class="thumb-badges-top">
            <div class="badges-row">
              ${isEnded ? `<span class="badge badge-ended">🏁 ENDED</span>` : isBudgetOut ? `<span class="badge badge-budget-out">💸 BUDGET KHATAM</span>` : `<span class="badge badge-live-dot">● LIVE</span>`}
              ${window.ClipRadarPro ? window.ClipRadarPro.scoreBadgeHtml(c) : ""}
              ${c.source === "clipfarm" ? `<span class="badge badge-hub-clipfarm">🟠 Clip Farm</span>` : c.source === "discover" ? `<span class="badge badge-hub-discover">🟣 ${esc(c.agency || "Discover")}</span>` : c.source === "reachclipping" ? `<span class="badge badge-hub-reach">🔵 Reach</span>` : `<span class="badge badge-manual">MANUAL</span>`}
              ${c.isNew ? `<span class="badge badge-new">नया</span>` : ""}
              ${window.ClipRadarAI?.getCachedGuide?.(c) ? `<span class="badge badge-ai-ready" title="AI Hindi Guide ready">🤖 AI</span>` : ""}
            </div>
            <span class="badge ${c.dealType === "pool" ? "badge-pool" : "badge-cpm"}">${esc(payShort)}</span>
          </div>
          <div class="thumb-badges-bottom">
            <div class="badges-row">
              <span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label)}</span>
              ${c.campaignFormat && c.campaignFormat !== "clipping" ? `<span class="badge badge-format">${esc(FORMAT_LABELS[c.campaignFormat] || c.campaignFormat)}</span>` : ""}
              ${extraCats}
            </div>
          </div>
        </div>

        <div class="card-body">
          <div>
            <h3 class="card-title">${esc(c.title)}</h3>
            <div class="card-creator">
              ${esc(c.creator || c.sourceName)}
              ${c.creatorCount != null ? ` · 👥 <strong>${fmtNum(c.creatorCount)}</strong> clippers` : ""}
              ${c.submissionCount != null ? ` · 🎞️ ${fmtNum(c.submissionCount)} clips` : ""}
              ${c.submitWindow && c.submitWindow !== "Check brief" ? ` · Submit: <strong>${esc(c.submitWindow)}</strong> में` : ""}
            </div>
            ${launchStampHtml(c)}
            ${(() => {
              const acc = window.ClipRadarPro?.matchAccountForCampaign(c);
              return acc ? `<div class="account-route-pill">👉 ${esc(acc.name)}</div>` : "";
            })()}
          </div>

          <div class="budget-box">
            <div class="budget-row">
              <span>${isEnded ? "बजट खत्म" : `<strong>${fmtMoney(b.remaining)}</strong> बचा है`}</span>
              <span class="mono">${isEnded ? fmtMoney(b.total) : `${pct.toFixed(1)}% खर्च · ${fmtMoney(b.total)}`}</span>
            </div>
            <div class="budget-bar">
              <div class="budget-fill ${budgetClass(c)}" style="width: ${isEnded ? 100 : Math.min(100, pct)}%"></div>
            </div>
            <div class="budget-delta">
              ${budgetDeltaHtml(c)}
              <span>${b.updatedAt ? timeAgo(b.updatedAt) : ""}</span>
            </div>
            ${window.ClipRadarPro ? window.ClipRadarPro.formatBurnEta(c) : ""}
          </div>

          <div class="specs-mini">
            <div class="spec-item"><span>रेट (Pay)</span><strong>${esc(payShort)}</strong></div>
            <div class="spec-item"><span>Min Views</span><strong>${c.mvr ? fmtNum(c.mvr) : "—"}</strong></div>
            <div class="spec-item"><span>Max / Vid</span><strong>${c.maxPayout ? fmtMoney(c.maxPayout) : "Pool"}</strong></div>
          </div>

          <div class="platforms-row">
            ${(c.platforms || []).map((p) => `<span class="plat-pill">${esc(p)}</span>`).join("")}
            ${logoBadgeHtml(c.logoRule)}
            ${(c.hashtags || []).slice(0, 2).map((h) => `<span class="plat-pill mono">${esc(h)}</span>`).join("")}
          </div>

          <div class="card-footer">
            <select class="status-select" data-track-id="${esc(c.id)}" aria-label="Track status">
              <option value="none" ${statusVal === "none" ? "selected" : ""}>+ Save करें</option>
              <option value="watching" ${statusVal === "watching" ? "selected" : ""}>👀 Watching</option>
              <option value="joined" ${statusVal === "joined" ? "selected" : ""}>✅ Joined</option>
              <option value="submitted" ${statusVal === "submitted" ? "selected" : ""}>🚀 Submitted</option>
              <option value="skip" ${statusVal === "skip" ? "selected" : ""}>⏭ Skip</option>
            </select>
            <div class="btn-row-tight">
              ${c.isManual ? `<button class="btn btn-sm btn-ghost" data-del-manual="${esc(c.id)}" title="Delete">🗑</button>` : ""}
              <button class="btn btn-sm btn-ghost" data-open-clippers="${esc(c.id)}" title="दूसरे Clippers के Videos देखें">🕵️</button>
              <button class="btn btn-sm btn-primary" data-open-id="${esc(c.id)}">नियम देखें →</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function bindCardEvents(container) {
    container.querySelectorAll(".card").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("select, button, a, input, label")) return;
        openDetailDrawer(card.dataset.id);
      });
    });
    container.querySelectorAll("[data-open-id]").forEach((btn) => {
      btn.addEventListener("click", () => openDetailDrawer(btn.dataset.openId));
    });
    container.querySelectorAll("[data-open-clippers]").forEach((btn) => {
      btn.addEventListener("click", () => openDetailDrawer(btn.dataset.openClippers, "otherClippersSection"));
    });
    container.querySelectorAll("[data-track-id]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const id = sel.dataset.trackId;
        state.tracker[id] = { ...(state.tracker[id] || {}), status: sel.value, updatedAt: new Date().toISOString() };
        saveStore(STORE_KEYS.tracker, state.tracker);
        renderKPIs();
        renderWatchlist();
        showToast(sel.value === "none" ? "Tracker से हटाया" : `Status save हुआ: ${sel.value.toUpperCase()}`);
      });
    });
    container.querySelectorAll("[data-del-manual]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.manualCampaigns = state.manualCampaigns.filter((c) => c.id !== btn.dataset.delManual);
        saveStore(STORE_KEYS.manual, state.manualCampaigns);
        renderAll();
        showToast("Custom campaign हटा दिया");
      });
    });
  }

  function renderCampaigns() {
    const list = getFilteredCampaigns();
    const activeList = list.filter((c) => !window.ClipRadarPro?.isExhaustedOrEnded?.(c));
    const endedList = list.filter((c) => window.ClipRadarPro?.isExhaustedOrEnded?.(c));

    const statusMode = $("filterStatus")?.value || "live";
    const grid = $("campaignGrid");
    const endedSec = $("endedCampaignsSection");
    const endedGrid = $("endedCampaignGrid");
    const endedCount = $("endedSectionCount");

    if (statusMode === "ended") {
      $("resultsCount").textContent = `${endedList.length} Ended / Budget Khatam campaign${endedList.length === 1 ? "" : "s"} दिख रहे हैं`;
    } else {
      const extraNote = endedList.length ? ` · (${endedList.length} Ended/Budget Khatam नीचे अलग section में)` : "";
      $("resultsCount").textContent = `${activeList.length} active live campaign${activeList.length === 1 ? "" : "s"} दिख रहे हैं${extraNote}`;
    }

    if (!activeList.length && !endedList.length) {
      grid.innerHTML = "";
      if (endedSec) endedSec.classList.add("hidden");
      $("emptyState").classList.remove("hidden");
      return;
    }

    if (!activeList.length && statusMode !== "ended") {
      grid.innerHTML = "";
      $("emptyState").classList.remove("hidden");
    } else {
      $("emptyState").classList.add("hidden");
      grid.innerHTML = activeList.map(buildCardHtml).join("");
      bindCardEvents(grid);
    }

    if (endedSec && endedGrid) {
      if (endedList.length > 0) {
        endedSec.classList.remove("hidden");
        if (endedCount) endedCount.textContent = String(endedList.length);
        endedGrid.innerHTML = endedList.map(buildCardHtml).join("");
        bindCardEvents(endedGrid);
      } else {
        endedSec.classList.add("hidden");
        endedGrid.innerHTML = "";
      }
    }
  }

  function renderWatchlist() {
    const filter = $("trackerStatusFilter").value;
    const list = getAllCampaigns().filter((c) => {
      const st = state.tracker[c.id]?.status || "none";
      if (st === "none") return false;
      return filter === "all" || st === filter;
    });
    const grid = $("watchlistGrid");
    if (!list.length) {
      grid.innerHTML = "";
      $("watchlistEmpty").classList.remove("hidden");
      return;
    }
    $("watchlistEmpty").classList.add("hidden");
    grid.innerHTML = list.map(buildCardHtml).join("");
    bindCardEvents(grid);
  }

  function buildFallbackSearch(c) {
    const firstTag = (c.hashtags || [])[0] || "";
    const rawTag = firstTag.replace(/^#/, "") || (c.creator || c.slug || "").replace(/[^A-Za-z0-9]/g, "");
    const q = (c.hashtags || []).length ? c.hashtags.slice(0, 2).join(" ") : `${c.creator || c.title} clips`;
    const p = (c.hashtags || []).length ? c.hashtags.slice(0, 2).map((h) => h.replace(/^#/, "")).join(" ") : (c.creator || c.title);
    const qEnc = encodeURIComponent(q);
    const tagSlug = encodeURIComponent(rawTag.toLowerCase());
    return {
      query: q,
      primaryTag: rawTag ? `#${rawTag}` : "",
      links: {
        youtubeViral: `https://www.youtube.com/results?search_query=${qEnc}&sp=CAMSAggE`,
        youtubeLatest: `https://www.youtube.com/results?search_query=${qEnc}&sp=CAISBAgCEAE%253D`,
        youtubeHashtag: `https://www.youtube.com/hashtag/${tagSlug}`,
        instagramTag: `https://www.instagram.com/explore/tags/${tagSlug}/`,
        tiktokTag: `https://www.tiktok.com/tag/${tagSlug}`,
        xLive: `https://x.com/search?q=${qEnc}&f=live`,
        googleIgReels: `https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com/reel "${p}"`)}`,
        googleYtShorts: `https://www.google.com/search?q=${encodeURIComponent(`site:youtube.com/shorts "${p}"`)}`,
      },
    };
  }

  function showMainView(viewName) {
    state.activeView = viewName;
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.view === viewName));
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${viewName}`));
  }

  function closeDetailPage() {
    state.openCampaignId = null;
    const backTo = state.prevView && state.prevView !== "detail" ? state.prevView : "campaigns";
    showMainView(backTo);
    if (location.hash.startsWith("#campaign/")) {
      history.replaceState(null, "", "#");
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function openDetailDrawer(id, scrollToId = null) {
    const c = getAllCampaigns().find((item) => item.id === id);
    if (!c) return;
    if (state.activeView !== "detail") {
      state.prevView = state.activeView;
    }
    state.openCampaignId = id;
    const meta = CATEGORY_META[c.primaryCategory] || CATEGORY_META.other;
    const b = c.budget || {};
    const t = state.tracker[id] || {};
    const savedChecks = state.checks[id] || {};
    const agencyName = c.agency || (c.source === "reachclipping" ? "Reach" : c.source === "clipfarm" ? "Clip Farm" : c.creator || "Custom");
    const payShort = c.cpm ? `$${c.cpm}/1K` : (c.dealType === "pool" ? "Pool Split" : "Per View");

    const bd = window.ClipRadarPro?.getScoreBreakdown
      ? window.ClipRadarPro.getScoreBreakdown(c)
      : { score: 0, tier: "ok", verdictTitle: "Campaign Overview", verdictSummary: "", reasons: [] };

    const reqHtml = (c.requirements || []).length
      ? `<ul class="checklist">${c.requirements.map((r, i) => `
          <li>
            <input type="checkbox" data-check-key="${i}" ${savedChecks[i] ? "checked" : ""} />
            <div>${renderLocalizedText(r)}</div>
          </li>`).join("")}</ul>`
      : `<p class="muted">पूरे नियम देखने के लिए Official Campaign Page खोलें।</p>`;

    const redHtml = (c.redFlags || []).length
      ? `<div class="detail-section danger">
          <h3>🚨 ख़तरे / Reject होने की वजहें (Red Flags)</h3>
          <ul class="clean-list">${c.redFlags.map((f) => `<li>${renderLocalizedText(f)}</li>`).join("")}</ul>
        </div>`
      : "";

    const hooksHtml = (c.hooks || []).length
      ? `<div class="detail-section">
          <h3>🎬 किस तरह के Clips बनाएं (Hooks / Ideas)</h3>
          <ul class="clean-list">${c.hooks.map((h) => `<li>${renderLocalizedText(h)}</li>`).join("")}</ul>
        </div>`
      : "";

    const tagsHtml = (c.hashtags || []).length
      ? `<div class="detail-section">
          <h3>#️⃣ ज़रूरी Hashtags (एक click में copy करें)</h3>
          <div class="resource-list">
            ${c.hashtags.map((h) => `<button class="copy-chip mono" data-copy="${esc(h)}">${esc(h)}</button>`).join("")}
            <button class="copy-chip" data-copy="${esc(c.hashtags.join(" "))}">सभी Copy करें</button>
          </div>
        </div>`
      : "";

    const resources = [
      c.url ? { label: "Official Campaign Page ↗", url: c.url } : null,
      c.whopUrl ? { label: "Join / Submit (Whop) ↗", url: c.whopUrl } : null,
      c.discordUrl ? { label: "Discord Support ↗", url: c.discordUrl } : null,
      ...(c.resources || []),
    ].filter(Boolean);

    const cs = c.competitorSearch?.links ? c.competitorSearch : buildFallbackSearch(c);
    const ytClips = Array.isArray(c.competitorClips) ? c.competitorClips : [];
    const savedInspo = state.inspo[id] || [];

    const ytGridHtml = ytClips.length
      ? `<div class="yt-video-grid">${ytClips.map((v) => buildYtVideoCardHtml({
          ...v,
          campaignId: c.id,
          campaignSlug: c.slug,
          campaignTag: (c.hashtags || [])[0] || "",
          csLinks: cs.links || {},
        }, false)).join("")}</div>`
      : `<p class="muted" style="margin-top:8px;font-size:13px;">💡 इस campaign के लिए अभी अगले auto-sync में YouTube Shorts अपने-आप आ जाएंगे। तब तक ऊपर के 1-click बटन से तुरंत YouTube/IG/TikTok पर देखें!</p>`;

    const inspoListHtml = savedInspo.length
      ? `<div class="saved-inspo-list">${savedInspo.map((item, idx) => `
          <div class="saved-inspo-item">
            <div>
              <a href="${esc(item.url)}" target="_blank" rel="noopener">${esc(item.platform || "Clip")} Video ↗</a>
              <span class="muted"> · ${esc(item.note || "No note")}</span>
            </div>
            <button class="btn btn-sm btn-ghost" data-del-inspo="${idx}">✕</button>
          </div>
        `).join("")}</div>`
      : "";

    const otherClippersHtml = `
      <div class="detail-section clippers" id="otherClippersSection">
        <h3>🕵️ दूसरे Clippers के Videos (Competitor Finder)</h3>
        <p class="muted" style="font-size:13px;">इस campaign के ज़रूरी hashtags/keywords (<code>${esc(cs.query)}</code>) के हिसाब से public uploaded clips देखें — दूसरे clippers किस style, hook और caption में वीडियो डाल रहे हैं:</p>
        <div class="clippers-links">
          <a class="btn btn-sm btn-primary" href="${esc(cs.links.youtubeViral)}" target="_blank" rel="noopener">▶ YT Shorts (Viral) ↗</a>
          <a class="btn btn-sm btn-ghost" href="${esc(cs.links.youtubeLatest)}" target="_blank" rel="noopener">🕒 YT Shorts (Latest) ↗</a>
          <a class="btn btn-sm btn-ghost" href="${esc(cs.links.instagramTag)}" target="_blank" rel="noopener">📸 IG Reels ${esc(cs.primaryTag || "#tag")} ↗</a>
          <a class="btn btn-sm btn-ghost" href="${esc(cs.links.tiktokTag)}" target="_blank" rel="noopener">🎵 TikTok ${esc(cs.primaryTag || "#tag")} ↗</a>
          <a class="btn btn-sm btn-ghost" href="${esc(cs.links.xLive)}" target="_blank" rel="noopener">𝕏 X (Latest) ↗</a>
          <a class="btn btn-sm btn-ghost" href="${esc(cs.links.googleIgReels)}" target="_blank" rel="noopener">🔎 Google IG Reels ↗</a>
        </div>
        ${ytGridHtml}
        <form class="inspo-form" id="inspoForm">
          <input type="url" id="inspoUrl" placeholder="पसंद आई Reel/Short का link paste करें…" required />
          <input type="text" id="inspoNote" placeholder="Hook / editing note (जैसे Fast captions)" />
          <button type="submit" class="btn btn-sm btn-primary">+ Save</button>
        </form>
        ${inspoListHtml}
      </div>
    `;

    const matchedAcc = window.ClipRadarPro?.matchAccountForCampaign(c);
    const submitMins = window.ClipRadarPro?.parseMinutesFromWindow(c.submitWindow) || 30;
    const readyCapInitial = window.ClipRadarPro ? window.ClipRadarPro.buildReadyCaption(c, "") : (c.hashtags || []).join(" ");

    const heroHtml = `
      <div class="detail-hero">
        <div class="detail-hero-img-wrap">
          ${c.thumbnail ? `<img src="${esc(c.thumbnail)}" alt="${esc(c.title)}" onerror="this.style.display='none'" />` : ""}
        </div>
        <div class="detail-hero-info">
          <div class="badges-row">
            <span class="badge ${c.status === "live" ? "badge-live-dot" : "badge-ended"}">${c.status === "live" ? "● LIVE" : "खत्म"}</span>
            ${window.ClipRadarPro ? window.ClipRadarPro.scoreBadgeHtml(c) : ""}
            <span class="badge ${c.source === "clipfarm" ? "badge-hub-clipfarm" : c.source === "discover" ? "badge-hub-discover" : c.source === "reachclipping" ? "badge-hub-reach" : "badge-manual"}">🏢 ${esc(agencyName)}</span>
            <span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label)}</span>
            ${c.campaignFormat && c.campaignFormat !== "clipping" ? `<span class="badge badge-format">${esc(FORMAT_LABELS[c.campaignFormat] || c.campaignFormat)}</span>` : ""}
            ${logoBadgeHtml(c.logoRule)}
            ${c.requiresApplication ? `<span class="badge badge-logo-banned">📝 Apply ज़रूरी</span>` : `<span class="badge badge-logo-ok">⚡ Direct Join</span>`}
          </div>
          <h2>${esc(c.title)}</h2>
          <div class="muted" style="font-size:14px">
            <strong>${esc(c.creator || c.sourceName)}</strong> · ${esc(c.payLabel)}
            ${c.creatorCount != null ? ` · 👥 <strong>${fmtNum(c.creatorCount)}</strong> active clippers` : ""}
            ${c.submissionCount != null ? ` · 🎞️ <strong>${fmtNum(c.submissionCount)}</strong> submissions` : ""}
          </div>
          <div class="platforms-row">
            ${(c.platforms || []).map((p) => `<span class="plat-pill" style="font-size:12.5px;padding:4px 10px">${esc(p)}</span>`).join("")}
          </div>
          ${launchStampHtml(c)}
          <div class="detail-kpi-strip">
            <div class="spec-item"><span>रेट (Pay)</span><strong>${esc(payShort)}</strong></div>
            <div class="spec-item"><span>बचा Budget</span><strong>${c.status === "ended" ? "खत्म" : fmtMoney(b.remaining)}</strong></div>
            <div class="spec-item"><span>कुल Budget</span><strong>${fmtMoney(b.total)}</strong></div>
            <div class="spec-item"><span>Min Views</span><strong>${c.mvr ? fmtNum(c.mvr) : "—"}</strong></div>
            <div class="spec-item"><span>Max / Video</span><strong>${c.maxPayout ? fmtMoney(c.maxPayout) : "Pool"}</strong></div>
          </div>
        </div>
      </div>
    `;

    const verdictHtml = `
      <div class="verdict-banner tier-${esc(bd.tier)}">
        <div class="verdict-top">
          <div>
            <div class="verdict-title">${esc(bd.verdictTitle)}</div>
            <div class="muted" style="font-size:14px;margin-top:3px">${esc(bd.verdictSummary)}</div>
          </div>
          <div class="verdict-score-big">${bd.score}/100</div>
        </div>
        <div class="verdict-reasons">
          ${(bd.reasons || []).map((r) => `
            <div class="reason-pill">
              <span>${esc(r.label)}</span>
              <span class="${r.good === true ? "pts-good" : r.good === false ? "pts-bad" : "pts-neu"}">${esc(r.pts)}</span>
            </div>
          `).join("")}
        </div>
      </div>
    `;

    const budgetSectionHtml = `
      <div class="detail-section">
        <h3>💰 Live Budget स्थिति &amp; Burn Rate</h3>
        <div class="budget-row" style="font-size:15px">
          <span><strong>${fmtMoney(b.remaining)}</strong> बचा है</span>
          <span class="mono">${fmtMoney(b.spent)} खर्च / ${fmtMoney(b.total)} (${Number(b.spentPct || 0).toFixed(1)}%)</span>
        </div>
        <div class="budget-bar" style="height:11px">
          <div class="budget-fill ${budgetClass(c)}" style="width:${c.status === "ended" ? 100 : Math.min(100, Number(b.spentPct || 0))}%"></div>
        </div>
        <div class="budget-delta" style="margin-top:10px;font-size:13px">
          ${budgetDeltaHtml(c)}
          <span>${b.updatedAt ? `Update: ${timeAgo(b.updatedAt)}` : "Directory से synced"}</span>
        </div>
        ${window.ClipRadarPro ? window.ClipRadarPro.formatBurnEta(c) : ""}
      </div>
    `;

    const proToolsHtml = `
      <div class="detail-section">
        <h3>⚡ Pro Clipper Tools (Timer + Ready Caption + Account)</h3>
        <div class="btn-row" style="margin-bottom:10px">
          <button class="btn btn-primary" id="btnStartTimer">⏱️ Post कर दिया (${submitMins}m Timer शुरू)</button>
          ${matchedAcc ? `<span class="account-route-pill" style="margin-top:0;font-size:12.5px;padding:5px 10px">👉 ${esc(matchedAcc.name)} (${esc(matchedAcc.handle || "")})</span>` : ""}
        </div>
        <label style="font-size:12.5px;color:var(--muted)">Ready Caption Builder (Hook लिखें — Hashtags अपने-आप जुड़ जाएंगे):</label>
        <input type="text" id="capHookInput" style="width:100%;margin-top:6px;padding:9px 12px;font-size:13.5px" placeholder="जैसे: Wait till he says THIS at the end 😳" />
        <pre class="caption-preview" id="capPreviewBox">${esc(readyCapInitial)}</pre>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn btn-sm btn-ghost" id="btnCopyReadyCaption">📋 Final Caption Copy करें</button>
        </div>
      </div>
    `;

    // Top bar actions on full page
    if ($("detailTopActions")) {
      $("detailTopActions").innerHTML = `
        <select class="status-select" id="detailStatusSelect">
          <option value="none" ${(t.status || "none") === "none" ? "selected" : ""}>+ Save Status</option>
          <option value="watching" ${t.status === "watching" ? "selected" : ""}>👀 Watching</option>
          <option value="joined" ${t.status === "joined" ? "selected" : ""}>✅ Joined</option>
          <option value="submitted" ${t.status === "submitted" ? "selected" : ""}>🚀 Submitted</option>
          <option value="skip" ${t.status === "skip" ? "selected" : ""}>⏭ Skip</option>
        </select>
        ${c.url ? `<a class="btn btn-primary" href="${esc(c.url)}" target="_blank" rel="noopener">Official Page पर Join करें ↗</a>` : ""}
        <button class="btn btn-ghost" id="btnFilterThisAgency">🏢 ${esc(agencyName)} के सभी देखें</button>
      `;
      $("detailStatusSelect")?.addEventListener("change", (e) => {
        state.tracker[id] = { ...(state.tracker[id] || {}), status: e.target.value, updatedAt: new Date().toISOString() };
        saveStore(STORE_KEYS.tracker, state.tracker);
        renderKPIs();
        renderWatchlist();
        showToast(e.target.value === "none" ? "Tracker से हटाया" : `Status save हुआ: ${e.target.value.toUpperCase()}`);
      });
      $("btnFilterThisAgency")?.addEventListener("click", () => {
        if ($("filterAgency")) $("filterAgency").value = agencyName;
        state.activeCategory = "all";
        state.openCampaignId = null;
        showMainView("campaigns");
        renderAgencyOptions();
        renderCategories();
        renderCampaigns();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    }

    const aiCachedEntry = window.ClipRadarAI?.getCachedGuide ? window.ClipRadarAI.getCachedGuide(c) : null;
    const aiSectionHtml = `
      <div class="detail-section ai-guide-section" id="aiGuideSection">
        <div class="ai-guide-head">
          <h3>🤖 AI Simple Hindi Guide (Editing · Upload · SEO · Risks)</h3>
          <div class="btn-row-tight" style="flex-wrap:wrap;">
            <button type="button" class="btn btn-sm btn-primary" id="btnAiAnalyzeNow">${aiCachedEntry ? "🔄 Re-analyze" : "✨ AI से हिंदी में समझाएं"}</button>
            <button type="button" class="btn btn-sm btn-ghost ${aiCachedEntry ? "" : "hidden"}" id="btnAiCopyGuide">📋 Guide Copy</button>
            <button type="button" class="btn btn-sm btn-ghost" id="btnAiChangeKeyFromDetail">🔑 Key बदलें</button>
          </div>
        </div>
        <div id="aiGuideBody">
          ${aiCachedEntry
            ? window.ClipRadarAI.renderGuideHtml({ ...aiCachedEntry, fromCache: true })
            : window.ClipRadarAI?.hasApiKey?.()
            ? `<div class="ai-loading-box">✨ ऊपर <strong>AI से हिंदी में समझाएं</strong> दबाएं (या Auto-analyze चालू होने पर तुरंत बनेगा)।</div>`
            : `<div class="ai-empty-cta">
                <span>🔑 आसान हिंदी + Emoji में Editing, Uploading, SEO और Reject Risks समझने के लिए एक बार अपनी <strong>LLM API Key</strong> (Gemini / Groq Free) जोड़ें।</span>
                <button type="button" class="btn btn-sm btn-primary" id="btnAiSetupNow">🔑 API Key जोड़ें</button>
              </div>`}
        </div>
      </div>
    `;

    const container = $("detailPageContent");
    container.innerHTML = `
      ${heroHtml}
      ${verdictHtml}
      ${aiSectionHtml}
      ${budgetSectionHtml}
      <div class="detail-grid-2">
        <div class="detail-section">
          <h3>📐 मुख्य Specifications (ज़रूरी Specs)</h3>
          <div class="spec-grid">
            <div class="spec-item"><span>Video Size</span><strong>${esc(c.aspectRatio || "9:16")}</strong></div>
            <div class="spec-item"><span>लंबाई (Length)</span><strong>${esc(c.duration || "नियम पढ़ें")}</strong></div>
            <div class="spec-item"><span>Captions</span><strong>${c.captionsRequired ? "ज़रूरी हैं" : "Brief देखें"}</strong></div>
            <div class="spec-item"><span>Min Views</span><strong>${c.mvr ? fmtNum(c.mvr) : "—"}</strong></div>
            <div class="spec-item"><span>Submit समय</span><strong>${esc(c.submitWindow || "Brief देखें")}</strong></div>
            <div class="spec-item"><span>Audience देश</span><strong>${esc(c.audienceReq || "Tier-1 / English")}</strong></div>
          </div>
        </div>
        ${proToolsHtml}
      </div>
      ${redHtml}
      <div class="detail-grid-2">
        <div class="detail-section">
          <h3>✅ Upload से पहले Checklist (Tick करके Save करें)</h3>
          ${reqHtml}
        </div>
        <div style="display:flex;flex-direction:column;gap:16px">
          ${tagsHtml}
          ${hooksHtml}
          <div class="detail-section">
            <h3>🔗 Footage और ज़रूरी Links</h3>
            <div class="resource-list">
              ${resources.map((r) => `<a class="btn btn-sm btn-ghost" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.label)}</a>`).join("")}
            </div>
          </div>
          <div class="detail-section">
            <h3>📝 मेरे Personal Notes</h3>
            <textarea id="drawerNoteInput" rows="3" style="width:100%" placeholder="अपना editing idea, timestamp या account plan लिखें…">${esc(t.note || "")}</textarea>
            <div class="btn-row" style="margin-top:8px">
              <button class="btn btn-sm btn-primary" id="btnSaveNote">Note Save करें</button>
            </div>
          </div>
        </div>
      </div>
      ${otherClippersHtml}
    `;

    container.querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigator.clipboard?.writeText(btn.dataset.copy);
        showToast(`Copy हुआ: ${btn.dataset.copy}`);
      });
    });

    container.querySelectorAll("[data-check-key]").forEach((cb) => {
      cb.addEventListener("change", () => {
        state.checks[id] = { ...(state.checks[id] || {}), [cb.dataset.checkKey]: cb.checked };
        saveStore(STORE_KEYS.checks, state.checks);
      });
    });

    $("btnStartTimer")?.addEventListener("click", () => {
      window.ClipRadarPro?.startSubmitTimer(c.id, c.title, submitMins);
      showToast(`⏱️ ${submitMins} मिनट का Submit Timer शुरू हो गया!`);
    });
    const capHook = $("capHookInput");
    const capPrev = $("capPreviewBox");
    capHook?.addEventListener("input", () => {
      if (capPrev && window.ClipRadarPro) {
        capPrev.textContent = window.ClipRadarPro.buildReadyCaption(c, capHook.value);
      }
    });
    $("btnCopyReadyCaption")?.addEventListener("click", () => {
      const txt = capPrev?.textContent || "";
      navigator.clipboard?.writeText(txt);
      showToast("📋 Ready Caption copy हो गया!");
    });

    // AI Simple Hindi Guide actions inside campaign detail view
    const openAiSettingsCard = () => {
      state.openCampaignId = null;
      showMainView("settings");
      setTimeout(() => {
        $("aiSettingsCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
        $("aiApiKey")?.focus();
      }, 60);
    };
    $("btnAiChangeKeyFromDetail")?.addEventListener("click", openAiSettingsCard);
    $("btnAiSetupNow")?.addEventListener("click", openAiSettingsCard);

    let activeAiEntry = aiCachedEntry;
    const runAiForCurrentCampaign = async (forceRefresh = false) => {
      if (!window.ClipRadarAI) return;
      if (!window.ClipRadarAI.hasApiKey()) {
        openAiSettingsCard();
        showToast("पहले अपनी LLM API Key जोड़ें (Gemini / Groq Free)");
        return;
      }
      const bodyEl = $("aiGuideBody");
      const btnEl = $("btnAiAnalyzeNow");
      const copyBtn = $("btnAiCopyGuide");
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = "⏳ AI सोच रहा है…";
      }
      if (bodyEl) {
        bodyEl.innerHTML = `<div class="ai-loading-box">🤖 AI इस campaign के सभी Editing, Uploading, SEO &amp; Safety Rules को आसान हिंदी में तैयार कर रहा है…</div>`;
      }
      try {
        const res = await window.ClipRadarAI.analyzeCampaign(c, forceRefresh);
        activeAiEntry = res;
        if (state.openCampaignId !== id) return;
        if (bodyEl) {
          bodyEl.innerHTML = window.ClipRadarAI.renderGuideHtml(res);
          bodyEl.querySelectorAll("[data-copy]").forEach((btn) => {
            btn.addEventListener("click", () => {
              navigator.clipboard?.writeText(btn.dataset.copy);
              showToast(`Copy हुआ: ${btn.dataset.copy}`);
            });
          });
        }
        if (copyBtn) copyBtn.classList.remove("hidden");
        if (btnEl) btnEl.textContent = "🔄 Re-analyze";
        updateAiStatusUi();
        renderCampaigns();
        if (!res.fromCache) showToast("✨ AI Hindi Guide तैयार हो गई!");
      } catch (err) {
        if (state.openCampaignId !== id) return;
        const msg = err?.message === "NO_API_KEY" ? "API Key सेट नहीं है।" : (err?.message || "Unknown AI error");
        if (bodyEl) {
          bodyEl.innerHTML = `<div class="ai-empty-cta" style="color:#fca5a5;">
            <span>❌ AI Error: ${esc(msg)}</span>
            <button type="button" class="btn btn-sm btn-primary" id="btnAiFixErrKey">🔑 API Key बदलें</button>
          </div>`;
          $("btnAiFixErrKey")?.addEventListener("click", openAiSettingsCard);
        }
        if (btnEl) btnEl.textContent = "🔄 दोबारा Try करें";
      } finally {
        if (btnEl) btnEl.disabled = false;
      }
    };

    $("btnAiAnalyzeNow")?.addEventListener("click", () => runAiForCurrentCampaign(true));
    $("btnAiCopyGuide")?.addEventListener("click", () => {
      if (!activeAiEntry?.guide || !window.ClipRadarAI) return;
      navigator.clipboard?.writeText(window.ClipRadarAI.formatGuideAsText(c, activeAiEntry.guide));
      showToast("📋 पूरी AI Hindi Guide copy हो गई!");
    });
    if (
      !aiCachedEntry &&
      window.ClipRadarAI?.hasApiKey?.() &&
      window.ClipRadarAI.getConfig().autoAnalyzeOnOpen
    ) {
      runAiForCurrentCampaign(false);
    }

    $("btnSaveNote")?.addEventListener("click", () => {
      const note = $("drawerNoteInput").value;
      state.tracker[id] = { ...(state.tracker[id] || {}), status: t.status || "watching", note, updatedAt: new Date().toISOString() };
      saveStore(STORE_KEYS.tracker, state.tracker);
      renderKPIs();
      renderWatchlist();
      showToast("✓ Note save हो गया");
    });

    $("inspoForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const url = $("inspoUrl").value.trim();
      const note = $("inspoNote").value.trim();
      const plat = /instagram/i.test(url) ? "IG Reel" : /tiktok/i.test(url) ? "TikTok" : /youtu/i.test(url) ? "YT Short" : /x\.com|twitter/i.test(url) ? "X" : "Clip";
      state.inspo[id] = [{ url, note, platform: plat, savedAt: new Date().toISOString() }, ...(state.inspo[id] || [])];
      saveStore(STORE_KEYS.inspo, state.inspo);
      openDetailDrawer(id, "otherClippersSection");
      showToast("✓ Competitor clip inspiration save हो गई!");
    });

    container.querySelectorAll("[data-del-inspo]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.delInspo);
        state.inspo[id] = (state.inspo[id] || []).filter((_, i) => i !== idx);
        saveStore(STORE_KEYS.inspo, state.inspo);
        openDetailDrawer(id, "otherClippersSection");
      });
    });

    bindYtVideoEvents(container);

    // Ensure any old drawers are closed & switch to full-page view
    $("detailOverlay").classList.add("hidden");
    $("detailDrawer").classList.add("hidden");
    $("alertsDrawer").classList.add("hidden");
    showMainView("detail");
    history.replaceState(null, "", `#campaign/${encodeURIComponent(id)}`);
    if (scrollToId) {
      setTimeout(() => {
        document.getElementById(scrollToId)?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 60);
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  function closeDrawers() {
    $("detailOverlay").classList.add("hidden");
    $("detailDrawer").classList.add("hidden");
    $("alertsDrawer").classList.add("hidden");
  }

  function renderAlertBanner() {
    const unread = getUnreadAlerts();
    const banner = $("alertBanner");
    if (!unread.length) {
      banner.classList.add("hidden");
      return;
    }
    const top = unread[0];
    $("alertBannerTitle").textContent = top.title;
    $("alertBannerMsg").textContent = top.message;
    banner.classList.remove("hidden");
  }

  function renderAlertsDrawer() {
    const list = $("alertsList");
    if (!state.alerts.length) {
      list.innerHTML = `<p class="muted">अभी कोई alert नहीं है। नया campaign आने या budget कम होने पर यहाँ दिखेगा।</p>`;
      return;
    }
    list.innerHTML = state.alerts.map((a) => {
      const unread = !state.seenAlerts.has(a.id);
      const sevClass = `sev-${a.severity || "info"}`;
      return `
        <div class="alert-item ${sevClass} ${unread ? "unread" : ""}">
          <strong>${esc(a.title)}</strong>
          <p>${esc(a.message)}</p>
          <div class="alert-meta">
            <span>${esc((a.category || "all").toUpperCase())} · ${timeAgo(a.timestamp)}</span>
            ${a.campaignId ? `<button class="btn btn-sm btn-ghost" data-alert-open="${esc(a.campaignId)}">खोलें</button>` : ""}
          </div>
        </div>
      `;
    }).join("");

    list.querySelectorAll("[data-alert-open]").forEach((btn) => {
      btn.addEventListener("click", () => {
        $("alertsDrawer").classList.add("hidden");
        openDetailDrawer(btn.dataset.alertOpen);
      });
    });
  }

  function renderEarnings() {
    const tbody = $("clipsTableBody");
    const byNiche = {};
    const byAgency = {};
    for (const clip of state.clips) {
      const hrs = Number(clip.hours || 0.5);
      const ag = (clip.agency || "General").trim() || "General";

      byNiche[clip.category] = byNiche[clip.category] || { views: 0, payout: 0, hours: 0, count: 0 };
      byNiche[clip.category].views += Number(clip.views || 0);
      byNiche[clip.category].payout += Number(clip.payout || 0);
      byNiche[clip.category].hours += hrs;
      byNiche[clip.category].count += 1;

      byAgency[ag] = byAgency[ag] || { total: 0, approved: 0, rejected: 0, payout: 0, hours: 0 };
      byAgency[ag].total += 1;
      byAgency[ag].payout += Number(clip.payout || 0);
      byAgency[ag].hours += hrs;
      if (clip.status === "approved" || clip.status === "paid") byAgency[ag].approved += 1;
      if (clip.status === "rejected") byAgency[ag].rejected += 1;
    }

    $("nicheBreakdown").innerHTML = Object.entries(byNiche).map(([cat, info]) => {
      const meta = CATEGORY_META[cat] || CATEGORY_META.other;
      const rph = info.hours > 0 ? info.payout / info.hours : 0;
      return `
        <div class="kpi-card">
          <span class="kpi-label">${meta.icon} ${esc(meta.label)}</span>
          <strong class="kpi-value mono">${fmtMoney(info.payout)}</strong>
          <span class="kpi-sub">${info.count} clips · ${fmtNum(info.views)} views · <strong>${fmtMoney(rph)}/hr</strong></span>
        </div>
      `;
    }).join("");

    const agencyWrap = $("agencyTrustWrap");
    if (agencyWrap) {
      const rows = Object.entries(byAgency);
      agencyWrap.innerHTML = rows.length
        ? `<table class="data-table"><thead><tr><th>🏢 Agency</th><th>Clips</th><th>Approval %</th><th>Rejected</th><th>Avg $/hr</th><th>कुल कमाई</th></tr></thead><tbody>` +
          rows.map(([ag, info]) => {
            const appPct = info.total > 0 ? Math.round((info.approved / info.total) * 100) : 0;
            const rph = info.hours > 0 ? info.payout / info.hours : 0;
            return `<tr><td><strong>${esc(ag)}</strong></td><td>${info.total}</td><td>${appPct}%</td><td>${info.rejected}</td><td class="mono">${fmtMoney(rph)}/hr</td><td class="mono">${fmtMoney(info.payout)}</td></tr>`;
          }).join("") + `</tbody></table>`
        : "";
    }

    if (!state.clips.length) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:24px;">अभी कोई clip नहीं जोड़ी है। ऊपर form से अपनी पहली clip log करें!</td></tr>`;
      return;
    }

    tbody.innerHTML = state.clips.map((c, idx) => {
      const meta = CATEGORY_META[c.category] || CATEGORY_META.other;
      const hrs = Number(c.hours || 0.5);
      const rph = hrs > 0 ? Number(c.payout || 0) / hrs : 0;
      const mvrTarget = Number(c.mvrTarget || 10000);
      const mvrPct = mvrTarget > 0 ? Math.min(100, Math.round((Number(c.views || 0) / mvrTarget) * 100)) : 0;
      return `
        <tr>
          <td class="mono">${esc((c.date || "").slice(0, 10))}</td>
          <td>${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener" style="color:var(--blue)">${esc(c.campaign)}</a>` : esc(c.campaign)}<div class="muted" style="font-size:11px">${esc(c.agency || "—")}</div></td>
          <td><span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label.split(" ")[0])}</span></td>
          <td>${esc(c.platform)}</td>
          <td class="mono">${fmtNum(c.views)} / ${fmtNum(mvrTarget)}<div class="mvr-bar-wrap"><div class="mvr-bar"><div class="mvr-fill" style="width:${mvrPct}%"></div></div></div></td>
          <td class="mono">${hrs}h · ${fmtMoney(rph)}/hr</td>
          <td class="mono">${fmtMoney(c.payout)}</td>
          <td>${esc(c.status)}</td>
          <td><button class="btn btn-sm btn-ghost" data-del-clip="${idx}">✕</button></td>
        </tr>
      `;
    }).join("");

    tbody.querySelectorAll("[data-del-clip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.clips.splice(Number(btn.dataset.delClip), 1);
        saveStore(STORE_KEYS.clips, state.clips);
        renderEarnings();
        renderKPIs();
      });
    });
  }

  function renderSettings() {
    const s = state.payload?.stats || {};
    $("syncInfoList").innerHTML = `
      <div class="kv-row"><span>आख़िरी Auto-Sync</span><strong class="mono">${esc(state.payload?.updatedAt || "—")}</strong></div>
      <div class="kv-row"><span>कुल Live Campaigns</span><strong>${s.liveCount ?? "—"}</strong></div>
      <div class="kv-row"><span>🟣 CR Discover (Live)</span><strong>${s.bySource?.discover ?? 0}</strong></div>
      <div class="kv-row"><span>🟠 Clip Farm (Live)</span><strong>${s.bySource?.clipfarm ?? 0}</strong></div>
      <div class="kv-row"><span>🔵 Reach Clipping (Live)</span><strong>${s.bySource?.reachclipping ?? 0}</strong></div>
      <div class="kv-row"><span>पुरानें (Archive)</span><strong>${s.endedCount ?? "—"}</strong></div>
      <div class="kv-row"><span>Sync Errors</span><strong>${s.syncErrors ?? 0}</strong></div>
      <div class="kv-row"><span>Manual Campaigns</span><strong>${state.manualCampaigns.length}</strong></div>
      <div class="kv-row"><span>Logged Clips</span><strong>${state.clips.length}</strong></div>
    `;
  }

  function bindEvents() {
    // Day / Night (Light / Dark) Mode Toggle
    const applyTheme = (mode) => {
      const isLight = mode === "light";
      document.documentElement.setAttribute("data-theme", isLight ? "light" : "dark");
      if ($("themeIcon")) $("themeIcon").textContent = isLight ? "🌙" : "☀️";
      if ($("themeText")) $("themeText").textContent = isLight ? "Night" : "Day";
      try { localStorage.setItem(STORE_KEYS.theme, isLight ? "light" : "dark"); } catch {}
    };
    applyTheme(localStorage.getItem(STORE_KEYS.theme) || "dark");
    $("btnThemeToggle")?.addEventListener("click", () => {
      const cur = document.documentElement.getAttribute("data-theme") || "dark";
      const next = cur === "light" ? "dark" : "light";
      applyTheme(next);
      showToast(next === "light" ? "☀️ Day (Light) Mode चालू!" : "🌙 Night (Dark) Mode चालू!");
    });

    // Language toggle
    document.querySelectorAll(".lang-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.lang === state.lang);
      btn.addEventListener("click", () => {
        state.lang = btn.dataset.lang;
        saveStore(STORE_KEYS.lang, state.lang);
        document.querySelectorAll(".lang-btn").forEach((b) => b.classList.toggle("active", b === btn));
        if (state.openCampaignId) openDetailDrawer(state.openCampaignId);
        showToast(state.lang === "hi" ? "Rules: आसान Hinglish में" : state.lang === "both" ? "Rules: Hinglish + English दोनों" : "Rules: Original English");
      });
    });

    // Quick refresh all budgets (reload latest JSON)
    $("btnRefreshAllBudgets").addEventListener("click", () => loadData(true));

    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.openCampaignId = null;
        showMainView(btn.dataset.view);
      });
    });
    $("btnBackToFeed")?.addEventListener("click", closeDetailPage);

    // Time window chips (3h / 7h / 10h / 24h / Today / Yesterday / Date)
    document.querySelectorAll(".time-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeTimeWindow = btn.dataset.time;
        state.exactDate = "";
        if ($("filterExactDate")) $("filterExactDate").value = "";
        $("btnClearDate")?.classList.add("hidden");
        document.querySelectorAll(".time-chip").forEach((b) => b.classList.toggle("active", b === btn));
        if (btn.dataset.time !== "all") $("sortBy").value = "newest";
        renderCampaigns();
      });
    });

    $("filterExactDate")?.addEventListener("change", (e) => {
      state.exactDate = e.target.value || "";
      $("btnClearDate")?.classList.toggle("hidden", !state.exactDate);
      if (state.exactDate) {
        state.activeTimeWindow = "all";
        document.querySelectorAll(".time-chip").forEach((b) => b.classList.remove("active"));
        $("sortBy").value = "newest";
      } else {
        document.querySelector('.time-chip[data-time="all"]')?.classList.add("active");
      }
      renderCampaigns();
    });

    $("btnClearDate")?.addEventListener("click", () => {
      state.exactDate = "";
      $("filterExactDate").value = "";
      $("btnClearDate").classList.add("hidden");
      state.activeTimeWindow = "all";
      document.querySelectorAll(".time-chip").forEach((b) => b.classList.toggle("active", b.dataset.time === "all"));
      renderCampaigns();
    });

    document.querySelectorAll(".lt-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.launchTabWindow = btn.dataset.lt;
        if ($("launchTabDate")) $("launchTabDate").value = "";
        document.querySelectorAll(".lt-chip").forEach((b) => b.classList.toggle("active", b === btn));
        renderLaunchesTimeline();
      });
    });
    $("launchTabDate")?.addEventListener("change", () => {
      if ($("launchTabDate").value) {
        state.launchTabWindow = "all";
        document.querySelectorAll(".lt-chip").forEach((b) => b.classList.remove("active"));
      } else {
        document.querySelector('.lt-chip[data-lt="all"]')?.classList.add("active");
      }
      renderLaunchesTimeline();
    });
    $("launchTabCat")?.addEventListener("change", renderLaunchesTimeline);

    // Filters
    ["searchInput", "filterSource", "filterAgency", "filterStatus", "filterFormat", "filterDealType", "filterPlatform", "filterLogo", "filterApp", "filterBudget", "sortBy"].forEach((id) => {
      $(id)?.addEventListener(id === "searchInput" ? "input" : "change", () => {
        if (id === "filterStatus" || id === "filterSource") {
          renderTimeCounts();
          renderCategories();
        }
        if (id === "filterAgency") renderAgencyOptions();
        renderCampaigns();
      });
    });

    const resetAllFilters = () => {
      state.activeCategory = "all";
      state.activeTimeWindow = "all";
      state.exactDate = "";
      if ($("filterExactDate")) $("filterExactDate").value = "";
      $("btnClearDate")?.classList.add("hidden");
      document.querySelectorAll(".time-chip").forEach((b) => b.classList.toggle("active", b.dataset.time === "all"));
      $("searchInput").value = "";
      $("filterSource").value = "all";
      if ($("filterAgency")) $("filterAgency").value = "all";
      $("filterStatus").value = "live";
      $("filterFormat").value = "all";
      $("filterDealType").value = "all";
      $("filterPlatform").value = "all";
      $("filterLogo").value = "all";
      $("filterApp").value = "all";
      $("filterBudget").value = "all";
      $("sortBy").value = "remaining_desc";
      renderTimeCounts();
      renderCategories();
      renderCampaigns();
    };
    $("btnResetFilters").addEventListener("click", resetAllFilters);
    $("btnEmptyReset").addEventListener("click", resetAllFilters);
    $("trackerStatusFilter").addEventListener("change", renderWatchlist);

    // Clippers Video Feed Filters
    ["cfSearch", "cfCampaign", "cfCategory", "cfKind", "cfSort"].forEach((id) => {
      $(id)?.addEventListener(id === "cfSearch" ? "input" : "change", renderClippersFeed);
    });
    const resetCf = () => {
      $("cfSearch").value = "";
      $("cfCampaign").value = "all";
      $("cfCategory").value = "all";
      $("cfKind").value = "all";
      $("cfSort").value = "score";
      renderClippersFeed();
    };
    $("btnCfReset")?.addEventListener("click", resetCf);
    $("btnCfEmptyReset")?.addEventListener("click", resetCf);

    // Drawers & Modals
    $("btnCloseDrawer").addEventListener("click", closeDrawers);
    $("btnCloseAlerts").addEventListener("click", closeDrawers);
    $("detailOverlay").addEventListener("click", closeDrawers);
    $("btnAlertsDrawer").addEventListener("click", () => {
      $("detailOverlay").classList.remove("hidden");
      $("alertsDrawer").classList.remove("hidden");
      renderAlertsDrawer();
    });
    $("btnViewBannerAlert").addEventListener("click", () => {
      $("detailOverlay").classList.remove("hidden");
      $("alertsDrawer").classList.remove("hidden");
      renderAlertsDrawer();
    });
    $("btnDismissBanner").addEventListener("click", () => {
      const top = getUnreadAlerts()[0];
      if (top) state.seenAlerts.add(top.id);
      saveStore(STORE_KEYS.seenAlerts, [...state.seenAlerts]);
      renderAlertBanner();
      renderKPIs();
    });
    $("btnMarkAllRead").addEventListener("click", () => {
      state.alerts.forEach((a) => state.seenAlerts.add(a.id));
      saveStore(STORE_KEYS.seenAlerts, [...state.seenAlerts]);
      renderAlertBanner();
      renderAlertsDrawer();
      renderKPIs();
      showToast("सभी alerts पढ़े हुए mark हो गए");
    });

    // Browser Notifications
    const syncNotifyUi = () => {
      if (!("Notification" in window)) {
        $("notifyText").textContent = "Alerts नहीं";
        return;
      }
      if (Notification.permission === "granted") {
        $("notifyIcon").textContent = "✅";
        $("notifyText").textContent = "Alerts ON";
      }
    };
    syncNotifyUi();
    $("btnNotify").addEventListener("click", async () => {
      if (!("Notification" in window)) return showToast("इस browser में notifications support नहीं है");
      const perm = await Notification.requestPermission();
      syncNotifyUi();
      showToast(perm === "granted" ? "✓ Browser Alerts चालू हो गए!" : "Notification permission नहीं मिली");
    });

    // Add Manual Campaign Modal
    const openModal = () => {
      $("modalOverlay").classList.remove("hidden");
      $("addModal").classList.remove("hidden");
    };
    const closeModal = () => {
      $("modalOverlay").classList.add("hidden");
      $("addModal").classList.add("hidden");
    };
    $("btnAddCampaign").addEventListener("click", openModal);
    $("btnCloseModal").addEventListener("click", closeModal);
    $("btnCancelModal").addEventListener("click", closeModal);
    $("modalOverlay").addEventListener("click", closeModal);

    $("manualCampaignForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const total = Number($("mcBudget").value || 0);
      const rem = $("mcRemaining").value !== "" ? Number($("mcRemaining").value) : total;
      const spent = Math.max(0, total - rem);
      const spentPct = total > 0 ? Math.min(100, Math.round((spent / total) * 1000) / 10) : 0;
      const cat = $("mcCategory").value;
      const cpmVal = $("mcCpm").value ? Number($("mcCpm").value) : null;
      const deal = $("mcDealType").value;

      const item = {
        id: `manual:${Date.now()}`,
        slug: `manual-${Date.now()}`,
        source: "manual",
        sourceName: "Manual Entry",
        isManual: true,
        isNew: true,
        status: "live",
        title: $("mcTitle").value.trim(),
        creator: $("mcCreator").value.trim() || "Custom",
        primaryCategory: cat,
        categories: [cat],
        dealType: deal,
        cpm: cpmVal,
        payLabel: cpmVal ? `$${cpmVal} per 1K views` : (deal === "pool" ? "Pool split" : "Custom"),
        minPayout: null,
        maxPayout: null,
        mvr: $("mcMvr").value ? Number($("mcMvr").value) : null,
        budget: { total, spent, remaining: rem, spentPct, currency: "USD", hasLiveApi: false, spentDelta: 0, totalDelta: 0 },
        platforms: ["TikTok", "Instagram", "YouTube"],
        logoRule: $("mcLogoRule").value,
        aspectRatio: "9:16",
        duration: "नियम देखें",
        captionsRequired: true,
        submitWindow: $("mcSubmitWindow").value.trim(),
        audienceReq: "Brief देखें",
        url: $("mcUrl").value.trim(),
        hashtags: $("mcHashtags").value.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean).map((h) => (h.startsWith("#") ? h : `#${h}`)),
        requirements: $("mcRules").value.split("\n").map((s) => s.trim()).filter(Boolean),
        redFlags: $("mcFlags").value.split("\n").map((s) => s.trim()).filter(Boolean),
        hooks: [],
        resources: [],
        firstSeenAt: new Date().toISOString(),
      };

      state.manualCampaigns.unshift(item);
      saveStore(STORE_KEYS.manual, state.manualCampaigns);
      $("manualCampaignForm").reset();
      closeModal();
      renderAll();
      showToast("✓ नया campaign जुड़ गया!");
    });

    // Pro Feature #3: Presets & Auto-Hide Dead toggle
    $("toggleHideDead")?.addEventListener("change", (e) => {
      state.hideDead = e.target.checked;
      renderCampaigns();
    });
    const applyPreset = (cat, opts = {}) => {
      state.activeCategory = cat;
      state.activeTimeWindow = "all";
      state.exactDate = "";
      state.hideDead = true;
      if ($("toggleHideDead")) $("toggleHideDead").checked = true;
      $("filterStatus").value = "live";
      $("filterSource").value = "all";
      if ($("filterAgency")) $("filterAgency").value = "all";
      $("filterFormat").value = opts.format || "all";
      $("filterApp").value = opts.direct ? "direct" : "all";
      $("filterBudget").value = opts.budget || "fresh";
      $("sortBy").value = "opp_score";
      renderTimeCounts();
      renderCategories();
      renderCampaigns();
      showToast(opts.msg || "Preset लागू हो गया!");
    };
    $("presetBeginnerCpm")?.addEventListener("click", () => {
      $("filterDealType").value = "per_view";
      $("filterStatus").value = "live";
      $("filterBudget").value = "all";
      if ($("toggleHideDead")) $("toggleHideDead").checked = true;
      state.activeCategory = "all";
      $("sortBy").value = "opp_score";
      renderTimeCounts();
      renderCategories();
      renderCampaigns();
      showToast("💵 Beginner CPM Mode: सिर्फ़ अच्छे Live CPM campaigns (Pool & Dead छुपे हुए)!");
    });
    $("presetBestMoney")?.addEventListener("click", () => applyPreset("core", { direct: true, budget: "fresh", msg: "🔥 Best Fresh Money (Core + Direct Join + <50% Spent)" }));
    $("presetLogo")?.addEventListener("click", () => applyPreset("logo", { budget: "fresh", msg: "🏷️ Fresh Logo / Watermark Campaigns" }));
    $("presetPodcast")?.addEventListener("click", () => applyPreset("podcast", { budget: "fresh", msg: "🎙️ Fresh Podcast Campaigns" }));
    $("presetGaming")?.addEventListener("click", () => applyPreset("gaming", { budget: "fresh", msg: "🎮 Fresh Gaming / GTA Campaigns" }));

    // Pro Feature #5: Floating Timer stop
    $("btnStopTimer")?.addEventListener("click", () => window.ClipRadarPro?.stopSubmitTimer());

    // Pro Feature #7: Accounts CRUD
    $("btnAddAccount")?.addEventListener("click", () => $("accountForm")?.classList.toggle("hidden"));
    $("accountForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!window.ClipRadarPro) return;
      const list = window.ClipRadarPro.getAccounts();
      list.push({
        id: `acc-${Date.now()}`,
        name: $("accName").value.trim(),
        handle: $("accHandle").value.trim(),
        niche: $("accNiche").value,
        tier1Pct: Number($("accTier1").value || 50),
        status: $("accStatus").value,
      });
      window.ClipRadarPro.saveAccounts(list);
      $("accountForm").reset();
      $("accountForm").classList.add("hidden");
      renderAll();
      showToast("✓ Account save हो गया!");
    });

    // Pro Feature #4: Sample Telegram/Discord Alert Preview
    $("btnPreviewAlertMsg")?.addEventListener("click", () => {
      showToast("Sample: 🚀 नया Campaign (PODCAST): Budget $10,000 · $1.50/1K · Direct Join!");
    });

    // Pro Feature #10: Cloud Personal Sync (Google Apps Script)
    if ($("cloudSyncUrl") && window.ClipRadarPro) {
      $("cloudSyncUrl").value = window.ClipRadarPro.getCloudUrl();
    }
    $("btnSaveCloudUrl")?.addEventListener("click", () => {
      window.ClipRadarPro?.setCloudUrl($("cloudSyncUrl").value);
      showToast("✓ Cloud Sync URL save हो गया!");
    });
    $("btnCopyGasCode")?.addEventListener("click", () => {
      const pre = $("gasCodePreview");
      if (!window.ClipRadarPro || !pre) return;
      pre.textContent = window.ClipRadarPro.APPS_SCRIPT_TEMPLATE;
      pre.classList.remove("hidden");
      navigator.clipboard?.writeText(window.ClipRadarPro.APPS_SCRIPT_TEMPLATE);
      showToast("📋 Code.gs copy हो गया!");
    });
    $("btnCloudPush")?.addEventListener("click", async () => {
      try {
        await window.ClipRadarPro.pushToCloud({
          updatedAt: new Date().toISOString(),
          tracker: state.tracker,
          manualCampaigns: state.manualCampaigns,
          clips: state.clips,
          checks: state.checks,
          inspo: state.inspo,
          accounts: window.ClipRadarPro.getAccounts(),
        });
        showToast("☁️ Personal data Cloud (Google Sheets) पर Push हो गया!");
      } catch (err) {
        showToast(`Cloud Push error: ${err.message}`);
      }
    });
    $("btnCloudPull")?.addEventListener("click", async () => {
      try {
        const data = await window.ClipRadarPro.pullFromCloud();
        if (data.tracker) state.tracker = data.tracker;
        if (Array.isArray(data.manualCampaigns)) state.manualCampaigns = data.manualCampaigns;
        if (Array.isArray(data.clips)) state.clips = data.clips;
        if (data.checks) state.checks = data.checks;
        if (data.inspo) state.inspo = data.inspo;
        if (Array.isArray(data.accounts)) window.ClipRadarPro.saveAccounts(data.accounts);
        saveStore(STORE_KEYS.tracker, state.tracker);
        saveStore(STORE_KEYS.manual, state.manualCampaigns);
        saveStore(STORE_KEYS.clips, state.clips);
        saveStore(STORE_KEYS.checks, state.checks);
        saveStore(STORE_KEYS.inspo, state.inspo);
        renderAll();
        showToast("☁️ Cloud से latest data Pull हो गया!");
      } catch (err) {
        showToast(`Cloud Pull error: ${err.message}`);
      }
    });

    // Clips Form (upgraded with Agency, MVR Target, Editing Hours)
    $("clipForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.clips.unshift({
        date: new Date().toISOString(),
        campaign: $("clipCampaign").value.trim(),
        agency: $("clipAgency")?.value.trim() || "General",
        category: $("clipCategory").value,
        platform: $("clipPlatform").value,
        url: $("clipUrl").value.trim(),
        views: Number($("clipViews").value || 0),
        mvrTarget: Number($("clipMvrTarget")?.value || 10000),
        hours: Number($("clipHours")?.value || 0.5),
        payout: Number($("clipPayout").value || 0),
        status: $("clipStatus").value,
      });
      saveStore(STORE_KEYS.clips, state.clips);
      $("clipForm").reset();
      renderEarnings();
      renderKPIs();
      showToast("✓ Clip save हो गई!");
    });

    // AI Rules Engine (LLM API Key) settings wiring
    updateAiStatusUi = () => {
      if (!window.ClipRadarAI) return;
      const cfg = window.ClipRadarAI.getConfig();
      const ready = window.ClipRadarAI.hasApiKey();
      const pMeta = window.ClipRadarAI.PROVIDERS[cfg.provider] || window.ClipRadarAI.PROVIDERS.gemini;

      const sharedCount = window.ClipRadarAI?.getSharedCount ? window.ClipRadarAI.getSharedCount() : 0;
      if ($("aiTopDot")) $("aiTopDot").classList.toggle("ready", ready || sharedCount > 0);
      if ($("aiKeyStatusBadge")) {
        $("aiKeyStatusBadge").textContent = ready
          ? `✅ Browser Key · ${cfg.provider.toUpperCase()} (${cfg.model})`
          : sharedCount > 0
          ? `✅ Auto-Sync Active · ${sharedCount} Hindi Guides Ready`
          : "⚠️ Key Not Set";
        $("aiKeyStatusBadge").className = `badge ${ready || sharedCount > 0 ? "opp-strong" : "opp-skip"}`;
      }
      if ($("aiCacheCount")) $("aiCacheCount").textContent = String(window.ClipRadarAI.getCacheCount());
      if ($("aiBaseUrlWrap")) $("aiBaseUrlWrap").style.display = cfg.provider === "custom" ? "flex" : "none";
      if ($("aiApiKey") && document.activeElement !== $("aiApiKey")) {
        $("aiApiKey").placeholder = pMeta.keyPlaceholder || "API Key...";
      }
      if ($("aiKeyHelpLink")) {
        if (pMeta.keyHelpUrl) {
          $("aiKeyHelpLink").href = pMeta.keyHelpUrl;
          $("aiKeyHelpLink").textContent = pMeta.keyHelpLabel;
          $("aiKeyHelpLink").style.display = "inline";
        } else {
          $("aiKeyHelpLink").style.display = "none";
        }
      }
      if ($("aiModelSuggestions")) {
        $("aiModelSuggestions").innerHTML = (pMeta.models || []).map((m) => `<option value="${esc(m)}"></option>`).join("");
      }
    };

    const loadAiFormFromConfig = () => {
      if (!window.ClipRadarAI) return;
      const cfg = window.ClipRadarAI.getConfig();
      if ($("aiProvider")) $("aiProvider").value = cfg.provider;
      if ($("aiModel")) $("aiModel").value = cfg.model || "";
      if ($("aiBaseUrl")) $("aiBaseUrl").value = cfg.baseUrl || "";
      if ($("aiApiKey")) $("aiApiKey").value = cfg.apiKey || "";
      if ($("aiAutoAnalyze")) $("aiAutoAnalyze").checked = cfg.autoAnalyzeOnOpen !== false;
      if ($("aiOnlyGoodCpm")) $("aiOnlyGoodCpm").checked = cfg.onlyGoodCpm !== false;
      updateAiStatusUi();
    };

    const readAiForm = () => ({
      provider: $("aiProvider")?.value || "gemini",
      model: ($("aiModel")?.value || "").trim(),
      baseUrl: ($("aiBaseUrl")?.value || "").trim(),
      apiKey: ($("aiApiKey")?.value || "").trim(),
      autoAnalyzeOnOpen: $("aiAutoAnalyze") ? $("aiAutoAnalyze").checked : true,
      onlyGoodCpm: $("aiOnlyGoodCpm") ? $("aiOnlyGoodCpm").checked : true,
    });

    const setAiMsg = (text, tone = "") => {
      const el = $("aiSettingsMsg");
      if (!el) return;
      el.textContent = text;
      el.className = `ai-settings-msg ${tone}`.trim();
    };

    $("btnOpenAiKey")?.addEventListener("click", () => {
      state.openCampaignId = null;
      showMainView("settings");
      loadAiFormFromConfig();
      setTimeout(() => {
        $("aiSettingsCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
        $("aiApiKey")?.focus();
      }, 60);
    });

    $("aiProvider")?.addEventListener("change", () => {
      if (!window.ClipRadarAI) return;
      const p = $("aiProvider").value;
      const pMeta = window.ClipRadarAI.PROVIDERS[p] || window.ClipRadarAI.PROVIDERS.gemini;
      if ($("aiModel")) $("aiModel").value = pMeta.defaultModel || "";
      if ($("aiBaseUrlWrap")) $("aiBaseUrlWrap").style.display = p === "custom" ? "flex" : "none";
      if ($("aiApiKey")) $("aiApiKey").placeholder = pMeta.keyPlaceholder || "API Key...";
      if ($("aiKeyHelpLink")) {
        if (pMeta.keyHelpUrl) {
          $("aiKeyHelpLink").href = pMeta.keyHelpUrl;
          $("aiKeyHelpLink").textContent = pMeta.keyHelpLabel;
          $("aiKeyHelpLink").style.display = "inline";
        } else {
          $("aiKeyHelpLink").style.display = "none";
        }
      }
      if ($("aiModelSuggestions")) {
        $("aiModelSuggestions").innerHTML = (pMeta.models || []).map((m) => `<option value="${esc(m)}"></option>`).join("");
      }
    });

    $("btnToggleAiKeyVis")?.addEventListener("click", () => {
      const inp = $("aiApiKey");
      if (!inp) return;
      inp.type = inp.type === "password" ? "text" : "password";
    });

    $("btnAiSaveOnly")?.addEventListener("click", () => {
      if (!window.ClipRadarAI) return;
      window.ClipRadarAI.saveConfig(readAiForm());
      updateAiStatusUi();
      setAiMsg("✅ API Key & settings इस browser में save हो गईं!", "ok");
      showToast("✅ AI Key save हो गई");
    });

    $("btnAiSaveAndTest")?.addEventListener("click", async () => {
      if (!window.ClipRadarAI) return;
      const form = readAiForm();
      if (!form.apiKey) {
        setAiMsg("⚠️ पहले API Key paste करें।", "err");
        $("aiApiKey")?.focus();
        return;
      }
      const btn = $("btnAiSaveAndTest");
      btn.disabled = true;
      setAiMsg("⏳ API Key Save और Test हो रही है…");
      try {
        const saved = window.ClipRadarAI.saveConfig(form);
        const testRes = await window.ClipRadarAI.testApiKey(saved);
        updateAiStatusUi();
        setAiMsg(`✅ Connected & Working! (${testRes.provider.toUpperCase()} · ${testRes.model}) — अब किसी भी campaign को खोलकर आसान हिंदी Rules देखें!`, "ok");
        showToast("✅ AI API Key काम कर रही है!");
      } catch (err) {
        updateAiStatusUi();
        setAiMsg(`❌ Key Test Fail: ${err.message} — दूसरी Key या Model चुनकर दोबारा try करें।`, "err");
      } finally {
        btn.disabled = false;
      }
    });

    $("btnAiClearKey")?.addEventListener("click", () => {
      if (!window.ClipRadarAI) return;
      window.ClipRadarAI.saveConfig({ apiKey: "" });
      if ($("aiApiKey")) $("aiApiKey").value = "";
      updateAiStatusUi();
      setAiMsg("🗑️ API Key हटा दी गई। जब चाहें नई Key जोड़ें।");
      showToast("AI Key हटाई गई");
    });

    $("btnAiClearCache")?.addEventListener("click", () => {
      if (!window.ClipRadarAI) return;
      window.ClipRadarAI.clearCache();
      updateAiStatusUi();
      renderCampaigns();
      setAiMsg("🧹 AI Cache साफ़ कर दिया गया।");
      showToast("AI Cache cleared");
    });

    $("btnAiBatchAnalyze")?.addEventListener("click", async () => {
      if (!window.ClipRadarAI) return;
      if (!window.ClipRadarAI.hasApiKey()) {
        setAiMsg("⚠️ पहले API Key डालकर Save करें।", "err");
        $("aiApiKey")?.focus();
        return;
      }
      const onlyGood = $("aiOnlyGoodCpm") ? $("aiOnlyGoodCpm").checked : true;
      const all = getAllCampaigns().filter((c) => c.status === "live");
      const filtered = onlyGood ? all.filter((c) => window.ClipRadarAI.isWorthAnalyzingForBeginner(c)) : all;
      const sorted = filtered
        .slice()
        .sort((a, b) => (window.ClipRadarPro?.computeOpportunityScore(b).score || 0) - (window.ClipRadarPro?.computeOpportunityScore(a).score || 0));
      const todo = sorted.filter((c) => !window.ClipRadarAI.getCachedGuide(c)).slice(0, 5);
      if (!todo.length) {
        setAiMsg("✅ Top CPM campaigns पहले से AI-analyzed (cached) हैं!", "ok");
        return;
      }
      const btn = $("btnAiBatchAnalyze");
      btn.disabled = true;
      let done = 0;
      let failed = 0;
      for (const camp of todo) {
        setAiMsg(`⏳ Analyze हो रहा है (${done + 1}/${todo.length}): ${camp.title}…`);
        try {
          await window.ClipRadarAI.analyzeCampaign(camp, false);
          done++;
        } catch (err) {
          failed++;
          setAiMsg(`⚠️ "${camp.title}" पर error: ${err.message}`, "err");
          if (/401|403|429|quota|invalid/i.test(err.message || "")) break;
        }
        updateAiStatusUi();
      }
      btn.disabled = false;
      renderCampaigns();
      if (done > 0) {
        setAiMsg(`✅ ${done} Top CPM campaigns की Hindi Guide तैयार हो गई! (Failed: ${failed}) — Live Campaigns tab में 🤖 AI badge देखें।`, failed ? "err" : "ok");
        showToast(`✅ ${done} CPM campaigns AI-analyzed!`);
      }
    });

    loadAiFormFromConfig();

    $("btnToggleEndedSection")?.addEventListener("click", () => {
      $("endedCampaignGrid")?.classList.toggle("hidden");
    });

    // Settings actions
    $("btnReloadData").addEventListener("click", () => loadData(true));
    $("btnExportBackup").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify({
        exportedAt: new Date().toISOString(),
        tracker: state.tracker,
        manualCampaigns: state.manualCampaigns,
        clips: state.clips,
        checks: state.checks,
        inspo: state.inspo,
      }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `clipradar-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    });

    $("inputImportBackup").addEventListener("change", (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          if (data.tracker) state.tracker = data.tracker;
          if (Array.isArray(data.manualCampaigns)) state.manualCampaigns = data.manualCampaigns;
          if (Array.isArray(data.clips)) state.clips = data.clips;
          if (data.checks) state.checks = data.checks;
          if (data.inspo) state.inspo = data.inspo;
          saveStore(STORE_KEYS.tracker, state.tracker);
          saveStore(STORE_KEYS.manual, state.manualCampaigns);
          saveStore(STORE_KEYS.clips, state.clips);
          saveStore(STORE_KEYS.checks, state.checks);
          saveStore(STORE_KEYS.inspo, state.inspo);
          renderAll();
          showToast("✓ Backup import हो गया!");
        } catch {
          showToast("गलत JSON backup file है");
        }
      };
      reader.readAsText(file);
    });
  }

  window.addEventListener("hashchange", () => {
    if (!location.hash.startsWith("#campaign/") && state.activeView === "detail") {
      state.openCampaignId = null;
      showMainView(state.prevView && state.prevView !== "detail" ? state.prevView : "campaigns");
    }
  });

  bindEvents();
  if (window.ClipRadarAI?.loadSharedGuides) {
    window.ClipRadarAI.loadSharedGuides().then(() => {
      updateAiStatusUi();
      renderCampaigns();
      if (state.openCampaignId) openDetailDrawer(state.openCampaignId);
    });
  }
  loadData();
})();
