// ClipRadar AI Rules Assistant — Multi-Provider LLM (Gemini / OpenAI / Groq / OpenRouter / Custom)
// Generates simple, accurate Hindi + Emoji guides (Editing, Uploading, SEO, Risks, Verdict)
// API Key is stored ONLY in browser localStorage and can be changed anytime.
(function () {
  "use strict";

  const AI_CFG_KEY = "clipradar_ai_config_v1";
  const AI_CACHE_KEY = "clipradar_ai_cache_v1";
  const MAX_CACHE_ENTRIES = 200;

  const PROVIDERS = {
    gemini: {
      label: "Google Gemini (Free tier best)",
      defaultModel: "gemini-2.5-flash",
      models: ["gemini-2.5-flash", "gemini-2.5-pro"],
      keyPlaceholder: "AIzaSy...",
      keyHelpUrl: "https://aistudio.google.com/apikey",
      keyHelpLabel: "Google AI Studio से Free Key लें ↗",
    },
    groq: {
      label: "Groq (Ultra-Fast Free tier)",
      defaultModel: "llama-3.3-70b-versatile",
      models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
      keyPlaceholder: "gsk_...",
      keyHelpUrl: "https://console.groq.com/keys",
      keyHelpLabel: "Groq Console से Free Key लें ↗",
    },
    openrouter: {
      label: "OpenRouter (Many Free + Paid Models)",
      defaultModel: "google/gemini-2.0-flash-exp:free",
      models: [
        "google/gemini-2.0-flash-exp:free",
        "meta-llama/llama-3.3-70b-instruct:free",
        "openai/gpt-4o-mini",
      ],
      keyPlaceholder: "sk-or-v1-...",
      keyHelpUrl: "https://openrouter.ai/keys",
      keyHelpLabel: "OpenRouter से Key लें ↗",
    },
    openai: {
      label: "OpenAI (GPT)",
      defaultModel: "gpt-4o-mini",
      models: ["gpt-4o-mini", "gpt-4.1-mini"],
      keyPlaceholder: "sk-proj-...",
      keyHelpUrl: "https://platform.openai.com/api-keys",
      keyHelpLabel: "OpenAI Platform से Key लें ↗",
    },
    custom: {
      label: "Custom OpenAI-Compatible URL",
      defaultModel: "gpt-4o-mini",
      models: [],
      keyPlaceholder: "Your API key...",
      keyHelpUrl: "",
      keyHelpLabel: "",
    },
  };

  const DEFAULT_CFG = {
    provider: "gemini",
    apiKey: "",
    model: "gemini-2.5-flash",
    baseUrl: "",
    autoAnalyzeOnOpen: true,
    onlyGoodCpm: true,
  };

  function loadJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  function saveJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
    } catch {}
  }

  function getConfig() {
    const saved = loadJson(AI_CFG_KEY, {}) || {};
    const cfg = { ...DEFAULT_CFG, ...saved };
    if (!PROVIDERS[cfg.provider]) cfg.provider = "gemini";
    if (!cfg.model) cfg.model = PROVIDERS[cfg.provider].defaultModel;
    return cfg;
  }

  function saveConfig(partial) {
    const next = { ...getConfig(), ...(partial || {}) };
    if (!PROVIDERS[next.provider]) next.provider = "gemini";
    if (!next.model) next.model = PROVIDERS[next.provider].defaultModel;
    saveJson(AI_CFG_KEY, next);
    return next;
  }

  function hasApiKey() {
    return Boolean((getConfig().apiKey || "").trim());
  }

  function getCache() {
    const c = loadJson(AI_CACHE_KEY, {});
    return c && typeof c === "object" ? c : {};
  }

  function campaignHash(c) {
    const keyParts = [
      c.id || "",
      c.title || "",
      c.cpm || "",
      c.dealType || "",
      (c.requirements || []).join("|").slice(0, 400),
      (c.hashtags || []).join(","),
      c.submitWindow || "",
      c.duration || "",
      c.logoRule || "",
    ].join("||");
    let h = 5381;
    for (let i = 0; i < keyParts.length; i++) {
      h = ((h << 5) + h + keyParts.charCodeAt(i)) | 0;
    }
    return String(h >>> 0);
  }

  let sharedGuides = {};
  let sharedUpdatedAt = null;

  async function loadSharedGuides() {
    try {
      const res = await fetch(`data/ai_guides.json?_=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return 0;
      const doc = await res.json();
      if (doc && typeof doc.guides === "object") {
        sharedGuides = doc.guides;
        sharedUpdatedAt = doc.updatedAt || null;
        return Object.keys(sharedGuides).length;
      }
    } catch {}
    return 0;
  }

  function getSharedCount() {
    return Object.keys(sharedGuides).length;
  }

  function getCachedGuide(campaign) {
    if (!campaign || !campaign.id) return null;
    const h = campaignHash(campaign);
    const cache = getCache();
    const localEntry = cache[campaign.id];
    if (localEntry && localEntry.guide && (!localEntry.hash || localEntry.hash === h)) {
      return { ...localEntry, source: "browser" };
    }
    const sharedEntry = sharedGuides[campaign.id];
    if (sharedEntry && sharedEntry.guide && (!sharedEntry.hash || sharedEntry.hash === h)) {
      return { ...sharedEntry, source: "auto-sync" };
    }
    // Fallback to shared guide even if campaign metadata shifted slightly
    if (sharedEntry && sharedEntry.guide) {
      return { ...sharedEntry, source: "auto-sync" };
    }
    return null;
  }

  function setCachedGuide(campaign, guide, meta) {
    if (!campaign || !campaign.id) return;
    const cache = getCache();
    cache[campaign.id] = {
      hash: campaignHash(campaign),
      guide,
      provider: meta.provider,
      model: meta.model,
      createdAt: new Date().toISOString(),
    };
    const keys = Object.keys(cache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      keys
        .sort((a, b) => String(cache[a].createdAt || "").localeCompare(String(cache[b].createdAt || "")))
        .slice(0, keys.length - MAX_CACHE_ENTRIES)
        .forEach((k) => delete cache[k]);
    }
    saveJson(AI_CACHE_KEY, cache);
  }

  function clearCache() {
    try {
      localStorage.removeItem(AI_CACHE_KEY);
    } catch {}
  }

  function getCacheCount() {
    return Object.keys(getCache()).length;
  }

  function isWorthAnalyzingForBeginner(c) {
    if (!c || c.status !== "live") return false;
    const b = c.budget || {};
    const total = Number(b.total || 0);
    const rem = Number(b.remaining || 0);
    const spentPct = Number(b.spentPct || 0);
    if (total > 0 && (rem < 150 || spentPct >= 92)) return false;
    if (c.dealType === "pool") return false;
    if (Number(c.cpm || 0) > 0 && Number(c.cpm || 0) < 0.5) return false;
    return true;
  }

  function extractJsonObject(rawText) {
    const txt = String(rawText || "").trim();
    if (!txt) throw new Error("AI से खाली जवाब आया।");
    const fenced = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : txt;
    try {
      return JSON.parse(candidate);
    } catch {}
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("AI का जवाब JSON format में नहीं था — दोबारा try करें।");
  }

  function buildPromptForCampaign(c) {
    const b = c.budget || {};
    const compact = {
      title: c.title,
      creator: c.creator || c.sourceName,
      agency: c.agency || c.sourceName,
      status: c.status,
      dealType: c.dealType,
      payLabel: c.payLabel,
      cpm_usd_per_1k: c.cpm,
      min_payout: c.minPayout,
      max_payout: c.maxPayout,
      min_views_mvr: c.mvr,
      budget_total: b.total,
      budget_remaining: b.remaining,
      budget_spent_pct: b.spentPct,
      active_clippers: c.creatorCount,
      requires_application: c.requiresApplication,
      platforms: c.platforms || [],
      logo_rule: c.logoRule,
      aspect_ratio: c.aspectRatio || "9:16",
      duration: c.duration,
      captions_required: c.captionsRequired,
      submit_window: c.submitWindow,
      audience_requirement: c.audienceReq,
      required_hashtags: c.hashtags || [],
      requirements: (c.requirements || []).slice(0, 20),
      final_rules: (c.finalRules || []).slice(0, 8),
      red_flags: (c.redFlags || []).slice(0, 12),
      hook_ideas: (c.hooks || []).slice(0, 6),
    };

    return [
      "You are an expert short-form video clipping coach helping a NEW Indian clipper target US/English audiences.",
      "Read this campaign data carefully and return ONLY valid JSON (no markdown, no extra text outside JSON).",
      "Write all explanations in SIMPLE, CLEAR HINDI (Devanagari mixed with common English terms like CPM, Hook, Title, Captions, Hashtag, MVR).",
      "Use helpful emojis inside list items so a beginner can scan everything in 10 seconds.",
      "Never invent rules that are missing — if a detail is not specified in the data, say 'Brief में साफ़ नहीं है' clearly.",
      "Required JSON schema:",
      JSON.stringify({
        verdict: "JOIN | CAREFUL | SKIP",
        verdict_badge: "🔥 JOIN करें (Beginner CPM के लिए बढ़िया) OR 🟡 ध्यान से करें OR ⏭ SKIP करें",
        verdict_reason: "1 short Hindi line explaining why (CPM, budget left, MVR, competition, pool vs CPM).",
        summary_hi: "2-3 simple Hindi lines summarizing what this campaign is and how payout works.",
        editing_rules: ["✂️ concise editing rule in simple Hindi", "..."],
        uploading_rules: ["📤 concise uploading/platform/submit/audience/MVR rule in simple Hindi", "..."],
        seo_rules: {
          title_tip: "🔎 title rule in simple Hindi",
          sample_title: "Example viral US English title (safe & compliant, max 70 chars)",
          description_tip: "Description / caption tip in simple Hindi",
          hashtags_line: "Exact hashtags string to copy",
          hook_idea: "🎣 Strong first 2-3 sec hook idea in simple Hindi",
        },
        avoid_risks: ["⚠️ reject/ban risk in simple Hindi (include child safety/copyright/botting if relevant)", "..."],
        checklist_hi: ["✅ Final check before upload", "..."],
      }),
      "",
      "CAMPAIGN DATA:",
      JSON.stringify(compact),
    ].join("\n");
  }

  async function callLlmRaw(promptText, maxTokens = 1100, overrideCfg = null) {
    const cfg = overrideCfg ? { ...getConfig(), ...overrideCfg } : getConfig();
    const apiKey = (cfg.apiKey || "").trim();
    if (!apiKey) {
      throw new Error("NO_API_KEY");
    }
    const provider = cfg.provider || "gemini";
    const model = (cfg.model || PROVIDERS[provider]?.defaultModel || "gemini-2.5-flash").trim();

    if (provider === "gemini") {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: promptText }] }],
          generationConfig: {
            temperature: 0.25,
            maxOutputTokens: maxTokens,
            responseMimeType: "application/json",
          },
        }),
      });
      if (!res.ok) {
        let msg = `Gemini HTTP ${res.status}`;
        try {
          const errData = await res.json();
          if (errData?.error?.message) msg = `Gemini (${res.status}): ${errData.error.message}`;
        } catch {}
        throw new Error(msg);
      }
      const data = await res.json();
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
      if (!text) throw new Error("Gemini से खाली जवाब आया (safety filter या model issue)।");
      return { text, provider, model };
    }

    // OpenAI-compatible (OpenAI, Groq, OpenRouter, Custom)
    let baseUrl = (cfg.baseUrl || "").trim().replace(/\/+$/, "");
    if (!baseUrl) {
      if (provider === "groq") baseUrl = "https://api.groq.com/openai/v1";
      else if (provider === "openrouter") baseUrl = "https://openrouter.ai/api/v1";
      else if (provider === "openai") baseUrl = "https://api.openai.com/v1";
      else throw new Error("Custom Provider के लिए Base URL डालना ज़रूरी है।");
    }
    const headers = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
    if (provider === "openrouter") {
      headers["HTTP-Referer"] = window.location.origin || "https://vikram-bosak.github.io/clipradar-dashboard/";
      headers["X-Title"] = "ClipRadar Dashboard";
    }
    const body = {
      model,
      temperature: 0.25,
      max_tokens: maxTokens,
      messages: [
        { role: "system", content: "Return strictly valid JSON only." },
        { role: "user", content: promptText },
      ],
    };
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      let msg = `${provider} HTTP ${res.status}`;
      try {
        const errData = await res.json();
        if (errData?.error?.message) msg = `${provider} (${res.status}): ${errData.error.message}`;
      } catch {}
      throw new Error(msg);
    }
    const data = await res.json();
    const text = data?.choices?.[0]?.message?.content || "";
    if (!text) throw new Error(`${provider} से खाली जवाब आया।`);
    return { text, provider, model };
  }

  async function testApiKey(overrideCfg = null) {
    const prompt = 'Reply with ONLY this JSON: {"ok": true, "msg": "ClipRadar AI ready!"}';
    const out = await callLlmRaw(prompt, 120, overrideCfg);
    const parsed = extractJsonObject(out.text);
    return { ok: true, provider: out.provider, model: out.model, msg: parsed.msg || "OK" };
  }

  async function analyzeCampaign(campaign, forceRefresh = false) {
    if (!campaign) throw new Error("Campaign data नहीं मिला।");
    if (!forceRefresh) {
      const cached = getCachedGuide(campaign);
      if (cached) return { ...cached, fromCache: true };
    }
    const prompt = buildPromptForCampaign(campaign);
    const res = await callLlmRaw(prompt, 1400);
    const parsed = extractJsonObject(res.text);
    const normalized = {
      verdict: String(parsed.verdict || "CAREFUL").toUpperCase(),
      verdict_badge: String(parsed.verdict_badge || "🟡 ध्यान से करें"),
      verdict_reason: String(parsed.verdict_reason || ""),
      summary_hi: String(parsed.summary_hi || ""),
      editing_rules: Array.isArray(parsed.editing_rules) ? parsed.editing_rules.map(String) : [],
      uploading_rules: Array.isArray(parsed.uploading_rules) ? parsed.uploading_rules.map(String) : [],
      seo_rules: {
        title_tip: String(parsed.seo_rules?.title_tip || ""),
        sample_title: String(parsed.seo_rules?.sample_title || ""),
        description_tip: String(parsed.seo_rules?.description_tip || ""),
        hashtags_line: String(parsed.seo_rules?.hashtags_line || (campaign.hashtags || []).join(" ")),
        hook_idea: String(parsed.seo_rules?.hook_idea || ""),
      },
      avoid_risks: Array.isArray(parsed.avoid_risks) ? parsed.avoid_risks.map(String) : [],
      checklist_hi: Array.isArray(parsed.checklist_hi) ? parsed.checklist_hi.map(String) : [],
    };
    setCachedGuide(campaign, normalized, res);
    return {
      guide: normalized,
      provider: res.provider,
      model: res.model,
      createdAt: new Date().toISOString(),
      fromCache: false,
    };
  }

  function formatGuideAsText(c, g) {
    const lines = [
      `🤖 ClipRadar AI Guide — ${c.title || ""}`,
      `Verdict: ${g.verdict_badge}`,
      g.verdict_reason ? `Reason: ${g.verdict_reason}` : "",
      "",
      `🎯 Summary:\n${g.summary_hi}`,
      "",
      `✂️ Editing Rules:\n${g.editing_rules.map((x) => `- ${x}`).join("\n")}`,
      "",
      `📤 Uploading Rules:\n${g.uploading_rules.map((x) => `- ${x}`).join("\n")}`,
      "",
      `🔎 SEO Rules:`,
      g.seo_rules.title_tip ? `- Title Tip: ${g.seo_rules.title_tip}` : "",
      g.seo_rules.sample_title ? `- Sample Title: ${g.seo_rules.sample_title}` : "",
      g.seo_rules.description_tip ? `- Description Tip: ${g.seo_rules.description_tip}` : "",
      g.seo_rules.hashtags_line ? `- Hashtags: ${g.seo_rules.hashtags_line}` : "",
      g.seo_rules.hook_idea ? `- Hook: ${g.seo_rules.hook_idea}` : "",
      "",
      `⚠️ Avoid / Risks:\n${g.avoid_risks.map((x) => `- ${x}`).join("\n")}`,
      "",
      `✅ Final Checklist:\n${g.checklist_hi.map((x) => `- ${x}`).join("\n")}`,
    ];
    return lines.filter((l) => l !== null && l !== undefined).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  }

  function escHtml(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderGuideHtml(entry) {
    const g = entry.guide;
    const vCls = g.verdict === "JOIN" ? "ai-v-join" : g.verdict === "SKIP" ? "ai-v-skip" : "ai-v-careful";
    const seo = g.seo_rules || {};
    const listHtml = (arr) =>
      arr && arr.length
        ? `<ul class="ai-list">${arr.map((item) => `<li>${escHtml(item)}</li>`).join("")}</ul>`
        : `<p class="muted" style="font-size:12.5px">Brief में साफ़ नहीं दिया है।</p>`;

    return `
      <div class="ai-verdict-row ${vCls}">
        <div>
          <strong>${escHtml(g.verdict_badge)}</strong>
          ${g.verdict_reason ? `<div class="ai-verdict-reason">${escHtml(g.verdict_reason)}</div>` : ""}
        </div>
        <span class="ai-meta-chip">${entry.source === "auto-sync" ? "⚡ Auto-Synced" : (entry.fromCache ? "⚡ Cached" : "✨ Fresh")} · ${escHtml(entry.model || entry.provider || "AI")}</span>
      </div>
      ${g.summary_hi ? `<div class="ai-summary-box"><strong>🎯 एक नज़र में समझें:</strong><p>${escHtml(g.summary_hi)}</p></div>` : ""}
      <div class="ai-cards-grid">
        <div class="ai-subcard">
          <h4>✂️ Editing Rules (वीडियो बनाते समय)</h4>
          ${listHtml(g.editing_rules)}
        </div>
        <div class="ai-subcard">
          <h4>📤 Uploading Rules (अपलोड करते समय)</h4>
          ${listHtml(g.uploading_rules)}
        </div>
        <div class="ai-subcard ai-seo-card">
          <h4>🔎 SEO Rules (Title, Description &amp; Hook)</h4>
          <ul class="ai-list">
            ${seo.title_tip ? `<li><strong>Title Rule:</strong> ${escHtml(seo.title_tip)}</li>` : ""}
            ${seo.description_tip ? `<li><strong>Description:</strong> ${escHtml(seo.description_tip)}</li>` : ""}
            ${seo.hook_idea ? `<li><strong>Hook (0–3s):</strong> ${escHtml(seo.hook_idea)}</li>` : ""}
          </ul>
          ${seo.sample_title ? `
            <div class="ai-copy-box">
              <div><small>Sample Title:</small> <strong>${escHtml(seo.sample_title)}</strong></div>
              <button type="button" class="copy-chip" data-copy="${escHtml(seo.sample_title)}">Copy</button>
            </div>` : ""}
          ${seo.hashtags_line ? `
            <div class="ai-copy-box">
              <div class="mono" style="font-size:12px;word-break:break-word;">${escHtml(seo.hashtags_line)}</div>
              <button type="button" class="copy-chip" data-copy="${escHtml(seo.hashtags_line)}">Copy</button>
            </div>` : ""}
        </div>
        <div class="ai-subcard ai-risk-card">
          <h4>⚠️ ध्यान रखें (Reject / Ban Risks)</h4>
          ${listHtml(g.avoid_risks)}
        </div>
      </div>
      ${g.checklist_hi && g.checklist_hi.length ? `
        <div class="ai-subcard" style="margin-top:12px;">
          <h4>✅ Upload से पहले Final Checklist</h4>
          ${listHtml(g.checklist_hi)}
        </div>` : ""}
    `;
  }

  window.ClipRadarAI = {
    PROVIDERS,
    getConfig,
    saveConfig,
    hasApiKey,
    loadSharedGuides,
    getSharedCount,
    getCachedGuide,
    clearCache,
    getCacheCount,
    isWorthAnalyzingForBeginner,
    testApiKey,
    analyzeCampaign,
    formatGuideAsText,
    renderGuideHtml,
  };
})();
