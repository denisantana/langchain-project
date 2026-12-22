# Project notes

## Run

- Dev server: `uv run fastapi dev` (finds the app via `[tool.fastapi] entrypoint`
  in `pyproject.toml`), or explicitly `uv run python -m uvicorn app:app --port 9001 --reload`.
- Requires Python 3.14 (`uv sync` first). `.env` supplies API keys and auth config.
- **Never run `git add`, `git commit`, or `git push` — the user stages, commits,
  and pushes themselves.**

## Agent skills

- Official library skills live in `.agents/skills/` as symlinks into `.venv`
  (managed by `uvx library-skills`; currently: `fastapi`). Commit the symlinks;
  they resolve after `uv sync`. Re-run `uvx library-skills` to add/remove skills
  when dependencies change.

## Frontend (Tailwind + TypeScript, build-time only)

- UI is static HTML + compiled assets. Two build steps, both committed:
  - **JS**: sources in `src/*.ts` → esbuild → `static/*.js` (`npm run build:js`,
    `npm run watch:js`). Compiled per-file as classic scripts (NOT bundled/ESM) —
    `app.ts` exposes a global `App` const other scripts rely on.
  - **CSS**: `styles/input.css` → `static/app.css` (`npm run build:css`).
- Sources are fully typed under `strict: true` (Phase 1 of the TS migration is
  done). Each page script is wrapped in an IIFE so its top-level names don't
  leak into the shared global scope; `app.ts` is the only file that defines a
  global (`const App: AppApi`).
- `src/types/global.d.ts` declares `AppApi`, `SearchJob`, `ToastType`, and the
  `Window._lastJobs` global used by `index.ts`.
- After editing classes/tokens or `src/*.ts`: `npm run build:js && npm run build:css`.
- Node is build-time only; production serves committed output — no build on deploy.
- CI fails if committed `static/` output doesn't match a fresh build.

## Verify

- Format/compile: `uv run black --check app.py auth_service.py crm_service.py telegram_webhook.py && uv run isort --check-only . && uv run python -m compileall -q .`
  (`black --check .` currently flags pre-existing `main.py` — leave it unless asked.)
- JS: `npm run build:js && npm run typecheck && node --check static/*.js`
- Lockfile: `uv lock --check`
- Auth smoke: run uvicorn with `AUTH_DEV_SHOW_CODES=true SMTP_HOST=` to get
  `dev_verification_code` in register responses for end-to-end login tests.
