# Historical Development Logs

A chronicle of how Job Hunt (`ai-job-search`) was built — reconstructed from the
step-by-step Devin conversation threads between Deni and Devin, summarized per
development cycle. Each cycle lists what was asked for (the steps) and what
actually shipped.

- **Project**: Job Hunt — AI job search app (LangChain + FastAPI + SQLite + Telegram bot)
- **Repo**: `/home/deni-santana/langchain/ai-job-search`
- **Deploy**: `https://playground.modest.id/ai-job-search` (nginx subpath, systemd service `ai-job-search`)
- **Timeline**: 2026-11-28 → 2026-11-30 (initial commit `14dc382` → `b77da78` + ongoing)

---

## Cycle 1 — Deployment & Telegram Bot (Nov 28)

**User steps:**

1. "Create `.sh` file to run this apps with convenience" → `run.sh`
2. "I want to deploy this into `playground.modest.id/ai-job-search`, what do I need to configure?" → systemd service + nginx subpath
3. "Is it mandatory to run FastAPI as a service?" → explained service vs manual
4. Debugged `sh ./run.sh` failure (bashisms — must run `bash run.sh` or `./run.sh`)
5. Debugged systemd crash loop → fixed `User=` in the unit file
6. Debugged nginx `404` on the subpath → root path worked, then search `404` → API proxy-path fix
7. "I want to integrate telegram … call the bot and send a command to search" → guided HTTPS setup → webhook bot
8. "Also provide help, rules of a community, available quest `/quest`, random quest of the day" → extended command set
9. "`/start` does nothing" → webhook debugging
10. Chit-chat: "5 feature improvements + 5 look & feel enhancements" → roadmap brainstorm
11. "Refer to `career-ops` repo — what would benefit us?" → analysis → decision: user management + mini-CRM needed

**Shipped:** `run.sh`, production deploy (systemd + nginx subpath), Telegram
webhook bot with command framework (`/start /help /rules /quest /quest_of_the_day
/random_quest /search`), `telegram_setup.py` webhook CLI, `bot_content.json`
(community rules + quest content).
**Commits:** `38bd548 Add Telegram webhook bot integration`, `e38bdbe edit bot content`

---

## Cycle 2 — Mini-CRM Phases 1–4 (Nov 28)

**User steps:**

1. "Phase 1: Minimal CRM is a good way to start, let's do it" → SQLite CRM (users, saved jobs, applications, statuses, notes)
2. "Continue to next step — save/evaluate buttons under `/search` results, follow-up reminders, small authenticated dashboard" → Phase 2
3. "Have you updated the doc?" → README updated
4. "Move on to Phase 3 Web dashboard — board/table, filters by status/company/site, notes and reminders, authentication" → Phase 3
5. "Phase 4: Analytics — response rate, interview conversion, average time to response, best-performing sites, rejection patterns" → Phase 4

**Shipped:** `crm_service.py` (SQLite schema + helpers), Telegram `/save_job
/applications /status /note /stats /followup` commands + reminders loop, rich
web dashboard (kanban/table, filters, drawer, notes), `analytics_service.py`
funnel/timing/site/rejection analytics.
**Commits:** `ae42d0b phase 1:mini crm`, `43ea891 Phase 2`, `5a4d42a Phase 3`, `ec6826d Phase 4`

---

## Cycle 3 — Privacy Hardening & Web Auth Rework (Nov 28–29)

**User steps:**

1. Flagged the privacy problem: CRM data is sensitive → commands must run only in private chats, not community groups
2. Reported a transient 502 on the deployed site (self-resolved)
3. "Introduce a login page — the whole app is protected, and everything in the bot is private except `/help` and `/start`"
4. "For login I prefer OAuth2"
5. "What if the method chosen is No Telegram Link? Not everybody uses Telegram" → design answered: Telegram stays optional
6. "Does CRM also have its own dashboard in the browser?" → yes, unified dashboard
7. "Which section handles Telegram integration after login?" → dashboard link flow
8. "Go with changes" → full implementation

**Shipped:** real web authentication — session cookie + CSRF, `login.html`,
Telegram↔web account linking via one-time codes, privacy enforcement (private
chats only, `/help` & `/start` exempt).
**Commit:** `c8350c9 Phase 5: Web authentication`

