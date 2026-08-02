# IndusCadre

Website + backend for Indian healthcare professionals seeking Gulf (and other)
licensing and placement. A Splecord service.

## Free split hosting

See **[DEPLOY.md](./DEPLOY.md)** for step-by-step:

- **Frontend** → Cloudflare Pages (`public/`)
- **Backend** → Render (`npm run start:api`)
- **MySQL** → FreeSQLDatabase (already configured)

Local API-only: `npm run start:api` then serve `public/` separately with `?api_base=http://localhost:3000`.


With keys left blank, the app runs in **local/dev mode**:
- OTPs are printed in the terminal and shown on screen
- Local SQLite (`node:sqlite`) is used instead of Supabase
- Eligibility reports use rule-based fallbacks (no Gemini required)

Requires **Node.js 22.5+** (uses the built-in `node:sqlite` module).

## Environment variables

Paste keys into `.env`:

| Variable | Purpose |
|----------|---------|
| `SUPABASE_URL` / `SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | Database + file storage |
| `SUPABASE_STORAGE_BUCKET` | Bucket for resumes/marksheets (default `candidate-documents`) |
| `WHATSAPP_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` | Meta WhatsApp Cloud API |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Email OTP + reports |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | AI eligibility report, mock-test drafts, language tutor |
| `JWT_SECRET` | Login token signing |
| `OTP_DEV_MODE` | `true` = show codes on screen |
| `GMAIL_USER` / `GMAIL_APP_PASSWORD` | Send OTP/report to any email via Gmail |
| `MOCK_TEST_DATABASE_URL` | SQLite file for mock tests (default `file:./server/mock-test.db`) |
| `MOCK_TEST_ADMIN_EMAILS` | Comma-separated emails allowed into `/mock-test/admin` |
| `TUTOR_DATABASE_URL` | SQLite file for AI Language Tutor (default `file:./server/tutor.db`) |

When using Supabase, run `server/supabase-schema.sql` in the SQL editor and create the storage bucket.

## Mock Test (CBT)

Open **http://localhost:3000/mock-test** (or use the **Mock Test** nav button). Requires login; unauthenticated users are sent to `/?login=1&next=/mock-test`.

### Candidate flow
1. Choose country / profession / filters → Start Mock Test or Practice Mode  
2. Read instructions + system check → accept declaration → Begin  
3. Timed exam UI: palette, calculator, auto-save, integrity warnings  
4. Submit → result analytics → answer booklet  

### Admin
- Visit `/mock-test/admin` while logged in as an email listed in `MOCK_TEST_ADMIN_EMAILS`
- Generate AI draft questions (Gemini) → human approve/reject  
- Import previous-year items via JSON (sample: `public/mock-test/templates/sample-import.json`)

### Architecture note
Mock tests extend the existing **Express + vanilla JS + node:sqlite** stack (no React/Prisma migration). Schema lives in `server/mock-test/`, UI in `public/mock-test/`.

**Browser integrity limits:** tab/focus/fullscreen/copy controls are implemented; OS screenshots, external recorders, and secondary devices cannot be fully blocked by a website.

## AI Language Tutor

Open **http://localhost:3000/tutor** (or **Language Tutor** in the main nav). Requires login.

Gulf-focused language learning through the learner’s native language (not a translator chatbot):

1. Onboarding — native language, Gulf dialect/English, occupation, level, daily goal  
2. Tutor greets in the native language, then a short assessment conversation  
3. Personalized roadmap (alphabet → greetings → job vocabulary, etc.)  
4. Lessons with script, transliteration, TTS/STT practice, quiz, roleplay  
5. Dashboard — XP, streak, skill scores, achievements  

**Voice mode (default):** large mic orb, waveform while listening, pulse while speaking, interrupt support, Chat mode toggle.

Uses the same **Express + vanilla JS + node:sqlite + Gemini** pattern as Mock Test. API under `/api/tutor`; UI in `public/tutor/`. Voice uses the browser Web Speech API (Chrome/Edge recommended).

## Courses & checkout

- Catalog: **/courses** — Check Eligibility + Enroll Now  
- Checkout: coupons (`WELCOME10`, `GULF500`), GST, invoice HTML download  
- APIs: `/api/courses/*` · docs: `/api/docs`

## Ask AI counsellor

Floating **Ask AI** on the main site (and key pages). Backend: `/api/counsellor/chat`.

## Admin

**/admin** — revenue, enrolments, coupons (requires email in `MOCK_TEST_ADMIN_EMAILS`).

## MySQL

Production schema: `server/mysql/schema.sql`. Local modules still use SQLite files for zero-config dev. Start MySQL with `docker compose up -d` when ready to migrate.

## Auth & onboarding flow

1. **Log in** — email or phone → Send OTP → inline OTP → Verify & Login  
2. **Sign up step 1** — name, age, degree year, country, experience, profession → Check Eligibility  
3. **Sign up step 2** — phone + email, resume + marksheet, dual OTPs (WhatsApp + email) → register → dashboard  
4. **Dashboard** — Generate & Send Eligibility Report (Gemini + WhatsApp + email)

## Project layout

```
public/index.html          frontend (pages + auth UI)
public/mock-test/          Mock Test CBT SPA
public/tutor/              AI Language Tutor SPA
server/app.js              Express API
server/db.js               SQLite (local source of truth)
server/mock-test/          Mock test schema + routes
server/tutor/              Language tutor schema + Gemini teacher + routes
server/eligibility.js      Pre-eligibility board rules
server/otp.js              OTP store / verify
server/whatsapp.js         WhatsApp Cloud API
server/email.js            Resend
server/gemini.js           Report generation
server/supabase.js         Optional Supabase mirror + storage
server/supabase-schema.sql SQL for Supabase tables
.env                       Your API keys
```
