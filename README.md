# Job Hunt — LangChain Project

An AI agent that searches the web for real job postings and returns structured results — runnable as a CLI script, through a web UI, or through a Telegram bot.

```mermaid
flowchart TD
    subgraph clients[Interfaces]
        CLI["main.py — CLI"]
        WEB["Web UI<br/>search · tracker · admin"]
        TG["Telegram bot"]
    end

    subgraph app[FastAPI backend]
        AUTH["auth_service<br/>password auth, sessions, CSRF"]
        AGENT["agent_service<br/>LangChain search agent"]
        CRM["crm_service<br/>users, applications, reminders"]
        MATCH["match_service<br/>CV parsing, match scoring"]
        EVAL["evaluation_service<br/>job evaluations"]
        HOOK["telegram_webhook<br/>commands, inline buttons"]
    end

    DB[("SQLite<br/>data/app.db")]
    TAV["Tavily search API"]
    LLM["OpenRouter LLMs"]
    TAPI["Telegram Bot API"]

    WEB --> AUTH
    WEB --> AGENT
    WEB --> CRM
    WEB --> MATCH
    CLI --> AGENT
    TG --> TAPI --> HOOK --> CRM
    AGENT --> TAV
    AGENT --> LLM
    MATCH --> LLM
    EVAL --> LLM
    AUTH --> DB
    CRM --> DB
    MATCH --> DB
```

## Features

- 🔍 **Real web search** — the agent calls `TavilySearch` and answers only from real results (no fabricated postings)
- 🧩 **Structured output** — results are parsed into a Pydantic schema (`JobPosting` + `Source`) via `create_agent(response_format=...)`
- 🌐 **Three interfaces** — a CLI (`main.py`), a web app (`app.py` + `index.html`), and a Telegram webhook bot
- 🎯 **Per-request configuration** — choose the job site (LinkedIn, Jobstreet, Glints, Kalibrr, Indeed, or any site) and the number of postings (max 10, most relevant)
- 🔐 **Email/password sign-in** — verified email registration protects the web UI, search API, and CRM dashboard
- 🤖 **Private bot commands** — only `/start` and `/help` work in groups; all other commands require private chats
- 📋 **Private application CRM** — save job postings, update application statuses, keep notes/status history, and view funnel statistics per user
- ✅ **Inline search actions** — each Telegram search result has Save and Evaluate buttons
- 🧠 **Structured job evaluations** — decision, legitimacy, missing information, risks, and next steps stored per user
- 🎯 **Profile match scoring** — upload a CV (PDF/DOCX) → structured profile → per-job match scores with evidence-cited matches, gaps, deterministic deal-breakers, and tailoring tips
- ⏰ **Follow-up reminders** — automatic reminders for pipeline stages plus manual `/followup` scheduling
- 🔗 **Optional Telegram linking** — connect Telegram from the dashboard to use bot commands and reminders without making Telegram required
- 📊 **Private dashboard** — session-authenticated table/board with filters, notes, reminders, evaluations, integrations, and status controls
- 📈 **Application analytics** — response rates, interview conversion, response timing, site performance, and rejection patterns
- 🆓 **Runs on free models** — uses OpenRouter free-tier models with automatic fallback routing

## Tech Stack

| Component | Tech |
|---|---|
| Agent framework | LangChain 1.x (`create_agent`) |
| Search tool | `langchain-tavily` (Tavily API) |
| LLM | OpenRouter (OpenAI-compatible) — `nvidia/nemotron-3-ultra-550b-a55b:free` with fallbacks |
| Structured output | Pydantic schema via `ToolStrategy` |
| Web backend | FastAPI + Uvicorn |
| Frontend | Static HTML + TypeScript (esbuild-compiled, committed) + Tailwind CSS v4 (compiled at build time, no runtime JS framework) |
| Telegram integration | FastAPI webhook + Telegram Bot API |
| Package manager | `uv` |

## Project Structure