---

## Cycle 4 — Allowlist & Email/Password Login (Nov 29)

**User steps:**

1. "Please don't `git push` by yourself" → standing rule (later extended to `add`/`commit` too)
2. "Only certain people should be able to log in with their Google account — only those in a list" → `WEB_ALLOWED_EMAILS` design
3. "How can I get the Google client ID?" → setup guidance
4. "Can we make a usual login — email and password — with validation and verification on register, and the email must be in `WEB_ALLOWED_EMAILS`?" → pivot to email+password auth

**Shipped:** `WEB_ALLOWED_EMAILS` allowlist gating, email+password registration
with 6-digit email verification codes (PBKDF2 hash only stored), session/CSRF
flow for the password path.
**Commits:** `344a9d4 Require email allowlist for web login`, `52bb835 Add email password registration and login`

---

## Cycle 5 — Config Audit, Tailwind Redesign & Match Scoring v1+v2 (Nov 29)

**User steps:**

1. "What should I change for `smtp.resend.com`?" → SMTP env guidance
2. "Check the `.env` — is it complete? Which entries are unused?" → env audit; explained `CRM_DATABASE_PATH`
3. "What command do I run on the deployed server?" → deploy runbook
4. "Revamp the overall UI/UX — it's very bad. Research a good template, give me 3 options" → options presented
5. "Redesign totally with option B: Tailwind" → full design-system rebuild
6. "The dashboard is still ugly" + screenshot → dashboard polish
7. "How about scoring/matching between user profile and job list? Best solution?" → options discussed (paste CV vs upload, hard checks before LLM, badges, batch scoring)
8. "Are v1/v2/v3 phases or options?" → clarified: staged versions
9. "Execute v1, make it mature … then go to v2" → match scoring shipped

**Shipped:** `.env` documentation + Resend SMTP config, complete Tailwind v4
redesign (`styles/input.css` → compiled `static/app.css`, app shell, `AGENTS.md`
build notes), `match_service.py` — CV upload → structured profile → per-job
match scores with evidence-cited strengths/gaps, deal-breaker checks, tailoring
tips; match badges on the dashboard.
**Commits:** `1691f37 Redesign UI with Tailwind`, `1cf222c modify AGENTS.MD`

---

## Cycle 6 — "Job Hunt" Rebrand & Community Features (Nov 29–30)

**User steps:**

1. "Change the CRM label — Job Tracking? Application Monitoring? Suggest 3 names" → chose "Tracker"
2. "Replace 'Job Search Agent' with 'Job Hunt', 'Dashboard' menu with 'Tracker', 'Job Search CRM' with 'Job Hunt Tracker'" → full rename
3. "Implement v1, make it mature … then v2. Don't forget the full rename" → match scoring v1+v2 finished + rebrand applied
4. "What about v3? Good to go or over-engineering? I might give this app to a community" → advised v3 (embeddings/calibration) is over-engineering; pivot to community readiness
5. "I'll go with invite codes + an admin dashboard for members/memberships. And a checkout page for every new member with payment-receipt upload. Rate limiting — yes, implement" → 4 community features

**Shipped:** full "Job Hunt" / "Tracker" rebrand, match scoring verified
end-to-end, invite-code system (`invite_codes` table, validate/revoke, counters),
admin dashboard section (members activate/suspend, payments review), payment
checkout flow (`PAYMENT_REQUIRED`, receipt upload to `data/receipts/`, approve →
active), per-user rate limits on LLM endpoints, PII notice, match-report 👍/👎
feedback.
**Commit:** `c866478 tracker capability and admin panel`

---

## Cycle 7 — Guide Books & Login "How to Join" (Nov 30)

**User steps:**

1. "Recap the flow: create invitation → invite user → user logs in" → flow recap
2. "Add these latest steps into documentation" → README member-invite section
3. "Who can see the admin menu?" → `ADMIN_EMAILS` → `role=admin`
4. "How to use the invitation code?" → usage explained
5. "Create a guide book for admin and users as a dedicated page with its own link; admin guide only for admin role"
6. "Different paths: `/admin-guide` for admin, `/user-guide` for users; admins can see both"
7. "Put user-guide on the login page too (not logged in), and make both guides bilingual English + Indonesian"
8. "Job postings default to 3–5 — is a limit necessary? Someone might fill 1 billion" → confirmed the cap already safe
9. "Put this part from the guide book somewhere on the login page (EN + ID)" → collapsible "How to join · Cara bergabung" block
10. "Go" → implemented with shared `ajs-lang` toggle

