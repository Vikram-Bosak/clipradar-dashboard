/* ClipRadar Pro Clipper Module — Features #1 to #10 */
(function () {
  "use strict";

  const CORE_NICHES = new Set(["podcast", "logo", "gaming", "youtuber"]);
  const KEYS = {
    timer: "clipradar_submit_timer_v1",
    accounts: "clipradar_accounts_v1",
    cloudUrl: "clipradar_cloud_url_v1",
  };

  const DEFAULT_ACCOUNTS = [
    { id: "acc1", name: "Account #1 (Podcast US)", handle: "@YourPodcastClips", niche: "podcast", tier1Pct: 65, status: "active", note: "USA/UK/CA podcast clips" },
    { id: "acc2", name: "Account #2 (Gaming/GTA)", handle: "@YourGamingClips", niche: "gaming", tier1Pct: 55, status: "active", note: "GTA, Fortnite, gaming reactions" },
    { id: "acc3", name: "Account #3 (Streamers)", handle: "@YourStreamerClips", niche: "youtuber", tier1Pct: 60, status: "active", note: "IShowSpeed, Lacy, Jason, CORE" },
    { id: "acc4", name: "Account #4 (Logo/Brand)", handle: "@YourBrandClips", niche: "logo", tier1Pct: 50, status: "warming", note: "Watermark, logo & reposting" },
  ];

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  // Feature #1: Opportunity Score (0-100)
  function computeOpportunityScore(c) {
    if (typeof c.opportunityScore === "number" && c.opportunityTier && !c.isManual) {
      return { score: c.opportunityScore, tier: c.opportunityTier };
    }
    if (c.status !== "live") return { score: 0, tier: "skip" };
    const b = c.budget || {};
    const total = Number(b.total || 0);
    const rem = Number(b.remaining || 0);
    const spentPct = Number(b.spentPct || 0);
    if (total > 0 && (rem < 100 || spentPct >= 96)) return { score: 8, tier: "skip" };

    let score = 0;
    const cpm = Number(c.cpm || 0);
    if (c.dealType === "pool") score += total >= 15000 ? 22 : total >= 8000 ? 18 : 13;
    else if (cpm >= 2) score += 26;
    else if (cpm >= 1.5) score += 22;
    else if (cpm >= 1) score += 17;
    else if (cpm >= 0.7) score += 12;
    else if (cpm > 0) score += 7;
    else score += 10;

    score += ((Math.max(0, 100 - spentPct)) / 100) * 24;
    if (rem >= 20000) score += 18;
    else if (rem >= 10000) score += 15;
    else if (rem >= 5000) score += 12;
    else if (rem >= 2000) score += 9;
    else if (rem >= 500) score += 5;
    else score += 1;

    const creators = c.creatorCount;
    if (creators == null) score += 8;
    else if (creators <= 30) score += 14;
    else if (creators <= 100) score += 10;
    else if (creators <= 250) score += 6;
    else score += 2;

    const cats = c.categories || [c.primaryCategory];
    if (cats.some((x) => CORE_NICHES.has(x))) score += 10;
    if (!c.requiresApplication) score += 5;
    if (c.mvr != null && c.mvr <= 10000) score += 3;
    else if (c.isVerified) score += 2;

    const final = Math.round(Math.max(0, Math.min(100, score)));
    const tier = final >= 80 ? "gold" : final >= 65 ? "strong" : final >= 45 ? "ok" : "skip";
    return { score: final, tier };
  }

  function scoreBadgeHtml(c) {
    if (c.status !== "live") return "";
    const { score, tier } = computeOpportunityScore(c);
    const label = tier === "gold" ? `🔥 GOLD ${score}` : tier === "strong" ? `✅ ${score}` : tier === "ok" ? `🟡 ${score}` : `⏭ ${score}`;
    return `<span class="badge opp-badge opp-${tier}" title="Opportunity Score (CPM + Freshness + Competition + Core Niche)">${label}</span>`;
  }

  // Feature #2: Budget Burn Rate & ETA
  function formatBurnEta(c) {
    if (c.status !== "live") return "";
    const b = c.budget || {};
    const bph = Number(b.burnPerHour || 0);
    const eta = b.etaHours != null ? Number(b.etaHours) : null;
    if (bph <= 0 || eta == null || !Number.isFinite(eta)) {
      return "";
    }
    const rateTxt = bph >= 100 ? `$${Math.round(bph)}/hr` : `$${bph.toFixed(1)}/hr`;
    let etaTxt = "";
    if (eta < 1) etaTxt = `${Math.max(5, Math.round(eta * 60))} मिनट`;
    else if (eta < 48) etaTxt = `~${Math.round(eta)} घंटे`;
    else etaTxt = `~${Math.round(eta / 24)} दिन`;
    const cls = eta <= 12 ? "eta-urgent" : eta <= 48 ? "eta-mid" : "eta-safe";
    return `<span class="burn-eta ${cls}">⏳ Burn: ${rateTxt} · ${etaTxt} में खत्म</span>`;
  }

  // Feature #3: Dead / Exhausted / Ended Campaign Detector
  function isDeadCampaign(c) {
    if (!c) return false;
    if (c.status !== "live") return false;
    const b = c.budget || {};
    const total = Number(b.total || 0);
    const rem = Number(b.remaining || 0);
    const spentPct = Number(b.spentPct || 0);
    if (total <= 0) return false;
    return rem < 150 || (spentPct >= 95 && rem < 500);
  }

  function isExhaustedOrEnded(c) {
    if (!c) return false;
    if (c.status === "ended") return true;
    return isDeadCampaign(c);
  }

  // Feature #5: 30-Minute Submit Countdown Timer with Sound + Notification
  let timerInterval = null;
  let alerted5m = false;
  let alerted0m = false;

  function playBeep(freq = 880, dur = 0.22) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      osc.stop(ctx.currentTime + dur);
    } catch {}
  }

  function parseMinutesFromWindow(winStr) {
    const s = String(winStr || "").toLowerCase();
    const m = s.match(/(\d+)\s*(min|minute|hr|hour)/);
    if (!m) return 30;
    const val = Number(m[1]);
    return m[2].startsWith("h") ? Math.min(180, val * 60) : Math.max(5, Math.min(180, val));
  }

  function startSubmitTimer(campaignId, campaignTitle, minutes = 30) {
    const endAt = Date.now() + minutes * 60 * 1000;
    alerted5m = false;
    alerted0m = false;
    saveJson(KEYS.timer, { campaignId, campaignTitle, endAt, minutes });
    renderFloatingTimer();
  }

  function stopSubmitTimer() {
    localStorage.removeItem(KEYS.timer);
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
    document.getElementById("floatingTimer")?.classList.add("hidden");
  }

  function renderFloatingTimer() {
    const box = document.getElementById("floatingTimer");
    if (!box) return;
    const active = loadJson(KEYS.timer, null);
    if (!active || !active.endAt) {
      box.classList.add("hidden");
      return;
    }

    const tick = () => {
      const cur = loadJson(KEYS.timer, null);
      if (!cur) { stopSubmitTimer(); return; }
      const leftMs = cur.endAt - Date.now();
      const totalSec = Math.max(0, Math.floor(leftMs / 1000));
      const mm = String(Math.floor(totalSec / 60)).padStart(2, "0");
      const ss = String(totalSec % 60).padStart(2, "0");

      box.classList.remove("hidden");
      box.classList.toggle("urgent", totalSec <= 300 && totalSec > 0);
      box.classList.toggle("expired", totalSec === 0);
      const clock = document.getElementById("ftClock");
      const name = document.getElementById("ftTitle");
      if (clock) clock.textContent = totalSec === 0 ? "TIME UP!" : `${mm}:${ss}`;
      if (name) name.textContent = String(cur.campaignTitle || "Campaign").slice(0, 28);

      if (totalSec <= 300 && totalSec > 290 && !alerted5m) {
        alerted5m = true;
        playBeep(740, 0.25);
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("⏰ सिर्फ़ 5 मिनट बाकी!", { body: `तुरंत submit करें: ${cur.campaignTitle}` });
        }
      }
      if (totalSec === 0 && !alerted0m) {
        alerted0m = true;
        playBeep(980, 0.45);
        if ("Notification" in window && Notification.permission === "granted") {
          new Notification("🚨 Submit Timer खत्म!", { body: `Check करें: ${cur.campaignTitle}` });
        }
      }
    };

    tick();
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = setInterval(tick, 1000);
  }

  // Feature #6: Ready Caption Builder
  function buildReadyCaption(c, hookLine = "") {
    const tags = (c.hashtags || []).join(" ");
    const creator = c.creator && c.creator !== "Content Rewards" ? c.creator : "";
    const hook = hookLine.trim() || `Wait till the end! 🔥 ${creator ? `(${creator})` : ""}`.trim();
    const parts = [hook];
    if (creator && !hook.toLowerCase().includes(creator.toLowerCase())) {
      parts.push(`Credits: ${creator}`);
    }
    if (tags) parts.push(tags);
    return parts.join("\n\n");
  }

  // Feature #7: Multi-Account Niche Router
  function getAccounts() {
    return loadJson(KEYS.accounts, DEFAULT_ACCOUNTS);
  }

  function saveAccounts(list) {
    saveJson(KEYS.accounts, list);
  }

  function matchAccountForCampaign(c) {
    const accounts = getAccounts().filter((a) => a.status !== "shadowban");
    if (!accounts.length) return null;
    const cats = c.categories || [c.primaryCategory];
    const exact = accounts.find((a) => a.niche === c.primaryCategory);
    if (exact) return exact;
    const secondary = accounts.find((a) => cats.includes(a.niche));
    return secondary || accounts[0];
  }

  // Feature #8: Outlier Video Detector (median per campaign)
  function annotateOutliers(videos) {
    const byCamp = {};
    for (const v of videos) {
      const vw = Number(v.views || 0);
      if (vw <= 0) continue;
      byCamp[v.campaignId] = byCamp[v.campaignId] || [];
      byCamp[v.campaignId].push(vw);
    }
    const medians = {};
    Object.entries(byCamp).forEach(([cid, arr]) => {
      arr.sort((a, b) => a - b);
      const mid = Math.floor(arr.length / 2);
      medians[cid] = arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
    });
    return videos.map((v) => {
      const med = medians[v.campaignId] || 0;
      const ratio = med > 0 ? Number(v.views || 0) / med : 0;
      return {
        ...v,
        outlierRatio: ratio >= 3 && Number(v.views || 0) >= 1000 ? Math.round(ratio * 10) / 10 : 0,
      };
    });
  }

  // Feature #10: Google Apps Script Cloud Personal Sync
  const APPS_SCRIPT_TEMPLATE = `// Paste into Google Apps Script (bound to a blank Google Sheet)
// Deploy -> New deployment -> Web app -> Execute as: Me -> Access: Anyone
function doGet() {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  var val = sheet.getRange('A1').getValue() || '{}';
  return ContentService.createTextOutput(val).setMimeType(ContentService.MimeType.JSON);
}
function doPost(e) {
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
  sheet.getRange('A1').setValue(e.postData.contents || '{}');
  return ContentService.createTextOutput(JSON.stringify({ ok: true, savedAt: new Date().toISOString() }))
    .setMimeType(ContentService.MimeType.JSON);
}`;

  function getCloudUrl() {
    return String(localStorage.getItem(KEYS.cloudUrl) || "").trim();
  }
  function setCloudUrl(url) {
    localStorage.setItem(KEYS.cloudUrl, String(url || "").trim());
  }

  async function pushToCloud(dataObj) {
    const url = getCloudUrl();
    if (!url) throw new Error("पहले Google Apps Script Web App URL save करें");
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(dataObj),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  async function pullFromCloud() {
    const url = getCloudUrl();
    if (!url) throw new Error("पहले Google Apps Script Web App URL save करें");
    const res = await fetch(`${url}${url.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  // Detailed Score Breakdown & "Join karna chahiye ya nahi?" Verdict
  function getScoreBreakdown(c) {
    const reasons = [];
    const b = c.budget || {};
    const total = Number(b.total || 0);
    const rem = Number(b.remaining || 0);
    const spentPct = Number(b.spentPct || 0);
    const cpm = Number(c.cpm || 0);
    const creators = c.creatorCount;
    const cats = c.categories || [c.primaryCategory];
    const { score, tier } = computeOpportunityScore(c);

    if (c.status !== "live") {
      return {
        score: 0, tier: "skip",
        verdictTitle: "⏭ यह Campaign खत्म (Ended) हो चुका है",
        verdictSummary: "इस पर नया वीडियो मत बनाइए — इसे सिर्फ़ reference के लिए Archive में रखा गया है।",
        reasons: [{ label: "Status: Ended", pts: "0", good: false }],
      };
    }

    if (total > 0 && (rem < 100 || spentPct >= 96)) {
      return {
        score: 8, tier: "skip",
        verdictTitle: "🚫 SKIP करें — Budget लगभग खत्म है!",
        verdictSummary: `सिर्फ़ $${Math.round(rem)} बचा है (${spentPct.toFixed(1)}% spent)। इसमें clip बनाने पर समय बर्बाद होगा।`,
        reasons: [{ label: `Dead Budget ($${Math.round(rem)} left / ${spentPct.toFixed(1)}% spent)`, pts: "-Penalty", good: false }],
      };
    }

    if (c.dealType === "pool") {
      const pts = total >= 15000 ? 22 : total >= 8000 ? 18 : 13;
      reasons.push({ label: `Pool Prize Size: $${Math.round(total).toLocaleString()}`, pts: `+${pts}`, good: pts >= 18 });
    } else if (cpm > 0) {
      const pts = cpm >= 2 ? 26 : cpm >= 1.5 ? 22 : cpm >= 1 ? 17 : cpm >= 0.7 ? 12 : 7;
      reasons.push({ label: `CPM Rate: $${cpm}/1K views`, pts: `+${pts}`, good: cpm >= 1 });
    } else {
      reasons.push({ label: "Pay Rate listed in brief", pts: "+10", good: null });
    }

    const freshPct = Math.max(0, 100 - spentPct);
    const freshPts = Math.round((freshPct / 100) * 24);
    reasons.push({ label: `Budget Freshness: ${freshPct.toFixed(1)}% अभी बचा है`, pts: `+${freshPts}`, good: freshPct >= 50 });

    const sizePts = rem >= 20000 ? 18 : rem >= 10000 ? 15 : rem >= 5000 ? 12 : rem >= 2000 ? 9 : rem >= 500 ? 5 : 1;
    reasons.push({ label: `Remaining Pool: $${Math.round(rem).toLocaleString()}`, pts: `+${sizePts}`, good: rem >= 2000 });

    if (creators == null) {
      reasons.push({ label: "Competition (Clippers): Count public नहीं", pts: "+8", good: null });
    } else {
      const compPts = creators <= 30 ? 14 : creators <= 100 ? 10 : creators <= 250 ? 6 : 2;
      reasons.push({ label: `Competition: ${creators} active clippers`, pts: `+${compPts}`, good: creators <= 100 });
    }

    const inCore = cats.some((x) => CORE_NICHES.has(x));
    reasons.push({ label: inCore ? "आपकी Core Niche से match करता है" : "Core Niche से बाहर है (Extra category)", pts: inCore ? "+10" : "+0", good: inCore });

    if (!c.requiresApplication) {
      reasons.push({ label: "Direct Join (बिना Apply किए शुरू)", pts: "+5", good: true });
    } else {
      reasons.push({ label: "Apply / Pre-approval ज़रूरी है", pts: "+0", good: false });
    }

    if (c.mvr != null && c.mvr <= 10000) {
      reasons.push({ label: `आसान Min Views (MVR: ${c.mvr.toLocaleString()})`, pts: "+3", good: true });
    } else if (c.isVerified) {
      reasons.push({ label: "Verified Agency / Brand", pts: "+2", good: true });
    }

    const verdictMap = {
      gold: {
        verdictTitle: "🔥 ज़रूर JOIN करें — Best Opportunity (GOLD)",
        verdictSummary: "अच्छा payout rate, fresh budget, और मजबूत कमाई का मौका है। इस पर सबसे पहले clip बनाना फायदेमंद रहेगा।",
      },
      strong: {
        verdictTitle: "✅ JOIN कर सकते हैं — Strong Campaign",
        verdictSummary: "यह बढ़िया campaign है। Rules चेक करके अपना सही account चुनें और upload करें।",
      },
      ok: {
        verdictTitle: "🟡 सोच-समझकर JOIN करें — Average (OK)",
        verdictSummary: "CPM, competition या budget average है। अगर आपके पास समय हो तभी डालें, वरना GOLD campaigns पहले करें।",
      },
      skip: {
        verdictTitle: "⏭ SKIP करना बेहतर है — Low ROI",
        verdictSummary: "कम बचा budget, ज़्यादा competition या कम pay rate की वजह से बेहतर options ऊपर मौजूद हैं।",
      },
    };
    return { score, tier, ...verdictMap[tier], reasons };
  }

  window.ClipRadarPro = {
    computeOpportunityScore,
    getScoreBreakdown,
    scoreBadgeHtml,
    formatBurnEta,
    isDeadCampaign,
    isExhaustedOrEnded,
    parseMinutesFromWindow,
    startSubmitTimer,
    stopSubmitTimer,
    renderFloatingTimer,
    buildReadyCaption,
    getAccounts,
    saveAccounts,
    matchAccountForCampaign,
    annotateOutliers,
    APPS_SCRIPT_TEMPLATE,
    getCloudUrl,
    setCloudUrl,
    pushToCloud,
    pullFromCloud,
  };
})();
