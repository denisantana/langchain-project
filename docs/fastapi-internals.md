# How this FastAPI app works behind the scenes

A knowledge-base note on the request lifecycle, auth model, and runtime
architecture of `app.py` — written for future reference.

## 1. The request path (outside → in)

```
browser ──HTTPS──▶ nginx (lab.modest.id/job-hunt/*)
                   └── strips /job-hunt, sets root_path
                          │
                          ▼ HTTP on 127.0.0.1:9001
                   uvicorn (ASGI server, systemd "job-hunt")
                          │
                          ▼
                   app:app — the FastAPI instance
```

Uvicorn is the ASGI server — it accepts HTTP, builds a `scope` dict (method,
path, headers, `root_path`), and hands it to the `app` object. FastAPI turns
that into a `Request`, matches a route, runs dependencies, calls the handler,
and serializes the return value into a response.

## 2. What happens at import time (`uvicorn app:app`)

When Python imports `app.py`, everything at module level executes **once**:

- `app = FastAPI(title="Job Hunt", lifespan=lifespan)` — creates the app.
  Every `@app.get`/`@app.post` decorator below it registers a route into the
  app's route table — the 53 routes exist because decorators ran at import,
  not at first request.
- `app.mount("/static", StaticFiles(...))` — mounts a mini sub-app that serves
  files; a request to `/static/app.js` never reaches the route table.
- `app.include_router(telegram_router)` — merges the Telegram bot routes
  (e.g. `/telegram/webhook`) into the same route table.
- Module-level constants in services (DB path, model lists) initialize.

By the time uvicorn calls `app(scope, receive, send)`, the entire
URL → function map already exists.

## 3. Lifespan — the background worker

```python
async def lifespan(app: FastAPI):
    reminder_task = asyncio.create_task(followup_reminder_loop())
    yield
    finally:
        reminder_task.cancel()
```

Before serving, FastAPI runs the code before `yield`: it spawns an asyncio
task that polls `data/app.db` every `FOLLOWUP_CHECK_SECONDS` (default 300s)
for due follow-ups and pushes them to Telegram. It lives for the whole
process; on shutdown it's cancelled cleanly. That's how reminders fire with
no requests happening.

## 4. A request's actual lifecycle — `GET /dashboard`

1. **Middleware**: `no_store_caching` wraps every request — adds
   `Cache-Control: no-cache` on the way out.
2. **Route match**: `GET /dashboard` → `dashboard()` function.
3. **Dependency injection**: FastAPI inspects the signature —
   `user: PageSessionUser` resolves to `Depends(page_session)`, called with
   the same `Request`:
   - `page_session` → `web_session` → reads cookie
     `ai_job_search_session` → `authenticate_web_session` hashes the token
     and looks it up in SQLite (`web_sessions` table) → returns the user dict
   - No session → `page_session` catches the 401 and re-raises a
     **303 redirect to `/login`** — the server-side gate
4. **Endpoint runs**: `FileResponse(PAGES_DIR / "dashboard.html")` — FastAPI
   streams the file with proper `Content-Type`.
5. Response passes back through middleware → uvicorn → nginx → browser.

## 5. Why endpoints are `def`, not `async def`

FastAPI runs:

- `async def` endpoints **on the event loop** — must never block (no sync DB
  calls, no LangChain loops)
- `def` endpoints **in a threadpool** — blocking is fine; requests run
  concurrently on worker threads

`def search(...)` calls `run_job_search` — a 30–60s LangChain agent loop
hitting Tavily + OpenRouter. As `def` it blocks a worker thread while other
requests proceed. As `async` it would freeze the entire server. Blocking
work inside a genuinely-async handler belongs in `asyncio.to_thread`
(the fix applied to `profile_parse_upload`).

## 6. Auth mechanics — cookie session + double-submit CSRF

Two cookies set at login:

- `ai_job_search_session` — **HttpOnly** random token; the server stores
  only its *hash* + user_id + expiry in SQLite
- `ai_job_search_csrf` — **readable by JS**; the frontend copies it into the
  `X-CSRF-Token` header on every mutation

Dependency chain in strictness order:

```
web_session        → valid session cookie? (any request)
csrf_web_session   → + X-CSRF-Token matches the session's stored hash (mutations)
admin_web_session  → + role == "admin"
page_session       → web_session, but 303→/login instead of 401 (for HTML pages)
```

The CSRF trick: a cross-site attacker can force the browser to *send*
cookies, but cannot *read* the CSRF cookie to copy it into a header — so
cookie + header matching proves the request came from the app's own JS.

## 7. The `/job-hunt` subpath trick

nginx serves the app under `lab.modest.id/job-hunt` but forwards to uvicorn
as `/` — the original prefix lives in `request.scope["root_path"]`.
`app_root_path()` reads that (or falls back to `PUBLIC_BASE_URL`), and it's
used everywhere a URL is generated: cookie `path=`, login redirects, and
`App.setBasePath()` in JS. That's why the whole app is relocatable — it never
assumes it lives at `/`.

## 8. The interesting endpoint — `POST /api/search`

`run_job_search` builds a LangChain agent: OpenRouter chat model → tools
(Tavily web search/fetch) → the agent loops (think → call tool → observe →
repeat) → structured output (job list + answer) → JSON to the browser →
`index.js` renders cards. The `extra_body.models` fallback chain and the
`OPENROUTER_MODELS` env var form the hot-swappable model layer.

## Mental model in one line

FastAPI is a route table + dependency resolver + serializer sitting between
uvicorn and plain Python functions — everything else (auth, CSRF, threadpool,
subpath) is just functions it calls for you before the handler.
