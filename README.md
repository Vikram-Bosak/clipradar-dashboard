# ClipRadar — Custom Clipping Campaigns Command Center

A free, zero-backend, **GitHub Pages** dashboard for tracking clipping campaigns across your niches:
- 🎙️ **Podcast**
- 🏷️ **Logo / Brand**
- 🎮 **Gaming / GTA**
- 📺 **YouTubers & Streamers**
- 📦 **Other**

## How Auto-Sync Works (No Server, No CORS Issues)
1. `.github/workflows/sync-campaigns.yml` runs automatically **every 30 minutes** (or manually from the **Actions** tab).
2. `scripts/sync_reach.py` (zero external dependencies — pure Python 3 stdlib) fetches public campaign pages and live `/api/budget/{slug}` JSON endpoints from **Reach Clipping** (`reachclipping.com`).
3. It auto-categorizes campaigns, detects **NEW campaigns**, **70%+ / 90%+ low budget warnings**, **budget top-ups**, and **ended campaigns**, then updates:
   - `data/campaigns.json`
   - `data/alerts.json`
4. GitHub commits updated JSON back to the repo and **GitHub Pages** serves the fresh dashboard automatically!

## Deploy to GitHub Pages (2 Minutes)
1. Create a new **public** repository on GitHub (e.g., `clipradar-dashboard`).
2. Push this folder:
   ```bash
   git init
   git add .
   git commit -m "feat: initial ClipRadar dashboard with auto-sync"
   git branch -M main
   git remote add origin https://github.com/<YOUR_USERNAME>/<YOUR_REPO>.git
   git push -u origin main
   ```
3. On GitHub, go to **Settings → Pages → Source**: select **Deploy from a branch → `main` / `/ (root)` → Save**.
4. Go to **Settings → Actions → General → Workflow permissions**: enable **Read and write permissions → Save** (so the 30-minute sync bot can commit updated JSON).
5. Open **Actions → Sync Clipping Campaigns → Run workflow** to verify live sync!

Your dashboard will be live at:
`https://<YOUR_USERNAME>.github.io/<YOUR_REPO>/`

## Customize Categories & Keywords
Edit `CATEGORY_RULES` inside `scripts/sync_reach.py` to add new niches or keywords (e.g., `GTA`, `IShowSpeed`, specific sponsor brands, etc.).

## Local Preview
```bash
python3 -m http.server 8080
```
Then open `http://localhost:8080`.