```
├── main.py              # CLI entrypoint — runs one hardcoded search and prints the result
├── agent_service.py     # Shared schemas, LLM configuration, and job-search logic
├── app.py               # FastAPI backend — protected UI/APIs and Telegram webhook
├── auth_service.py      # Password identities, web sessions, CSRF, and Telegram linking
├── crm_service.py       # SQLite-backed user/job/application/evaluation/reminder service
├── analytics_service.py # Application funnel, timing, site, and rejection analytics
├── evaluation_service.py # Structured LLM job-posting evaluation
├── match_service.py      # CV parsing, user profiles, job constraints, deal-breakers, match scoring
├── telegram_webhook.py  # Telegram webhook endpoint, commands, buttons, and reminders
├── public/login.html    # Sign-in page shell (login/register/verify)
├── public/user-guide.html # Public bilingual user guide
├── public/dashboard.html # Session-authenticated private CRM dashboard shell
├── public/admin.html    # Admin-only dashboard — invites, members, admin guide
├── public/index.html    # Web UI shell — query input, site dropdown, result count, job cards
├── static/app.css       # Compiled Tailwind stylesheet (generated, committed)
├── static/*.js          # Compiled browser scripts (generated, committed)
├── src/app.ts           # Shared UI helpers — API/CSRF, toasts, icons, theme, status badges
├── src/login.ts         # Login page logic
├── src/index.ts         # Search page logic
├── src/dashboard.ts     # Dashboard logic — sections, kanban drag/drop, drawer, modal
├── src/admin.ts         # Admin page logic — invites, members, guide language toggle
├── src/guide.ts         # User-guide page logic
├── src/types/global.d.ts# Shared `App` global declaration
├── styles/input.css     # Tailwind source — theme tokens and component classes
├── package.json         # Build-time-only Tailwind CLI (not used at runtime)
├── telegram_setup.py    # CLI helper for set/info/delete of the Telegram webhook
├── deploy/job-hunt.service # systemd unit for the production deployment
├── deploy/nginx.conf    # nginx location block for the /job-hunt subpath
├── bot_content.json     # Community rules used by Telegram commands
├── data/                # Local SQLite application data (created automatically, not committed)
├── .env                 # API keys and bot secrets (not committed)
└── pyproject.toml       # Dependencies (managed by uv)
```

### Rebuilding the frontend assets

The committed `static/app.css` is generated from `styles/input.css` plus every class
used in the HTML/JS files, and `static/*.js` is compiled from `src/*.ts` with
esbuild (plain scripts, no bundling — pages share the global `App`). After editing
classes/tokens or the TS sources, rebuild with:

```bash
npm install        # one-time
npm run build:js   # src/*.ts → static/*.js (or npm run watch:js)
npm run build:css  # writes static/app.css (or npm run watch:css)
npm run typecheck  # tsc --noEmit over src/
```

Node/npm is a build-time dependency only — production still runs `python -m uvicorn`
and serves the committed assets statically, so no frontend build step is needed on
the server. CI fails if `static/` doesn't match a fresh build.

## Prerequisites

