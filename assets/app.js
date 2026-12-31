(() => {
  "use strict";

  const CATEGORY_META = {
    all: { label: "All Campaigns", icon: "🌐", cls: "cat-other" },
    podcast: { label: "Podcast", icon: "🎙️", cls: "cat-podcast" },
    logo: { label: "Logo / Brand", icon: "🏷️", cls: "cat-logo" },
    gaming: { label: "Gaming / GTA", icon: "🎮", cls: "cat-gaming" },
    youtuber: { label: "YouTubers & Streamers", icon: "📺", cls: "cat-youtuber" },
    other: { label: "Other", icon: "📦", cls: "cat-other" },
  };

  const STORE_KEYS = {
    tracker: "clipradar_tracker_v1",
    manual: "clipradar_manual_campaigns_v1",
    clips: "clipradar_clips_v1",
    seenAlerts: "clipradar_seen_alerts_v1",
    seenCampaigns: "clipradar_seen_campaigns_v1",
    checks: "clipradar_checks_v1",
  };

  const state = {
    payload: null,
    alerts: [],
    activeCategory: "all",
    activeView: "campaigns",
    tracker: loadStore(STORE_KEYS.tracker, {}),
    manualCampaigns: loadStore(STORE_KEYS.manual, []),
    clips: loadStore(STORE_KEYS.clips, []),
    seenAlerts: new Set(loadStore(STORE_KEYS.seenAlerts, [])),
    seenCampaigns: new Set(loadStore(STORE_KEYS.seenCampaigns, [])),
    checks: loadStore(STORE_KEYS.checks, {}),
    openCampaignId: null,
  };

  const $ = (id) => document.getElementById(id);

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
    if (!Number.isFinite(diff) || diff < 0) return "just now";
    const min = Math.floor(diff / 60000);
    if (min < 1) return "just now";
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const days = Math.floor(hr / 24);
    return `${days}d ago`;
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add("hidden"), 2400);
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

  function logoBadgeHtml(rule) {
    if (rule === "banned") return `<span class="badge badge-logo-banned">🚫 No Logo</span>`;
    if (rule === "required") return `<span class="badge badge-logo-ok">🏷️ Logo Required</span>`;
    if (rule === "allowed") return `<span class="badge badge-logo-ok">✓ Logo Allowed</span>`;
    return "";
  }

  async function loadData(showFeedback = false) {
    try {
      const bust = `?t=${Date.now()}`;
      const [cRes, aRes] = await Promise.all([
        fetch(`data/campaigns.json${bust}`, { cache: "no-store" }),
        fetch(`data/alerts.json${bust}`, { cache: "no-store" }),
      ]);
      if (!cRes.ok) throw new Error(`campaigns.json HTTP ${cRes.status}`);
      state.payload = await cRes.json();
      state.alerts = aRes.ok ? (await aRes.json()).alerts || [] : [];

      detectNewCampaignNotifications();
      renderAll();
      if (showFeedback) showToast("✓ Latest campaign data reloaded");
    } catch (err) {
      console.error(err);
      $("resultsCount").textContent = "Could not load data/campaigns.json. Open via GitHub Pages or a local HTTP server.";
      showToast("Data load failed");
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
      new Notification(`NEW Clipping Campaign: ${first.title}`, {
        body: `${CATEGORY_META[first.primaryCategory]?.label || first.primaryCategory} · ${fmtMoney(first.budget?.total)} budget`,
      });
    }
  }

  function getUnreadAlerts() {
    return state.alerts.filter((a) => !state.seenAlerts.has(a.id));
  }

  function renderAll() {
    renderKPIs();
    renderCategories();
    renderCampaigns();
    renderWatchlist();
    renderEarnings();
    renderSettings();
    renderAlertBanner();
    renderAlertsDrawer();
  }

  function renderKPIs() {
    const all = getAllCampaigns();
    const live = all.filter((c) => c.status === "live");
    const totalBudget = live.reduce((s, c) => s + Number(c.budget?.total || 0), 0);
    const totalRemaining = live.reduce((s, c) => s + Number(c.budget?.remaining || 0), 0);
    const fresh = live.filter((c) => Number(c.budget?.spentPct || 0) < 50).length;
    const urgent = live.filter((c) => Number(c.budget?.spentPct || 0) >= 70).length;

    $("kpiLive").textContent = live.length;
    $("kpiSyncTime").textContent = state.payload?.updatedAt ? `Synced ${timeAgo(state.payload.updatedAt)}` : "Not synced";
    $("kpiRemaining").textContent = fmtMoney(totalRemaining);
    $("kpiTotalBudget").textContent = `of ${fmtMoney(totalBudget)} live pool`;
    $("kpiFresh").textContent = fresh;
    $("kpiUrgent").textContent = urgent;

    const totalEarn = state.clips.reduce((s, c) => s + Number(c.payout || 0), 0);
    const totalViews = state.clips.reduce((s, c) => s + Number(c.views || 0), 0);
    $("kpiEarnings").textContent = fmtMoney(totalEarn);
    $("kpiViews").textContent = `${fmtNum(totalViews)} views logged`;

    const trackedCount = Object.values(state.tracker).filter((t) => t?.status && t.status !== "none").length;
    $("trackerCount").textContent = trackedCount;
    $("unreadAlertsCount").textContent = getUnreadAlerts().length;
  }

  function renderCategories() {
    const statusMode = $("filterStatus").value;
    const pool = getAllCampaigns().filter((c) => statusMode === "all" || c.status === statusMode);
    const counts = { all: pool.length, podcast: 0, logo: 0, gaming: 0, youtuber: 0, other: 0 };

    for (const c of pool) {
      const cats = Array.isArray(c.categories) && c.categories.length ? c.categories : [c.primaryCategory || "other"];
      const unique = new Set(cats);
      unique.forEach((cat) => {
        counts[cat] = (counts[cat] || 0) + 1;
      });
    }

    $("categoryBar").innerHTML = Object.keys(CATEGORY_META)
      .map((key) => {
        const meta = CATEGORY_META[key];
        const active = state.activeCategory === key ? "active" : "";
        return `<button class="cat-chip ${active}" data-cat="${key}">${meta.icon} ${esc(meta.label)} <span class="count">${counts[key] || 0}</span></button>`;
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
    const statusMode = $("filterStatus").value;
    const dealType = $("filterDealType").value;
    const platform = $("filterPlatform").value;
    const logoRule = $("filterLogo").value;
    const budgetFilter = $("filterBudget").value;
    const sortBy = $("sortBy").value;

    let list = getAllCampaigns().filter((c) => {
      if (statusMode !== "all" && c.status !== statusMode) return false;

      if (state.activeCategory !== "all") {
        const cats = c.categories || [c.primaryCategory];
        if (!cats.includes(state.activeCategory)) return false;
      }

      if (dealType !== "all" && c.dealType !== dealType) return false;
      if (platform !== "all" && !(c.platforms || []).includes(platform)) return false;

      if (logoRule === "allowed_or_req" && !["allowed", "required"].includes(c.logoRule)) return false;
      if (logoRule === "banned" && c.logoRule !== "banned") return false;
      if (logoRule === "unspecified" && c.logoRule !== "unspecified") return false;

      const spentPct = Number(c.budget?.spentPct || 0);
      const rem = Number(c.budget?.remaining || 0);
      if (budgetFilter === "fresh" && !(c.status === "live" && spentPct < 50)) return false;
      if (budgetFilter === "mid" && !(c.status === "live" && spentPct >= 50 && spentPct < 70)) return false;
      if (budgetFilter === "low" && !(c.status === "live" && spentPct >= 70)) return false;
      if (budgetFilter === "min2k" && !(c.status === "live" && rem >= 2000)) return false;

      if (q) {
        const hay = [
          c.title, c.creator, c.slug, c.payLabel, c.summary,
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
      if (sortBy === "remaining_desc") return Number(b.budget?.remaining || 0) - Number(a.budget?.remaining || 0);
      if (sortBy === "freshness") return Number(a.budget?.spentPct || 0) - Number(b.budget?.spentPct || 0);
      if (sortBy === "cpm_desc") return Number(b.cpm || 0) - Number(a.cpm || 0);
      if (sortBy === "budget_desc") return Number(b.budget?.total || 0) - Number(a.budget?.total || 0);
      if (sortBy === "mvr_asc") return Number(a.mvr || 9e9) - Number(b.mvr || 9e9);
      if (sortBy === "newest") return new Date(b.firstSeenAt || 0) - new Date(a.firstSeenAt || 0);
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
      <article class="card ${c.isNew ? "is-new" : ""} ${isEnded ? "is-ended" : ""}" data-id="${esc(c.id)}">
        <div class="card-thumb-wrap">
          ${thumbHtml}
          <div class="card-thumb-overlay"></div>
          <div class="thumb-badges-top">
            <div class="badges-row">
              ${isEnded ? `<span class="badge badge-ended">ENDED</span>` : `<span class="badge badge-live-dot">● LIVE</span>`}
              ${c.isNew ? `<span class="badge badge-new">NEW</span>` : ""}
              ${c.isManual ? `<span class="badge badge-manual">MANUAL</span>` : ""}
            </div>
            <span class="badge ${c.dealType === "pool" ? "badge-pool" : "badge-cpm"}">${esc(payShort)}</span>
          </div>
          <div class="thumb-badges-bottom">
            <div class="badges-row">
              <span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label)}</span>
              ${extraCats}
            </div>
          </div>
        </div>

        <div class="card-body">
          <div>
            <h3 class="card-title">${esc(c.title)}</h3>
            <div class="card-creator">by ${esc(c.creator || c.sourceName)} ${c.submitWindow ? `· Submit in <strong>${esc(c.submitWindow)}</strong>` : ""}</div>
          </div>

          <div class="budget-box">
            <div class="budget-row">
              <span>${isEnded ? "Campaign Ended" : `<strong>${fmtMoney(b.remaining)}</strong> left`}</span>
              <span class="mono">${isEnded ? fmtMoney(b.total) : `${pct.toFixed(1)}% spent · ${fmtMoney(b.total)}`}</span>
            </div>
            <div class="budget-bar">
              <div class="budget-fill ${budgetClass(c)}" style="width: ${isEnded ? 100 : Math.min(100, pct)}%"></div>
            </div>
          </div>

          <div class="specs-mini">
            <div class="spec-item"><span>Pay</span><strong>${esc(payShort)}</strong></div>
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
              <option value="none" ${statusVal === "none" ? "selected" : ""}>+ Save Status</option>
              <option value="watching" ${statusVal === "watching" ? "selected" : ""}>👀 Watching</option>
              <option value="joined" ${statusVal === "joined" ? "selected" : ""}>✅ Joined</option>
              <option value="submitted" ${statusVal === "submitted" ? "selected" : ""}>🚀 Submitted</option>
              <option value="skip" ${statusVal === "skip" ? "selected" : ""}>⏭ Skip</option>
            </select>
            <div class="btn-row-tight">
              ${c.isManual ? `<button class="btn btn-sm btn-ghost" data-del-manual="${esc(c.id)}" title="Delete">🗑</button>` : ""}
              <button class="btn btn-sm btn-primary" data-open-id="${esc(c.id)}">Rules &amp; Details →</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function bindCardEvents(container) {
    container.querySelectorAll("[data-open-id]").forEach((btn) => {
      btn.addEventListener("click", () => openDetailDrawer(btn.dataset.openId));
    });
    container.querySelectorAll("[data-track-id]").forEach((sel) => {
      sel.addEventListener("change", () => {
        const id = sel.dataset.trackId;
        state.tracker[id] = { ...(state.tracker[id] || {}), status: sel.value, updatedAt: new Date().toISOString() };
        saveStore(STORE_KEYS.tracker, state.tracker);
        renderKPIs();
        renderWatchlist();
        showToast(sel.value === "none" ? "Removed from tracker" : `Marked as ${sel.value.toUpperCase()}`);
      });
    });
    container.querySelectorAll("[data-del-manual]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.delManual;
        state.manualCampaigns = state.manualCampaigns.filter((c) => c.id !== id);
        saveStore(STORE_KEYS.manual, state.manualCampaigns);
        renderAll();
        showToast("Custom campaign removed");
      });
    });
  }

  function renderCampaigns() {
    const list = getFilteredCampaigns();
    $("resultsCount").textContent = `Showing ${list.length} campaign${list.length === 1 ? "" : "s"}`;
    const grid = $("campaignGrid");
    if (!list.length) {
      grid.innerHTML = "";
      $("emptyState").classList.remove("hidden");
      return;
    }
    $("emptyState").classList.add("hidden");
    grid.innerHTML = list.map(buildCardHtml).join("");
    bindCardEvents(grid);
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

  function openDetailDrawer(id) {
    const c = getAllCampaigns().find((item) => item.id === id);
    if (!c) return;
    state.openCampaignId = id;
    const meta = CATEGORY_META[c.primaryCategory] || CATEGORY_META.other;
    const b = c.budget || {};
    const t = state.tracker[id] || {};
    const savedChecks = state.checks[id] || {};

    $("drawerBadges").innerHTML = `
      <span class="badge ${c.status === "live" ? "badge-live-dot" : "badge-ended"}">${c.status.toUpperCase()}</span>
      <span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label)}</span>
      <span class="badge ${c.dealType === "pool" ? "badge-pool" : "badge-cpm"}">${c.dealType === "pool" ? "Pool Split" : "Per-View CPM"}</span>
      ${logoBadgeHtml(c.logoRule)}
    `;
    $("drawerTitle").textContent = c.title;
    $("drawerCreator").textContent = `${c.creator || c.sourceName} · ${c.payLabel}`;

    const reqHtml = (c.requirements || []).length
      ? `<ul class="checklist">${c.requirements.map((r, i) => `
          <li>
            <input type="checkbox" data-check-key="${i}" ${savedChecks[i] ? "checked" : ""} />
            <span>${esc(r)}</span>
          </li>`).join("")}</ul>`
      : `<p class="muted">Open the official campaign page for full requirements.</p>`;

    const redHtml = (c.redFlags || []).length
      ? `<div class="detail-section danger">
          <h3>🚨 Red Flags / Rejection Rules</h3>
          <ul class="clean-list">${c.redFlags.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>
        </div>`
      : "";

    const hooksHtml = (c.hooks || []).length
      ? `<div class="detail-section">
          <h3>🎬 Content Hooks (What to Look For)</h3>
          <ul class="clean-list">${c.hooks.map((h) => `<li>${esc(h)}</li>`).join("")}</ul>
        </div>`
      : "";

    const tagsHtml = (c.hashtags || []).length
      ? `<div class="detail-section">
          <h3>#️⃣ Mandatory Hashtags (Click to Copy)</h3>
          <div class="resource-list">
            ${c.hashtags.map((h) => `<button class="copy-chip mono" data-copy="${esc(h)}">${esc(h)}</button>`).join("")}
            <button class="copy-chip" data-copy="${esc(c.hashtags.join(" "))}">Copy All</button>
          </div>
        </div>`
      : "";

    const resources = [
      c.url ? { label: "Official Campaign Page ↗", url: c.url } : null,
      c.whopUrl ? { label: "Join / Submit on Whop ↗", url: c.whopUrl } : null,
      c.discordUrl ? { label: "Discord Support ↗", url: c.discordUrl } : null,
      ...(c.resources || []),
    ].filter(Boolean);

    $("drawerBody").innerHTML = `
      <div class="detail-section">
        <h3>💰 Budget Status</h3>
        <div class="budget-row">
          <span><strong>${fmtMoney(b.remaining)}</strong> remaining</span>
          <span class="mono">${fmtMoney(b.spent)} spent / ${fmtMoney(b.total)} (${Number(b.spentPct || 0).toFixed(1)}%)</span>
        </div>
        <div class="budget-bar">
          <div class="budget-fill ${budgetClass(c)}" style="width:${c.status === "ended" ? 100 : Math.min(100, Number(b.spentPct || 0))}%"></div>
        </div>
        <div class="results-meta">
          <span>${b.updatedAt ? `API updated ${timeAgo(b.updatedAt)}` : "Synced from directory"}</span>
          ${c.source === "reachclipping" && c.status === "live" ? `<button class="btn btn-sm btn-ghost" id="btnLiveBudgetCheck">↻ Try Live Check</button>` : ""}
        </div>
      </div>

      <div class="detail-section">
        <h3>📐 Key Specs</h3>
        <div class="spec-grid">
          <div class="spec-item"><span>Format</span><strong>${esc(c.aspectRatio || "9:16")}</strong></div>
          <div class="spec-item"><span>Duration</span><strong>${esc(c.duration || "See rules")}</strong></div>
          <div class="spec-item"><span>Captions</span><strong>${c.captionsRequired ? "Required" : "Check brief"}</strong></div>
          <div class="spec-item"><span>Min Views</span><strong>${c.mvr ? fmtNum(c.mvr) : "—"}</strong></div>
          <div class="spec-item"><span>Submit In</span><strong>${esc(c.submitWindow || "Check brief")}</strong></div>
          <div class="spec-item"><span>Audience</span><strong>${esc(c.audienceReq || "Tier-1 / English")}</strong></div>
        </div>
      </div>

      ${redHtml}
      ${tagsHtml}

      <div class="detail-section">
        <h3>✅ Pre-Upload Checklist (Progress Saved)</h3>
        ${reqHtml}
      </div>

      ${hooksHtml}

      <div class="detail-section">
        <h3>🔗 Resources &amp; Action Links</h3>
        <div class="resource-list">
          ${resources.map((r) => `<a class="btn btn-sm btn-ghost" href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.label)}</a>`).join("")}
        </div>
      </div>

      <div class="detail-section">
        <h3>📝 My Personal Notes</h3>
        <textarea id="drawerNoteInput" rows="3" style="width:100%" placeholder="Write your editing ideas, hook timestamps, or account plan…">${esc(t.note || "")}</textarea>
        <div class="btn-row" style="margin-top:8px">
          <button class="btn btn-sm btn-primary" id="btnSaveNote">Save Note</button>
        </div>
      </div>
    `;

    $("drawerBody").querySelectorAll("[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        navigator.clipboard?.writeText(btn.dataset.copy);
        showToast(`Copied: ${btn.dataset.copy}`);
      });
    });

    $("drawerBody").querySelectorAll("[data-check-key]").forEach((cb) => {
      cb.addEventListener("change", () => {
        state.checks[id] = { ...(state.checks[id] || {}), [cb.dataset.checkKey]: cb.checked };
        saveStore(STORE_KEYS.checks, state.checks);
      });
    });

    $("btnSaveNote")?.addEventListener("click", () => {
      const note = $("drawerNoteInput").value;
      state.tracker[id] = { ...(state.tracker[id] || {}), status: t.status || "watching", note, updatedAt: new Date().toISOString() };
      saveStore(STORE_KEYS.tracker, state.tracker);
      renderKPIs();
      renderWatchlist();
      showToast("Note saved");
    });

    $("btnLiveBudgetCheck")?.addEventListener("click", async () => {
      try {
        const res = await fetch(`https://reachclipping.com/api/budget/${encodeURIComponent(c.slug)}`, { cache: "no-store" });
        if (!res.ok) throw new Error("CORS or HTTP blocked");
        const live = await res.json();
        const total = Number(live.budget || c.budget.total);
        const spent = Number(live.spent || 0);
        c.budget.total = total;
        c.budget.spent = spent;
        c.budget.remaining = Math.max(0, total - spent);
        c.budget.spentPct = total > 0 ? Math.min(100, Math.round((spent / total) * 1000) / 10) : 0;
        c.budget.updatedAt = live.updatedAt || new Date().toISOString();
        openDetailDrawer(id);
        renderCampaigns();
        renderKPIs();
        showToast("✓ Live budget refreshed!");
      } catch {
        showToast("Live API blocked by browser CORS — GitHub Actions sync keeps it updated every 30m.");
      }
    });

    $("detailOverlay").classList.remove("hidden");
    $("detailDrawer").classList.remove("hidden");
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
      list.innerHTML = `<p class="muted">No alerts yet. GitHub Actions will log new campaigns &amp; budget alerts automatically.</p>`;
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
            ${a.campaignId ? `<button class="btn btn-sm btn-ghost" data-alert-open="${esc(a.campaignId)}">Open</button>` : ""}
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
    for (const clip of state.clips) {
      byNiche[clip.category] = byNiche[clip.category] || { views: 0, payout: 0, count: 0 };
      byNiche[clip.category].views += Number(clip.views || 0);
      byNiche[clip.category].payout += Number(clip.payout || 0);
      byNiche[clip.category].count += 1;
    }

    $("nicheBreakdown").innerHTML = Object.entries(byNiche).map(([cat, info]) => {
      const meta = CATEGORY_META[cat] || CATEGORY_META.other;
      return `
        <div class="kpi-card">
          <span class="kpi-label">${meta.icon} ${esc(meta.label)}</span>
          <strong class="kpi-value mono">${fmtMoney(info.payout)}</strong>
          <span class="kpi-sub">${info.count} clips · ${fmtNum(info.views)} views</span>
        </div>
      `;
    }).join("");

    if (!state.clips.length) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:24px;">No clips logged yet. Add your first clip above!</td></tr>`;
      return;
    }

    tbody.innerHTML = state.clips.map((c, idx) => {
      const meta = CATEGORY_META[c.category] || CATEGORY_META.other;
      return `
        <tr>
          <td class="mono">${esc((c.date || "").slice(0, 10))}</td>
          <td>${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener" style="color:var(--blue)">${esc(c.campaign)}</a>` : esc(c.campaign)}</td>
          <td><span class="badge ${meta.cls}">${meta.icon} ${esc(meta.label.split(" ")[0])}</span></td>
          <td>${esc(c.platform)}</td>
          <td class="mono">${fmtNum(c.views)}</td>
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
      <div class="kv-row"><span>Last Auto-Sync</span><strong class="mono">${esc(state.payload?.updatedAt || "—")}</strong></div>
      <div class="kv-row"><span>Live Campaigns</span><strong>${s.liveCount ?? "—"}</strong></div>
      <div class="kv-row"><span>Archived Ended</span><strong>${s.endedCount ?? "—"}</strong></div>
      <div class="kv-row"><span>Sync Errors</span><strong>${s.syncErrors ?? 0}</strong></div>
      <div class="kv-row"><span>Manual Campaigns</span><strong>${state.manualCampaigns.length}</strong></div>
      <div class="kv-row"><span>Logged Clips</span><strong>${state.clips.length}</strong></div>
    `;
  }

  function bindEvents() {
    // Tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeView = btn.dataset.view;
        document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
        document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === `view-${state.activeView}`));
      });
    });

    // Filters
    ["searchInput", "filterStatus", "filterDealType", "filterPlatform", "filterLogo", "filterBudget", "sortBy"].forEach((id) => {
      $(id).addEventListener(id === "searchInput" ? "input" : "change", () => {
        if (id === "filterStatus") renderCategories();
        renderCampaigns();
      });
    });

    const resetAllFilters = () => {
      state.activeCategory = "all";
      $("searchInput").value = "";
      $("filterStatus").value = "live";
      $("filterDealType").value = "all";
      $("filterPlatform").value = "all";
      $("filterLogo").value = "all";
      $("filterBudget").value = "all";
      $("sortBy").value = "remaining_desc";
      renderCategories();
      renderCampaigns();
    };
    $("btnResetFilters").addEventListener("click", resetAllFilters);
    $("btnEmptyReset").addEventListener("click", resetAllFilters);
    $("trackerStatusFilter").addEventListener("change", renderWatchlist);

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
      showToast("All alerts marked read");
    });

    // Browser Notifications
    const syncNotifyUi = () => {
      if (!("Notification" in window)) {
        $("notifyText").textContent = "No Browser Alerts";
        return;
      }
      if (Notification.permission === "granted") {
        $("notifyIcon").textContent = "✅";
        $("notifyText").textContent = "Alerts ON";
      }
    };
    syncNotifyUi();
    $("btnNotify").addEventListener("click", async () => {
      if (!("Notification" in window)) return showToast("Browser notifications unsupported");
      const perm = await Notification.requestPermission();
      syncNotifyUi();
      showToast(perm === "granted" ? "Browser alerts enabled!" : "Permission denied");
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
        budget: { total, spent, remaining: rem, spentPct, currency: "USD", hasLiveApi: false },
        platforms: ["TikTok", "Instagram", "YouTube"],
        logoRule: $("mcLogoRule").value,
        aspectRatio: "9:16",
        duration: "See notes",
        captionsRequired: true,
        submitWindow: $("mcSubmitWindow").value.trim(),
        audienceReq: "Check brief",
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
      showToast("✓ Custom campaign added!");
    });

    // Clips Form
    $("clipForm").addEventListener("submit", (e) => {
      e.preventDefault();
      state.clips.unshift({
        date: new Date().toISOString(),
        campaign: $("clipCampaign").value.trim(),
        category: $("clipCategory").value,
        platform: $("clipPlatform").value,
        url: $("clipUrl").value.trim(),
        views: Number($("clipViews").value || 0),
        payout: Number($("clipPayout").value || 0),
        status: $("clipStatus").value,
      });
      saveStore(STORE_KEYS.clips, state.clips);
      $("clipForm").reset();
      renderEarnings();
      renderKPIs();
      showToast("✓ Clip logged!");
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
          saveStore(STORE_KEYS.tracker, state.tracker);
          saveStore(STORE_KEYS.manual, state.manualCampaigns);
          saveStore(STORE_KEYS.clips, state.clips);
          saveStore(STORE_KEYS.checks, state.checks);
          renderAll();
          showToast("✓ Backup imported successfully");
        } catch {
          showToast("Invalid backup JSON file");
        }
      };
      reader.readAsText(file);
    });
  }

  bindEvents();
  loadData();
})();