**Shipped:** `user-guide.html` + `admin-guide.html` (bilingual, shared
`ajs-lang` preference), `static/guide.js` renderer + nav, role-gated
`/admin-guide`, login-page "How to join" block with EN/ID toggle.
**Commits:** `b38328b adding guidance book`, `419c0ac adding guide book in the login page`, `d8d1855 remove some sentences from the login page`

---

## Cycle 8 — Quest Section & AI Career Coach (Nov 30)

**User steps:**

1. "Execute the permanent caching fix" → `Cache-Control: no-cache` middleware (304 revalidation verified); `login.js?v=2` cache-bust
2. "Remove this part: Login Google tidak bisa membawa kode undangan …" → note removed (EN + ID pair)
3. "Add a 'Quest' menu before Search — dedicated page listing Quest 0/1/2…, each with its own rules page, Tracker-style" → `/quest` + `/quest/{id}`
4. Screenshot: "I want this style" → rebuilt quest page to mirror the Tracker shell (sidebar, sections, mobile pills)
5. "Add a feature: 'or upload your CV and screenshot and I'll respond as other LLMs do' — like prompting in ChatGPT, then continue chatting" → embedded AI coach
6. "Why 502 Bad Gateway on my deployed server?" → diagnosed: prod `.env` had `QUEST_CHAT_RATE_LIMIT_PER_HOUR=30;` (semicolon) crashing `int()` at import → `_env_int()` hardening for all numeric env vars
7. "Make the quest main content full width + more intuitive coach look & feel" → redesign
8. "Format markdown in LLM responses" → safe escape-then-transform markdown renderer
9. "Title should be 'Quest 0: Personal Career Blueprint'" → data-driven page titles
10. "Prepare until Quest 4 — leave 1–4 with filler" → placeholder quests auto-wired
11. "How do I re-run Quest 0?" → Reset chat vs Start over
12. "Better idea: make them versioning — leave the old one, start a new analysis on new upload, old becomes history or deletable" → run versioning (next cycle)

**Shipped:** `quests.json` content model (bilingual steps + verbatim Indonesian
coach prompts), `/quest` + `/quest/{id}` pages + `/api/quests` endpoints,
Tracker-style quest shell, **AI Career Coach** (CV upload → `extract_cv_text`,
screenshot as first-turn image part with text-only fallback, multi-turn chat with
`QUEST_CHAT_MODEL` override, markdown rendering, EN/ID UI), env hardening
(`_env_int`), Quests 1–4 placeholders, test user for verification.
**Commits:** `2736c71 adding AI coach`, `51f5287 hardening the call of env`, `3d283f9 adding quests template page`, `b77da78 reset quest 0 from scratch`

---

## Cycle 9 — Run Versioning & Documentation (Nov 30, current)

**User steps:**

1. "Make them versioning — the old one can be history, or can be deleted" → versioned attempts
2. "Continue" → wrap-up
3. "Don't forget to add to docs" → README updated
4. "Create another doc: Historical development logs — step-by-step conversation + summary of each cycle" → this file

**Shipped:** `quest_chat_runs` table + `quest_chat_messages.session_id` with an
auto-migration (old sessions → Run 1, messages backfilled), run selector in the
coach card (`Run N · date`), "+ New run" (non-destructive new upload), per-run
delete (bilingual confirm) and reset, continue-chatting on any run, unique
screenshot filenames, README section "Quests & AI career coach" + env vars, and
this development log.

---

## Recurring decisions & rules

- **Git**: the user stages, commits, and pushes — never the agent
- **Language**: all member-facing UI is bilingual EN/ID sharing `ajs-lang`
- **Data**: SQLite under `data/` (gitignored) — schema migrations run automatically at connect time
- **LLM**: OpenRouter free-tier models with fallback lists; `QUEST_CHAT_MODEL` can override the coach model (vision-capable for screenshot reading)
- **Deploy**: `git pull && uv sync && sudo systemctl restart ai-job-search`
