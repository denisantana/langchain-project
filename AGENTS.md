# Project notes

## Run

- Dev server: `uv run python -m uvicorn app:app --port 9001 --reload`
- Requires Python 3.14 (`uv sync` first). `.env` supplies API keys and auth config.
- **Never run `git add`, `git commit`, or `git push` — the user stages, commits,
  and pushes themselves.**

## Frontend (Tailwind, build-time only)

- UI is static HTML + `static/*.js`; styling is Tailwind v4 compiled into committed
  `static/app.css`. Source tokens/components live in `styles/input.css`.
- After editing classes/tokens: `npm install` (once) then `npm run build:css`.
- Node is build-time only; production just serves the committed CSS — no build on deploy.

## Verify

- Format/compile: `uv run black --check app.py auth_service.py crm_service.py telegram_webhook.py && uv run isort --check-only . && uv run python -m compileall -q .`
  (`black --check .` currently flags pre-existing `main.py` — leave it unless asked.)
- JS: `node --check static/app.js static/login.js static/index.js static/dashboard.js`
- Lockfile: `uv lock --check`
- Auth smoke: run uvicorn with `AUTH_DEV_SHOW_CODES=true SMTP_HOST=` to get
  `dev_verification_code` in register responses for end-to-end login tests.
