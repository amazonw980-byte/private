# IndusCadre — free split deploy (Frontend + Backend)

## Recommended free stack

| Layer | Platform | Why |
|-------|----------|-----|
| **Frontend** (static HTML/CSS/JS in `public/`) | **[Cloudflare Pages](https://pages.cloudflare.com/)** | Free, fast CDN, custom domain |
| **Backend** (Express API in `server/`) | **[Render](https://render.com/)** free Web Service | Free Node hosting, HTTPS, easy env vars |
| **MySQL** | Your FreeSQLDatabase (already connected) | Keep using `sql12.freesqldatabase.com` |

**Alternative frontend:** [Netlify](https://www.netlify.com/) (same idea — publish `public/`).

> Render free tier **spins down** after idle (~15 min). First request after sleep can take 30–60s. Fine for demos; upgrade later for always-on.

---

## 1. Prepare the repo

Push this project to GitHub (private or public).

Ensure `.env` is **not** committed (secrets stay on hosts).

---

## 2. Deploy backend on Render (API only)

1. Go to [render.com](https://render.com/) → **New** → **Web Service** → connect your GitHub repo.
2. Settings:
   - **Runtime:** Node
   - **Build command:** `npm install`
   - **Start command:** `npm run start:api`
   - **Instance:** Free
3. **Environment** variables (copy from local `.env`, plus):

```env
SERVE_FRONTEND=false
PORT=10000
JWT_SECRET=use-a-long-random-string
OTP_DEV_MODE=false
APP_URL=https://YOUR-SERVICE.onrender.com
FRONTEND_URL=https://YOUR-SITE.pages.dev
CORS_ORIGINS=https://YOUR-SITE.pages.dev,http://localhost:5500

GEMINI_API_KEY=...
GMAIL_USER=...
GMAIL_APP_PASSWORD=...
MYSQL_HOST=sql12.freesqldatabase.com
MYSQL_PORT=3306
MYSQL_DATABASE=sql12834424
MYSQL_USER=sql12834424
MYSQL_PASSWORD=...
```

4. Deploy → copy the URL, e.g. `https://induscadre-api.onrender.com`
5. Test: open `https://induscadre-api.onrender.com/api/health`

---

## 3. Point the frontend at the API

Edit **`public/js/config.js`** temporarily **or** (better) create **`public/js/config.local.js`**:

```js
window.IC_CONFIG = {
  API_BASE: 'https://YOUR-SERVICE.onrender.com'
};
```

Then load it **before** `config.js` in pages, **or** after deploy open the site once with:

```
https://YOUR-SITE.pages.dev/?api_base=https://YOUR-SERVICE.onrender.com
```

That saves the API URL in `localStorage` (`ic_api_base`).

For a permanent fix without query params, set in `public/js/config.deploy.js` and include it in `index.html` before `config.js`:

```html
<script src="/js/config.deploy.js"></script>
<script src="/js/config.js"></script>
```

Commit `config.deploy.js` with your Render URL (no secrets — only public API host).

---

## 4. Deploy frontend on Cloudflare Pages

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) → **Workers & Pages** → **Create** → **Pages** → Connect GitHub.
2. Settings:
   - **Root directory:** `/` (repo root)
   - **Build command:** leave empty (or `echo ok`)
   - **Build output directory:** `public`
3. Deploy → you get `https://something.pages.dev`
4. Update Render env:
   - `FRONTEND_URL=https://something.pages.dev`
   - `CORS_ORIGINS=https://something.pages.dev`
5. Redeploy Render (or restart) so CORS picks up the new origin.

### Netlify alternative

- Base directory: repo root  
- Publish directory: `public`  
- Add `public/_redirects` (already included) for pretty routes.

---

## 5. CORS checklist

Backend must allow your frontend origin:

```env
CORS_ORIGINS=https://your-frontend.pages.dev
```

Multiple origins (comma-separated):

```env
CORS_ORIGINS=https://a.pages.dev,https://www.induscadre.com,http://localhost:5500
```

If `CORS_ORIGINS` is empty, the API reflects any origin (OK for local; **set it in production**).

---

## 6. Local split testing

Terminal 1 — API only:

```bash
npm run start:api
```

Terminal 2 — static frontend (any static server):

```bash
npx --yes serve public -p 5500
```

Open `http://localhost:5500/?api_base=http://localhost:3000`

---

## 7. Important limits (free hosting)

| Issue | Mitigation |
|-------|------------|
| Render sleeps | First hit is slow; ping `/api/health` with UptimeRobot (free) |
| SQLite on Render is **ephemeral** | Prefer your FreeSQLDatabase MySQL for real data; migrate modules over time |
| Uploads on Render | Files may disappear on redeploy — use Supabase Storage / Cloudflare R2 later |
| FreeSQLDatabase size / uptime | Fine for MVP; move to PlanetScale / Railway MySQL later |

---

## Architecture

```
Browser  →  Cloudflare Pages (public/)  →  fetch API_BASE/api/...  →  Render (Express)
                                                                      ↓
                                                              FreeSQLDatabase MySQL
                                                              (+ local SQLite modules for now)
```

Same JWT (`ic_token` in localStorage) works cross-origin because the frontend sends `Authorization: Bearer …` headers (not cookies).