- Python 3.14+ and [`uv`](https://docs.astral.sh/uv/)
- API keys:
  - **`TAVILY_API_KEY`** — get one at [tavily.com](https://tavily.com) (required — powers the search tool)
  - **`OPENROUTER_API_KEY`** — get one at [openrouter.ai](https://openrouter.ai) (required — powers the LLM)
  - Optional: `OPENAI_API_KEY`, `GOOGLE_API_KEY`, `GROQ_API_KEY`, `OLLAMA_API_KEY`, `LANGSMITH_*` — only needed if you switch providers or enable LangSmith tracing

## Setup

```bash
git clone https://github.com/denisantana/langchain-project
cd langchain-project
uv sync
```

Create a `.env` file:

```bash
TAVILY_API_KEY=tvly-...
OPENROUTER_API_KEY=sk-or-v1-...

# Community/membership (optional)
REGISTRATION_MODE=open                 # invite | open (allowlist accepted, no longer gates)
ADMIN_EMAILS=you@example.com
SEARCH_MAX_POSTINGS=10                  # cap on postings per search (1-N)
SEARCH_RATE_LIMIT_PER_HOUR=10
MATCH_RATE_LIMIT_PER_HOUR=20
PARSE_RATE_LIMIT_PER_HOUR=5
PUBLIC_BASE_URL=http://127.0.0.1:9001
SESSION_TTL_HOURS=168
SESSION_COOKIE_SECURE=auto

# Email verification delivery
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_USERNAME=mailer@example.com
SMTP_PASSWORD=...
SMTP_FROM=Job Hunt <mailer@example.com>
SMTP_STARTTLS=true
SMTP_USE_SSL=false
AUTH_DEV_SHOW_CODES=false

# Optional Telegram integration
TELEGRAM_BOT_TOKEN=...
TELEGRAM_BOT_USERNAME=your_bot_username
TELEGRAM_WEBHOOK_SECRET=...
TELEGRAM_ALLOWED_USERS=123456789

# Optional Telegram CRM/admin controls
TELEGRAM_ADMIN_USERS=123456789
CRM_DATABASE_PATH=./data/app.db
FOLLOWUP_CHECK_SECONDS=300
```

Passwords are stored as PBKDF2-SHA256 hashes. Registration creates a password identity and sends a six-digit verification code that expires after 10 minutes. Login attempts are temporarily locked after repeated failures.

Configure `SMTP_*` for production verification emails. `SMTP_USE_SSL=true` is for port 465-style SSL, while `SMTP_STARTTLS=true` is for port 587-style STARTTLS. For local development only, set `AUTH_DEV_SHOW_CODES=true` to return the verification code in the registration response; keep it `false` or unset in production.

`SESSION_TTL_HOURS` defaults to 168 hours. `SESSION_COOKIE_SECURE=auto` enables `Secure` cookies on HTTPS and disables them only for local HTTP; set it to `true` or `false` to override detection.

Generate `TELEGRAM_WEBHOOK_SECRET` with `openssl rand -hex 32`. `TELEGRAM_ALLOWED_USERS` is a comma-separated allowlist of numeric Telegram user IDs for Telegram-only restricted bot access; a Telegram account linked to a web user can also use restricted commands. `TELEGRAM_ADMIN_USERS` is optional and records matching users with the `admin` role. `TELEGRAM_BOT_USERNAME` lets the dashboard create a one-click `https://t.me/...?start=link_...` integration link. `CRM_DATABASE_PATH` is optional; SQLite defaults to `data/app.db` inside the project. `PUBLIC_BASE_URL` should include the deployed subpath, such as `https://lab.modest.id/job-hunt`, so session cookies and login redirects use the correct path. `FOLLOWUP_CHECK_SECONDS` controls reminder polling and defaults to 300 seconds.

## How to Run

### CLI

```bash
uv run python main.py
```

Runs a fixed search ("AI engineer jobs that mention LangChain in Jakarta on LinkedIn") and prints the full agent state — messages, tool calls, and the final `structured_response`.

### Web App

```bash
uv run python -m uvicorn app:app --port 9001 --reload
```

Open http://127.0.0.1:9001 in your browser. Unauthenticated requests are redirected to `/login`; register or sign in with any email.

## How to Use the Web UI

1. Sign in with email/password.
2. **What are you looking for?** — free text, e.g. `AI engineer jobs that mention LangChain, located in Jakarta Indonesia`
3. **Job site** — restrict results to `linkedin.com`, `jobstreet.co.id`, `glints.com`, `kalibrr.com`, `indeed.com`, or select *Any site*
4. **Number of postings** — 1 up to `SEARCH_MAX_POSTINGS` (default 10)
5. Click **Search** — results take ~30–60s (the agent calls Tavily, then structures the output). Each job renders as its own card with title, company, location, requirements, and a link to the posting. Repeating an identical search (same query + site + count) within 30 minutes returns the cached result instantly — no Tavily/LLM calls. Closed postings get a red "Udah ditutup / Closed" badge instead of being dropped.

### API

Browser requests use the `ai_job_search_session` HttpOnly cookie. Mutating requests must also send the session's `X-CSRF-Token`, available from `GET /api/auth/me`.

```bash
curl http://127.0.0.1:9001/api/auth/me \
  -H "Cookie: ai_job_search_session=<session-token>"

curl -X POST http://127.0.0.1:9001/api/search \
  -H "Cookie: ai_job_search_session=<session-token>" \
  -H "Content-Type: application/json" \
  -H "X-CSRF-Token: <csrf-token>" \
  -d '{"query": "AI engineer jobs that mention LangChain in Jakarta Indonesia",
       "site": "linkedin.com",
       "count": 3}'
```

Response shape:

```json
{
  "answer": "Found 3 AI engineer job postings in Jakarta ...",
  "jobs": [
    {
      "title": "AI Engineer",
      "company": "ATI Business Group",
      "location": "Central Jakarta, Indonesia",
      "requirements": "Practical experience with LangGraph, LangChain, ...",
      "url": "https://www.linkedin.com/jobs/view/..."
    }
  ],
  "sources": [{ "title": "...", "url": "..." }]
}
```

## Authentication and Private Dashboard

The browser app is protected by email/password registration:

```mermaid
flowchart LR
    A["/login → register"] --> B["email verification<br/>6-digit code"] --> C["/"]
    D["/login → password"] --> C
```

Registration checks the email against the active `REGISTRATION_MODE` (`allowlist` — legacy, same as `open`; `invite` — anyone, an optional invite code is validated when supplied; `open` — no gate), stores only a PBKDF2 password hash, and requires a six-digit email verification code. Successful sign-in issues an HttpOnly session cookie. Only hashes of session and CSRF tokens are stored. The `/` page, `/dashboard`, `/api/search`, account routes, and all `/api/crm/*` routes require this session and continue enforcing access. Mutating routes also require `X-CSRF-Token`.

### Membership & community

`REGISTRATION_MODE` controls who can register:

- `allowlist` — legacy value, no longer gates registration or sessions (treated like `open`)
- `invite` — anyone; an invite code is optional but still validated when provided (created on the **Admin** page at `/admin`)
- `open` — anyone

`ADMIN_EMAILS` is a comma-separated list whose members always get `role=admin` and `membership_status=active`, and can open the dedicated **Admin** dashboard at `/admin`: invite-code creation/revocation, member list with activate/suspend, and the admin guide.

Per-user hourly rate limits guard the LLM endpoints: `SEARCH_RATE_LIMIT_PER_HOUR` (default 10), `MATCH_RATE_LIMIT_PER_HOUR` (20), `PARSE_RATE_LIMIT_PER_HOUR` (5). Limits are in-memory and reset on restart. Malformed values log a warning and fall back to the default rather than crashing the app.

Match reports accept 👍/👎 feedback (`POST /api/match/{job_posting_id}/feedback`), stored on the `match_reports` row for future score calibration.

### Member invite flow

1. **Admin creates a code** — sign in with an `ADMIN_EMAILS` address (auto-granted
   `role=admin`), open the **Admin** page → **New invite**, set max
   uses (1–100), optional expiry in days, and a note. The 8-char code is stored in
   `invite_codes`; copy it and send it to the member.

2. **Member registers** — `/login` → Register tab. The invite-code field is
   hidden; registration works without a code even when `REGISTRATION_MODE=invite`.
   If a code is supplied via the API anyway, it is validated (rejects
   unknown/revoked/expired/used-up codes and increments `used_count`), creates the
   user, and emails a 6-digit verification code (10-minute expiry).

3. **Verify and sign in** — entering the code marks the email verified, issues the
   session cookie, and lands them on `/`.

4. **Done** — new members get `membership_status=active` and full access
   immediately.

5. **Ongoing management** — Admin page → Members can **Suspend** (all API calls then
   return `403 "Your membership has been suspended"`) or re-activate. Revoking an
   invite only blocks future registrations; already-registered members are
   unaffected.


Open the CRM after signing in:

```text
/dashboard
```

The dashboard is organized into sidebar sections:

- **Overview** — stat cards, per-site performance table, rejection patterns, and upcoming reminders
- **Pipeline** — kanban board; drag a card between columns to change its status. Cards show match-score badges once scored; **Score matches** evaluates every un-/stale-scored job
- **Applications** — filterable table (status, company, site) with inline status changes and a Match column
- **Profile** — upload or paste a CV; the parsed profile is editable, versioned, and drives all match scores
- **Reminders** — pending follow-ups with due/overdue badges and one-click completion
- **Integrations** — optional Telegram account linking and disconnection
- **Admin** — dedicated `/admin` dashboard for `ADMIN_EMAILS` members: invite codes, member activate/suspend, and the admin guide

Application details open in a slide-over drawer with status changes, timestamped notes,
reminder scheduling, the profile match report, the structured evaluation, and the full
status history. Jobs can be added manually from the `+` modal or saved directly from web
search results. A light/dark theme toggle is included, and server-side logout revokes
the session.

**Matching.** A stored CV is parsed once into a structured profile (`user_profiles`,
versioned). Each score extracts hard constraints from the posting (cached in
`job_constraints`), runs deterministic deal-breaker checks (work authorization,
min-years, onsite-vs-location/relocation), then an LLM rubric produces skills/domain/
seniority components — the composite score and verdict (`strong` / `worth_applying` /
`stretch` / `skip`) are computed in code. Reports are cached per
`(user, posting, profile_version)` in `match_reports`, so repeat scoring of an
unchanged job costs no LLM calls; editing the profile bumps the version and marks
older scores stale.

Auth/account endpoints:

```text
GET  /api/health              # unauthenticated liveness/DB check for CI/CD and uptime monitors
GET  /api/auth/providers
POST /api/auth/register
POST /api/auth/verify-email
POST /api/auth/resend-verification
POST /api/auth/login
GET  /api/auth/me
POST /api/auth/logout
GET  /api/account/integrations
POST /api/account/telegram/link-code
POST /api/account/telegram/disconnect
```

Protected CRM endpoints:

```text
GET  /api/crm/me
GET  /api/crm/filters
GET  /api/crm/analytics
GET  /api/crm/applications?status=&company=&site=
POST /api/crm/applications
GET  /api/crm/applications/{id}
DELETE /api/crm/applications/{id}   # removes the application + its events, reminders, evaluation, and match data
POST /api/crm/applications/{id}/status
POST /api/crm/applications/{id}/notes
GET  /api/crm/applications/{id}/evaluation
POST /api/crm/applications/{id}/followups
GET  /api/crm/evaluations
GET  /api/crm/followups?status=pending|all
POST /api/crm/followups/{id}/done
```

Profile and match endpoints:

```text
GET  /api/profile
POST /api/profile/parse
POST /api/profile/parse-upload        # multipart file upload
POST /api/profile/reparse
PUT  /api/profile
GET  /api/match/scores
POST /api/match/posting               # score an arbitrary posting (upserts it)
GET  /api/crm/applications/{id}/match
POST /api/crm/applications/{id}/match
POST /api/match/{job_posting_id}/feedback   # 👍/👎 on a report
```

Admin endpoints:

```text
GET  /api/admin/members
POST /api/admin/members/{id}/status
GET  /api/admin/invites
POST /api/admin/invites
POST /api/admin/invites/{id}/revoke
```

Analytics are calculated from append-only `status_events`, so an application still counts as having reached an interview even if it is later rejected. Definitions:

- **Submitted** — an application has `applied` or progressed to recruiter/contact/interview/offer/rejected/withdrawn
- **Response** — recruiter contact, any interview, offer, or rejection
- **Interview conversion** — applications that reached an interview divided by submitted applications
- **Average response time** — days from `applied` to the first response event
- **Best-performing sites** — response, interview, offer, rejection, and conversion rates grouped by posting source
- **Rejection patterns** — rejection stage and source-site counts plus average days to rejection

## Telegram Bot

The FastAPI app exposes `POST /api/telegram/webhook`. Telegram sends updates to this endpoint; the endpoint validates a webhook secret, acknowledges Telegram immediately, and runs long searches in a background task.

Available commands:

| Command | Behavior | Access |
|---|---|---|
| `/start` | Welcome message and the sender's Telegram user ID | Public |
| `/help` | List commands dynamically | Public |
| `/link_telegram <code>` | Connect Telegram to the signed-in web account | Private chat only |
| `/rules` | Show community rules from `bot_content.json` | Private chat only |
| `/search <query>` | Run the AI job search | Authorized user, private chat only |
| `/save_job <url> [| title | company | location]` | Save a job to the sender's tracker | Authorized user, private chat only |
| `/applications [limit]` | List the sender's tracked applications | Authorized user, private chat only |
| `/application <id>` | Show details and status history | Authorized user, private chat only |
| `/status <id> <status> [note]` | Move an application through the pipeline | Authorized user, private chat only |
| `/note <id> <note>` | Add a timestamped note | Authorized user, private chat only |
| `/stats` | Show application counts by status | Authorized user, private chat only |
| `/analytics` | Show response, interview, timing, site, and rejection metrics | Authorized user, private chat only |
| `/evaluate <application-id>` | Generate/show a structured job evaluation | Authorized user, private chat only |
| `/followup <application-id> [days|date] [message]` | Schedule a follow-up reminder | Authorized user, private chat only |
| `/followups` | List pending follow-ups | Authorized user, private chat only |
| `/followup_done <id>` | Mark a follow-up done | Authorized user, private chat only |

Only `/start` and `/help` are usable in group chats. Every other command is rejected outside a private chat. Restricted commands allow either a `TELEGRAM_ALLOWED_USERS` ID or a Telegram account linked to a web user.

### Application CRM and workflow

The CRM uses an internal `users` record as the identity boundary. A user may be created by web registration without Telegram, by an authorized Telegram command without a web account, or by linking a Telegram account to a web session. Job postings are deduplicated by canonical URL, while each user has separate application records, evaluations, follow-ups, and append-only status history.

After `/search`, each result is stored as a job posting and sent as a separate Telegram message with **Save** and **Evaluate** inline buttons. Evaluation reports are stored per user and contain a score, decision, legitimacy assessment, matched/missing requirements, risks, and next steps. Evaluating an already tracked application moves it from `saved` to `evaluated`.

Examples:

```text
/save_job https://example.com/jobs/ai-engineer
/save_job https://example.com/jobs/ai-engineer | AI Engineer | Example Corp | Jakarta
/applications
/application 1
/evaluate 1
/status 1 applied Submitted through the company portal
/note 1 Recruiter asked for availability next week
/followup 1 tomorrow Check recruiter response
/followups
/followup_done 1
/stats
/analytics
/link_telegram A7K4-Q9M2
```

Supported statuses:

```text
saved, evaluated, applied, recruiter_contact, hr_interview,
technical_interview, offer, rejected, withdrawn, archived
```

Short aliases such as `interview`, `hr`, `recruiter`, and `tech` are normalized to the corresponding full statuses.

Status changes automatically create default follow-ups: `applied` after 7 days, `recruiter_contact` after 3 days, interview stages after 2 days, and `offer` after 1 day. Manual reminders support day counts, `tomorrow`, or ISO dates.

Telegram integration is optional. In the dashboard's **Integrations** card, **Connect Telegram** creates a one-time, hashed link code. The user can open the generated `https://t.me/<bot>?start=link_<code>` deep link or send `/link_telegram <code>` privately. If one side already has CRM records and the other does not, the account is merged into the profile that owns the CRM records; if both sides have records, linking is rejected instead of silently merging data.

Restricted bot commands are private-chat-only and allow either configured Telegram IDs or linked web users. For deployment, make sure the service user can write to `CRM_DATABASE_PATH` or the default `data/` directory, configure `PUBLIC_BASE_URL` for redirects and cookie paths, and include the SQLite file in server backups if the tracker matters.

### BotFather setup

1. Open [@BotFather](https://t.me/BotFather) and run `/newbot`.
2. Copy the bot token into `TELEGRAM_BOT_TOKEN` in `.env`.
3. Optionally run `/setcommands` and provide:

   ```text
   start - Start the bot
   help - Show available commands
   rules - Show community rules
   search - Search job postings
   save_job - Save a job to your tracker
   applications - List tracked applications
   application - Show application details
   status - Update application status
   note - Add an application note
   stats - Show application statistics
   analytics - Show application analytics
   evaluate - Evaluate a tracked application
   followup - Schedule a follow-up reminder
   followups - List pending follow-ups
   followup_done - Mark a follow-up done
   link_telegram - Connect Telegram to your web account
   ```

### Configure the webhook

The application must be reachable through HTTPS, for example through an nginx reverse proxy. After deploying and restarting FastAPI, configure Telegram with:

```bash
uv run python telegram_setup.py set \
  --url https://lab.modest.id/job-hunt/api/telegram/webhook
```

Inspect webhook status:

```bash
uv run python telegram_setup.py info
```

Remove the webhook if needed:

```bash
uv run python telegram_setup.py delete
```

Do not run a polling bot and webhook for the same token at the same time. Community rules can be edited in `bot_content.json`; restart the FastAPI service after editing them.

## Deploying

Production runs behind nginx at `https://lab.modest.id/job-hunt` — the nginx
location block strips the `/job-hunt` prefix while uvicorn runs with
`--root-path /job-hunt`, and `PUBLIC_BASE_URL` covers redirects and cookie
paths. Ready-to-copy configs live in `deploy/`. All commands run as root on
the server.

### First deploy

1. **Clone and install** — adjust the path if the app should live elsewhere
   (update `WorkingDirectory` in `deploy/job-hunt.service` to match):

   ```bash
   git clone https://github.com/denisantana/langchain-project /root/langchain-project
   cd /root/langchain-project
   uv sync          # install uv first if missing: curl -LsSf https://astral.sh/uv/install.sh | sh
   ```

2. **Configure `.env`** — copy your local `.env` (it's gitignored) and set the
   production values:

   ```bash
   PUBLIC_BASE_URL=https://lab.modest.id/job-hunt
   AUTH_DEV_SHOW_CODES=false
   # fill in TAVILY_API_KEY, OPENROUTER_API_KEY, SMTP_*, TELEGRAM_*, ADMIN_EMAILS
   ```

3. **Install and start the service** — check `which uv` matches the
   `ExecStart` path in `deploy/job-hunt.service` (`/root/.local/bin/uv`),
   then:

   ```bash
   cp deploy/job-hunt.service /etc/systemd/system/
   systemctl daemon-reload
   systemctl enable --now job-hunt
   systemctl status job-hunt          # expect: active (running)
   curl -s http://127.0.0.1:9001/api/auth/providers
   ```

4. **Wire up nginx** — copy the location block, then test and reload:

   ```bash
   cp deploy/nginx.conf /etc/nginx/conf.d/job-hunt.conf
   nginx -t && systemctl reload nginx
   ```

5. **Issue the TLS cert** — certbot edits the `lab.modest.id` server block
   with `listen 443 ssl` (port 80 must be reachable for the HTTP challenge):

   ```bash
   apt update && apt install -y certbot python3-certbot-nginx  # if not installed
   certbot --nginx -d lab.modest.id
   certbot renew --dry-run   # verify auto-renewal works
   ```

   Manual alternative: `certbot certonly --nginx -d lab.modest.id`, then point
   `ssl_certificate`/`ssl_certificate_key` at
   `/etc/letsencrypt/live/lab.modest.id/`.

6. **Verify end to end**:

   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://lab.modest.id/job-hunt/login   # expect: 200
   ```

   Open `https://lab.modest.id/job-hunt` in a browser, register, and confirm
   the session survives a redirect to `/login` and back.

7. **Point Telegram at the new host** (skip if the bot isn't used):

   ```bash
   uv run python telegram_setup.py set \
     --url https://lab.modest.id/job-hunt/api/telegram/webhook
   uv run python telegram_setup.py info   # confirm pending_update_count = 0
   ```

### Redeploy

```bash
cd /root/langchain-project
git pull && uv sync
systemctl restart job-hunt
journalctl -u job-hunt -f     # watch the boot logs, Ctrl-C to exit
```

`.env` is not in git, so pulls never overwrite it — restart the service after
editing it. SQLite (`data/app.db`) persists across restarts; include it in
server backups.

### CI/CD

Two GitHub Actions workflows live in `.github/workflows/`:

```mermaid
flowchart LR
    A[push / PR] --> B[ci.yml]
    B --> B1["black + isort"]
    B --> B2["compileall + node --check"]
    B --> B3["boot smoke: import app"]
    C[push to main] --> D[deploy.yml]
    D --> D1["SSH to server"]
    D1 --> D2["git reset --hard origin/main"]
    D2 --> D3["backup data/app.db + uv sync"]
    D3 --> D4["systemctl restart job-hunt"]
    D4 --> D5{"GET /api/health ok?<br/>+ commit SHA matches?"}
    D5 -- yes --> E[done]
    D5 -- no --> F["rollback: reset --hard PREV<br/>uv sync + restart<br/>re-check /api/health"]
```

- **`ci.yml`** — runs on every push and PR: `uv sync --locked`, `black --check`,
  `isort --check-only`, `compileall`, `node --check` on `static/*.js`,
  `uv lock --check`, and a boot smoke test.
- **`deploy.yml`** — runs on every push to `main` (and manually via
  *Actions → deploy → Run workflow*): SSHs to the server as root, fast-forwards
  to `origin/main`, backs up `data/app.db`, `uv sync`, restarts `job-hunt`,
  then verifies `GET /api/health` (retrying while the app boots) and that the
  reported `commit` matches the deployed SHA. **Any failure rolls back** to the
  previous commit, restarts, and re-checks the health endpoint before failing
  the run.
- **`GET /api/health`** — unauthenticated endpoint returning
  `{"status": "ok", "commit": "<short-sha>"}`; 503 if SQLite is unreachable.
  Also useful for uptime monitors. `APP_COMMIT` overrides the SHA detection.

Required repo secrets (*Settings → Secrets and variables → Actions*):

| Secret | Value |
|---|---|
| `DEPLOY_HOST` | Server IP or hostname |
| `DEPLOY_SSH_KEY` | Private key whose public half is in `/root/.ssh/authorized_keys` |

```bash
# generate the deploy keypair locally, then authorize it on the server
ssh-keygen -t ed25519 -f ~/.ssh/job-hunt-deploy
ssh-copy-id -i ~/.ssh/job-hunt-deploy.pub root@<server>
```

The server's git remote needs read access to the repo — for a private repo add
a **Deploy Key** (read-only) under repo *Settings → Deploy keys*, and confirm
`cd /root/langchain-project && git fetch` works on the server.


### Rollback

```bash
cd /root/langchain-project
git log --oneline -5          # find the last good commit
git checkout <commit>
uv sync && systemctl restart job-hunt
# when fixed, return to latest: git checkout main && uv sync && systemctl restart job-hunt
```

## How It Works

```mermaid
flowchart TD
    Q["User query<br/>(web / CLI / Telegram)"] --> A["create_agent(llm,<br/>tools=[TavilySearch],<br/>response_format=AgentResponse)"]
    A -->|"LLM calls tool"| T["tavily_search(query,<br/>include_domains=[site],<br/>include_raw_content)"]
    T --> R["Real search results<br/>+ page content"]
    R --> S["LLM emits AgentResponse<br/>answer + jobs + sources"]
    S --> O["Validated Pydantic output"]
```

- `tools=[TavilySearch(max_results=count*2, include_domains=[site], include_raw_content="markdown")]` — built per request so the site/count options apply; raw page content lets the agent detect postings that are no longer accepting applications and skip them
- The search prompt instructs the agent to return only postings still accepting applications (checking fetched page content, not just snippets) and to search again when a result turns out closed
- `run_job_search` caches responses in `_search_cache` keyed on `(query.lower, site.lower, count)` for 30 min — the cache is process-global (shared across users) and clears on restart. After the agent returns, `apply_liveness_checks` verifies each posting: LinkedIn URLs are checked against the guest `jobs-guest/jobs/api/jobPosting/{id}` endpoint (404 or `closed-job` figure → closed), other sites via GET + closed-marker strings. Closed verdicts cache permanently, open/uncertain for 6h. Results set `JobPosting.closed`, which the UI badges; `LIVENESS_CHECK=0` disables the check.
- `response_format=AgentResponse` uses the default `ToolStrategy`: the model "calls" the schema as a tool to produce validated structured output
- LLM requests go through `ChatOpenAI` pointed at `https://openrouter.ai/api/v1`, with a `models` fallback list so free-tier rate limits auto-failover
- `temperature=0`, `max_tokens=4096` for deterministic, non-truncated output

### Switching models / providers

- **Other OpenRouter model**: change the `model=` slug in `agent_service.py` / `main.py`. Find free tool-capable models with:
  ```bash
  curl -s https://openrouter.ai/api/v1/models | jq -r \
    '.data[] | select(.id | endswith(":free")) | select(.supported_parameters | index("tools")) | .id'
  ```
- **Local Ollama**: replace `ChatOpenAI` with `ChatOllama(model="qwen3:4b")` (remove `base_url`/`api_key`). Note: small local models may skip tool calls or produce malformed structured output.

## Credits

- **LangChain / LangGraph** — agent framework and docs
- **Tavily** — web search API
- **OpenRouter** — LLM gateway providing the free models used here
- **FastAPI / Uvicorn / Pydantic** — web backend and schemas

