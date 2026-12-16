import asyncio
import base64
import hashlib
import json
import logging
import os
import secrets
import time
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import httpx
import jwt
from fastapi import (
    Depends,
    FastAPI,
    File,
    HTTPException,
    Request,
    UploadFile,
)
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from jwt import PyJWKClient
from pydantic import BaseModel, Field

from agent_service import SEARCH_MAX_POSTINGS, run_job_search
from analytics_service import crm_analytics
from auth_service import (
    AuthError,
    account_integrations,
    authenticate_web_session,
    consume_oauth_state,
    create_oauth_state,
    create_telegram_link_code,
    create_web_session,
    csrf_matches,
    disconnect_telegram,
    ensure_oauth_user,
    password_login,
    refresh_csrf_token,
    register_password_user,
    registration_mode,
    resend_verification_code,
    revoke_web_session,
    session_ttl_seconds,
    verify_email_code,
)
from crm_service import (
    CRMError,
    add_application_note,
    application_detail,
    application_filter_options,
    application_stats,
    change_application_status,
    complete_follow_up,
    create_follow_up,
    delete_application,
    evaluation_for_application,
    get_application,
    list_applications,
    list_evaluations,
    list_follow_ups,
    list_invite_codes,
    list_members,
    parse_due_at,
    save_job_for_user,
    schedule_status_follow_up,
    set_match_feedback,
    set_membership_status,
    create_invite_code,
    revoke_invite_code,
    upsert_job_posting,
)
from match_service import (
    UserProfile,
    evaluate_match,
    extract_cv_text,
    get_profile,
    match_for_application,
    match_report_for_posting,
    match_scores,
    parse_cv_to_profile,
    save_profile,
)
from telegram_webhook import followup_reminder_loop
from telegram_webhook import router as telegram_router

BASE_DIR = Path(__file__).resolve().parent
GOOGLE_AUTHORIZATION_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token"
GOOGLE_JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs"
SESSION_COOKIE_NAME = "ai_job_search_session"
CSRF_COOKIE_NAME = "ai_job_search_csrf"
OAUTH_STATE_COOKIE_NAME = "ai_job_search_oauth_state"
_google_jwks_client = None

logger = logging.getLogger(__name__)


class SearchRequest(BaseModel):
    query: str
    site: str = "linkedin.com"
    count: int = Field(default=3, ge=1, le=SEARCH_MAX_POSTINGS)


class StatusUpdateRequest(BaseModel):
    status: str
    note: str = ""


class JobSaveRequest(BaseModel):
    url: str
    title: str = ""
    company: str = ""
    location: str = ""
    requirements: str = ""


class NoteRequest(BaseModel):
    note: str


class FollowUpRequest(BaseModel):
    due_at: str
    kind: str = "general"
    message: str = ""


class PasswordRegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=1, max_length=256)
    display_name: str = ""
    invite_code: str = ""


class InviteCreateRequest(BaseModel):
    max_uses: int = Field(default=1, ge=1, le=100)
    expires_in_days: int | None = Field(default=None, ge=1, le=365)
    note: str = ""


class MemberStatusRequest(BaseModel):
    status: str


class MatchFeedbackRequest(BaseModel):
    feedback: str | None = None


class PasswordLoginRequest(BaseModel):
    email: str
    password: str = Field(min_length=1, max_length=256)


class VerifyEmailRequest(BaseModel):
    email: str
    code: str = Field(min_length=6, max_length=6)


class ResendVerificationRequest(BaseModel):
    email: str


class ProfileParseRequest(BaseModel):
    cv_text: str = Field(min_length=50, max_length=25000)


class ProfileSaveRequest(BaseModel):
    profile: dict
    cv_text: str | None = Field(default=None, max_length=25000)


class MatchPostingRequest(BaseModel):
    url: str
    title: str = ""
    company: str = ""
    location: str = ""
    requirements: str = ""


@asynccontextmanager
async def lifespan(app: FastAPI):
    reminder_task = asyncio.create_task(followup_reminder_loop())
    try:
        yield
    finally:
        reminder_task.cancel()
        with suppress(asyncio.CancelledError):
            await reminder_task


app = FastAPI(title="Job Hunt", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=BASE_DIR / "static"), name="static")
app.include_router(telegram_router)


@app.middleware("http")
async def no_store_caching(request: Request, call_next):
    response = await call_next(request)
    if "cache-control" not in response.headers:
        response.headers["Cache-Control"] = "no-cache"
    return response


def app_root_path(request: Request) -> str:
    root_path = request.scope.get("root_path", "").rstrip("/")
    if root_path:
        return root_path

    configured = os.getenv("PUBLIC_BASE_URL", "").strip()
    return urlsplit(configured).path.rstrip("/") if configured else ""


def cookie_path(request: Request) -> str:
    return app_root_path(request) or "/"


def oauth_cookie_path(request: Request) -> str:
    return f"{app_root_path(request)}/api/auth" or "/api/auth"


def request_base_url(request: Request) -> str:
    configured = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if configured:
        return configured

    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    host = request.headers.get(
        "x-forwarded-host",
        request.headers.get("host", request.url.netloc),
    )
    return (
        f"{proto.split(',', 1)[0].strip()}://"
        f"{host.split(',', 1)[0].strip()}{app_root_path(request)}"
    )


def oauth_redirect_uri(request: Request) -> str:
    configured = os.getenv("OAUTH_REDIRECT_URI", "").strip()
    return configured or f"{request_base_url(request)}/api/auth/google/callback"


def cookie_is_secure(request: Request) -> bool:
    configured = os.getenv("SESSION_COOKIE_SECURE", "auto").strip().lower()
    if configured in {"true", "1", "yes", "on"}:
        return True
    if configured in {"false", "0", "no", "off"}:
        return False

    public_scheme = urlsplit(os.getenv("PUBLIC_BASE_URL", "").strip()).scheme
    if public_scheme:
        return public_scheme == "https"
    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    return proto.split(",", 1)[0].strip() == "https"


def set_auth_cookies(
    response,
    request: Request,
    session_token: str,
    csrf_token: str,
):
    common = {
        "path": cookie_path(request),
        "secure": cookie_is_secure(request),
        "samesite": "lax",
        "max_age": session_ttl_seconds(),
    }
    response.set_cookie(
        SESSION_COOKIE_NAME,
        session_token,
        httponly=True,
        **common,
    )
    response.set_cookie(
        CSRF_COOKIE_NAME,
        csrf_token,
        httponly=False,
        **common,
    )


def clear_auth_cookies(response, request: Request):
    path = cookie_path(request)
    oauth_path = oauth_cookie_path(request)
    response.delete_cookie(SESSION_COOKIE_NAME, path=path)
    response.delete_cookie(CSRF_COOKIE_NAME, path=path)
    response.delete_cookie(OAUTH_STATE_COOKIE_NAME, path=oauth_path)


def web_session(request: Request) -> dict:
    session_user = authenticate_web_session(
        request.cookies.get(SESSION_COOKIE_NAME, "")
    )
    if not session_user:
        raise HTTPException(status_code=401, detail="Login required")
    if (
        session_user.get("membership_status") == "suspended"
        and request.url.path.startswith("/api/")
        and not request.url.path.startswith("/api/auth")
    ):
        raise HTTPException(
            status_code=403, detail="Your membership has been suspended."
        )
    return session_user


def csrf_web_session(request: Request) -> dict:
    session_user = web_session(request)
    if request.method in {"POST", "PUT", "PATCH", "DELETE"} and not csrf_matches(
        session_user, request.headers.get("x-csrf-token", "")
    ):
        raise HTTPException(status_code=403, detail="Invalid CSRF token")
    return session_user


def admin_web_session(request: Request) -> dict:
    session_user = csrf_web_session(request)
    if session_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="Admin access required")
    return session_user


def page_session(request: Request) -> dict:
    try:
        session_user = web_session(request)
    except HTTPException:
        login_url = f"{app_root_path(request)}/login"
        raise HTTPException(
            status_code=303,
            detail="Login required",
            headers={"Location": login_url},
        )
    return session_user


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "").strip() or default)
    except ValueError:
        logger.warning("Ignoring malformed env var %s=%r", name, os.getenv(name))
        return default


_RATE_LIMITS = {
    "search": _env_int("SEARCH_RATE_LIMIT_PER_HOUR", 10),
    "match": _env_int("MATCH_RATE_LIMIT_PER_HOUR", 20),
    "parse": _env_int("PARSE_RATE_LIMIT_PER_HOUR", 5),
}
_rate_hits: dict[tuple[int, str], list[float]] = {}


def rate_limit(user_id: int, bucket: str):
    now = time.time()
    key = (user_id, bucket)
    hits = [t for t in _rate_hits.get(key, []) if now - t < 3600]
    if len(hits) >= _RATE_LIMITS[bucket]:
        raise HTTPException(
            status_code=429,
            detail="Rate limit reached for this hour. Try again later.",
        )
    hits.append(now)
    _rate_hits[key] = hits


def google_configuration() -> tuple[str, str]:
    return (
        os.getenv("GOOGLE_CLIENT_ID", "").strip(),
        os.getenv("GOOGLE_CLIENT_SECRET", "").strip(),
    )


def google_jwks_client() -> PyJWKClient:
    global _google_jwks_client
    if _google_jwks_client is None:
        _google_jwks_client = PyJWKClient(GOOGLE_JWKS_URL)
    return _google_jwks_client


def verify_google_id_token(id_token: str, expected_nonce: str) -> dict:
    client_id, _ = google_configuration()
    signing_key = google_jwks_client().get_signing_key_from_jwt(id_token).key
    claims = jwt.decode(
        id_token,
        signing_key,
        algorithms=["RS256"],
        audience=client_id,
        options={"verify_iss": False},
    )
    if claims.get("iss") not in {"accounts.google.com", "https://accounts.google.com"}:
        raise AuthError("Invalid Google token issuer.")
    if claims.get("nonce") != expected_nonce:
        raise AuthError("Invalid Google sign-in nonce.")
    return claims


def oauth_error_redirect(request: Request, error: str) -> RedirectResponse:
    location = f"{app_root_path(request)}/login?error={error}"
    response = RedirectResponse(location, status_code=303)
    response.delete_cookie(
        OAUTH_STATE_COOKIE_NAME,
        path=oauth_cookie_path(request),
    )
    return response


def public_auth_request(request: Request):
    if request.headers.get("x-requested-with") != "fetch":
        raise HTTPException(status_code=403, detail="Invalid auth request")


def auth_error_response(exc: AuthError) -> HTTPException:
    status = 401 if str(exc) == "Invalid email or password." else 400
    return HTTPException(status_code=status, detail=str(exc))


def session_response(request: Request, user: dict) -> JSONResponse:
    session_token, csrf_token, _ = create_web_session(user["id"])
    redirect_to = f"{app_root_path(request)}/" if app_root_path(request) else "/"
    response = JSONResponse({"ok": True, "redirect": redirect_to})
    set_auth_cookies(response, request, session_token, csrf_token)
    return response


@app.get("/login")
def login_page():
    return FileResponse(BASE_DIR / "login.html")


@app.get("/api/auth/providers")
def auth_providers():
    client_id, client_secret = google_configuration()
    return {
        "password": True,
        "google": bool(client_id and client_secret),
        "registration_mode": registration_mode(),
    }


@app.post("/api/auth/register")
def password_register(
    request: Request,
    payload: PasswordRegisterRequest,
):
    public_auth_request(request)
    try:
        return register_password_user(
            payload.email,
            payload.password,
            payload.display_name,
            invite_code=payload.invite_code,
        )
    except AuthError as exc:
        raise auth_error_response(exc) from exc


@app.post("/api/auth/verify-email")
def password_verify_email(
    request: Request,
    payload: VerifyEmailRequest,
):
    public_auth_request(request)
    try:
        user = verify_email_code(payload.email, payload.code)
    except AuthError as exc:
        raise auth_error_response(exc) from exc
    return session_response(request, user)


@app.post("/api/auth/resend-verification")
def password_resend_verification(
    request: Request,
    payload: ResendVerificationRequest,
):
    public_auth_request(request)
    try:
        return resend_verification_code(payload.email)
    except AuthError as exc:
        raise auth_error_response(exc) from exc


@app.post("/api/auth/login")
def password_login_route(
    request: Request,
    payload: PasswordLoginRequest,
):
    public_auth_request(request)
    try:
        user = password_login(payload.email, payload.password)
    except AuthError as exc:
        raise auth_error_response(exc) from exc
    return session_response(request, user)


@app.get("/api/auth/google")
def google_login(request: Request):
    client_id, client_secret = google_configuration()
    if not client_id or not client_secret:
        raise HTTPException(status_code=503, detail="Google login is not configured")

    state = secrets.token_urlsafe(32)
    nonce = secrets.token_urlsafe(24)
    code_verifier = secrets.token_urlsafe(64)
    code_challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(code_verifier.encode()).digest())
        .decode()
        .rstrip("=")
    )
    create_oauth_state(state, code_verifier, nonce)

    query = urlencode(
        {
            "client_id": client_id,
            "redirect_uri": oauth_redirect_uri(request),
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "nonce": nonce,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
    )
    response = RedirectResponse(
        f"{GOOGLE_AUTHORIZATION_ENDPOINT}?{query}", status_code=303
    )
    response.set_cookie(
        OAUTH_STATE_COOKIE_NAME,
        state,
        path=oauth_cookie_path(request),
        secure=cookie_is_secure(request),
        httponly=True,
        samesite="lax",
        max_age=600,
    )
    return response


@app.get("/api/auth/google/callback")
async def google_callback(
    request: Request,
    code: str = "",
    state: str = "",
    error: str = "",
):
    if error:
        return oauth_error_redirect(request, "google_denied")
    if not code or not state:
        return oauth_error_redirect(request, "oauth_invalid")
    if request.cookies.get(OAUTH_STATE_COOKIE_NAME) != state:
        return oauth_error_redirect(request, "oauth_state")

    try:
        oauth_state = consume_oauth_state(state)
        client_id, client_secret = google_configuration()
        async with httpx.AsyncClient(timeout=30) as client:
            token_response = await client.post(
                GOOGLE_TOKEN_ENDPOINT,
                data={
                    "client_id": client_id,
                    "client_secret": client_secret,
                    "code": code,
                    "code_verifier": oauth_state["code_verifier"],
                    "grant_type": "authorization_code",
                    "redirect_uri": oauth_redirect_uri(request),
                },
            )
        if token_response.status_code >= 400:
            logger.warning(
                "Google token exchange failed with HTTP %s",
                token_response.status_code,
            )
            return oauth_error_redirect(request, "oauth_exchange")

        id_token = token_response.json().get("id_token", "")
        claims = await asyncio.to_thread(
            verify_google_id_token,
            id_token,
            oauth_state["nonce"],
        )
        email = claims.get("email", "").strip().lower()
        if not email or not claims.get("email_verified"):
            raise AuthError("Google did not provide a verified email address.")

        user = ensure_oauth_user(
            "google",
            claims["sub"],
            email=email,
            display_name=claims.get("name", "") or email,
        )
        session_token, csrf_token, _ = create_web_session(user["id"])
    except AuthError, httpx.HTTPError, jwt.PyJWTError, KeyError:
        logger.exception("Google OAuth callback failed")
        return oauth_error_redirect(request, "access_denied")

    root_path = app_root_path(request)
    response = RedirectResponse(f"{root_path}/" if root_path else "/", status_code=303)
    set_auth_cookies(response, request, session_token, csrf_token)
    response.delete_cookie(
        OAUTH_STATE_COOKIE_NAME,
        path=oauth_cookie_path(request),
    )
    return response


@app.get("/api/auth/me")
def auth_me(request: Request, user: dict = Depends(web_session)):
    csrf_token = request.cookies.get(CSRF_COOKIE_NAME, "")
    payload = {
        "id": user["id"],
        "telegram_user_id": user["telegram_user_id"],
        "telegram_username": user["telegram_username"],
        "display_name": user["display_name"],
        "email": user["email"],
        "role": user["role"],
        "membership_status": user.get("membership_status") or "active",
        "max_postings": SEARCH_MAX_POSTINGS,
    }
    refreshed_csrf = ""
    if not csrf_matches(user, csrf_token):
        refreshed_csrf = refresh_csrf_token(user["session_id"])
        csrf_token = refreshed_csrf
    payload["csrf_token"] = csrf_token
    response = JSONResponse(payload)
    if refreshed_csrf:
        response.set_cookie(
            CSRF_COOKIE_NAME,
            csrf_token,
            path=cookie_path(request),
            secure=cookie_is_secure(request),
            httponly=False,
            samesite="lax",
            max_age=session_ttl_seconds(),
        )
    return response


@app.post("/api/auth/logout")
def logout(request: Request, user: dict = Depends(csrf_web_session)):
    revoke_web_session(request.cookies.get(SESSION_COOKIE_NAME, ""))
    response = JSONResponse({"ok": True})
    clear_auth_cookies(response, request)
    return response


@app.get("/")
def index(user: dict = Depends(page_session)):
    return FileResponse(BASE_DIR / "index.html")


@app.get("/dashboard")
def dashboard(user: dict = Depends(page_session)):
    return FileResponse(BASE_DIR / "dashboard.html")


@app.get("/admin")
def admin_page(request: Request, user: dict = Depends(page_session)):
    if user.get("role") != "admin":
        raise HTTPException(
            status_code=303,
            detail="Admin access required",
            headers={"Location": f"{app_root_path(request)}/dashboard"},
        )
    return FileResponse(BASE_DIR / "admin.html")


@app.post("/api/search")
def search(
    req: SearchRequest,
    user: dict = Depends(csrf_web_session),
):
    rate_limit(user["id"], "search")
    return run_job_search(req.query, req.site, req.count)


@app.get("/api/account/integrations")
def integrations(user: dict = Depends(web_session)):
    return account_integrations(user["id"])


@app.post("/api/account/telegram/link-code")
def telegram_link_code(
    request: Request,
    user: dict = Depends(csrf_web_session),
):
    code, expires_at = create_telegram_link_code(user["id"])
    bot_username = os.getenv("TELEGRAM_BOT_USERNAME", "").strip().lstrip("@")
    telegram_url = ""
    if bot_username:
        telegram_url = f"https://t.me/{bot_username}?start=link_{code}"
    return {
        "code": code,
        "expires_at": expires_at,
        "telegram_url": telegram_url,
    }


@app.post("/api/account/telegram/disconnect")
def telegram_disconnect(user: dict = Depends(csrf_web_session)):
    disconnect_telegram(user["id"])
    return account_integrations(user["id"])


@app.get("/api/crm/me")
def crm_me(user: dict = Depends(web_session)):
    return {
        "id": user["id"],
        "telegram_user_id": user["telegram_user_id"],
        "telegram_username": user["telegram_username"],
        "display_name": user["display_name"],
        "email": user["email"],
        "role": user["role"],
        "membership_status": user.get("membership_status") or "active",
    }


@app.get("/api/crm/filters")
def crm_filters(user: dict = Depends(web_session)):
    return application_filter_options(user["id"])


@app.get("/api/crm/analytics")
def crm_application_analytics(user: dict = Depends(web_session)):
    return crm_analytics(user["id"])


@app.get("/api/crm/applications")
def crm_applications(
    status: str = "",
    company: str = "",
    site: str = "",
    limit: int = 50,
    user: dict = Depends(web_session),
):
    try:
        return {
            "applications": list_applications(
                user["id"],
                limit=limit,
                status=status,
                company=company,
                site=site,
            ),
            "stats": application_stats(user["id"]),
        }
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/crm/applications")
def crm_create_application(
    request: JobSaveRequest,
    user: dict = Depends(csrf_web_session),
):
    try:
        application, created = save_job_for_user(
            user["id"],
            request.url,
            title=request.title,
            company=request.company,
            location=request.location,
            requirements=request.requirements,
        )
        return {"application": application, "created": created}
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/crm/applications/{application_id}")
def crm_application(
    application_id: int,
    user: dict = Depends(web_session),
):
    try:
        return application_detail(user["id"], application_id)
    except CRMError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/crm/applications/{application_id}")
def crm_delete_application(
    application_id: int,
    user: dict = Depends(csrf_web_session),
):
    try:
        delete_application(user["id"], application_id)
        return {"deleted": True}
    except CRMError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/crm/applications/{application_id}/status")
def crm_application_status(
    application_id: int,
    request: StatusUpdateRequest,
    user: dict = Depends(csrf_web_session),
):
    try:
        application, old_status, new_status, changed = change_application_status(
            user["id"],
            application_id,
            request.status,
            note=request.note,
            source="dashboard",
        )
        follow_up = None
        if changed:
            scheduled = schedule_status_follow_up(
                user["id"],
                application_id,
                new_status,
                message=f"Follow up on {application.get('title') or 'this application'}",
            )
            if scheduled:
                follow_up = scheduled[0]

        return {
            "application": application,
            "old_status": old_status,
            "new_status": new_status,
            "changed": changed,
            "follow_up": follow_up,
        }
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/crm/applications/{application_id}/notes")
def crm_application_note(
    application_id: int,
    request: NoteRequest,
    user: dict = Depends(csrf_web_session),
):
    try:
        return add_application_note(user["id"], application_id, request.note)
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/crm/applications/{application_id}/evaluation")
def crm_application_evaluation(
    application_id: int,
    user: dict = Depends(web_session),
):
    try:
        return {"evaluation": evaluation_for_application(user["id"], application_id)}
    except CRMError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/crm/applications/{application_id}/followups")
def crm_application_followup(
    application_id: int,
    request: FollowUpRequest,
    user: dict = Depends(csrf_web_session),
):
    try:
        follow_up, created = create_follow_up(
            user["id"],
            application_id,
            parse_due_at(request.due_at),
            kind=request.kind,
            message=request.message,
        )
        return {"follow_up": follow_up, "created": created}
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/crm/evaluations")
def crm_evaluations(user: dict = Depends(web_session)):
    return {"evaluations": list_evaluations(user["id"])}


@app.get("/api/crm/followups")
def crm_followups(
    status: str = "pending",
    user: dict = Depends(web_session),
):
    status_filter = "" if status.lower() == "all" else status
    return {
        "follow_ups": list_follow_ups(
            user["id"],
            status=status_filter,
            limit=50,
        )
    }


@app.post("/api/crm/followups/{follow_up_id}/done")
def crm_followup_done(
    follow_up_id: int,
    user: dict = Depends(csrf_web_session),
):
    try:
        return complete_follow_up(user["id"], follow_up_id)
    except CRMError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


# ---------- profile & matching ----------


def profile_payload(profile_row: dict | None) -> dict:
    if profile_row is None:
        return {"profile": None, "version": 0, "has_cv": False}
    return {
        "profile": profile_row["profile"],
        "version": profile_row["version"],
        "has_cv": bool(profile_row["cv_text"]),
        "updated_at": profile_row["updated_at"],
    }


@app.get("/api/profile")
def profile_get(user: dict = Depends(web_session)):
    return profile_payload(get_profile(user["id"]))


@app.post("/api/profile/parse")
def profile_parse(
    request: ProfileParseRequest,
    user: dict = Depends(csrf_web_session),
):
    rate_limit(user["id"], "parse")
    try:
        parsed = parse_cv_to_profile(request.cv_text)
    except Exception as exc:
        logger.exception("CV parse failed")
        raise HTTPException(
            status_code=502, detail="Could not parse the CV. Try pasting the text."
        ) from exc
    return {"profile": parsed.model_dump(), "cv_text": request.cv_text}


@app.post("/api/profile/parse-upload")
async def profile_parse_upload(
    file: UploadFile = File(...),
    user: dict = Depends(csrf_web_session),
):
    rate_limit(user["id"], "parse")
    content = await file.read()
    if len(content) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large (max 5 MB).")
    try:
        cv_text = extract_cv_text(file.filename or "", content)
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        parsed = parse_cv_to_profile(cv_text)
    except Exception as exc:
        logger.exception("CV parse failed")
        raise HTTPException(
            status_code=502, detail="Could not parse the CV. Try pasting the text."
        ) from exc
    return {
        "profile": parsed.model_dump(),
        "cv_text": cv_text,
        "filename": file.filename,
    }


@app.post("/api/profile/reparse")
def profile_reparse(user: dict = Depends(csrf_web_session)):
    rate_limit(user["id"], "parse")
    profile_row = get_profile(user["id"])
    if profile_row is None or not profile_row["cv_text"]:
        raise HTTPException(status_code=400, detail="No stored CV to re-parse.")
    try:
        parsed = parse_cv_to_profile(profile_row["cv_text"])
    except Exception as exc:
        logger.exception("CV re-parse failed")
        raise HTTPException(status_code=502, detail="Could not re-parse the CV.") from exc
    return {"profile": parsed.model_dump(), "cv_text": profile_row["cv_text"]}


@app.put("/api/profile")
def profile_save(
    request: ProfileSaveRequest,
    user: dict = Depends(csrf_web_session),
):
    try:
        profile = UserProfile.model_validate(request.profile)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid profile data.") from exc
    saved = save_profile(user["id"], profile.model_dump(), cv_text=request.cv_text)
    return profile_payload(saved)


# ---------- match reports ----------


@app.get("/api/match/scores")
def match_score_map(user: dict = Depends(web_session)):
    profile_row = get_profile(user["id"])
    if profile_row is None:
        return {"scores": {}, "profile_version": 0}
    return {
        "scores": match_scores(user["id"], profile_row["version"]),
        "profile_version": profile_row["version"],
    }


@app.post("/api/match/posting")
def match_posting(
    request: MatchPostingRequest,
    user: dict = Depends(csrf_web_session),
):
    rate_limit(user["id"], "match")
    try:
        job_posting = upsert_job_posting(
            request.url,
            title=request.title,
            company=request.company,
            location=request.location,
            requirements=request.requirements,
        )
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    try:
        report = evaluate_match(user["id"], job_posting)
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Match scoring failed")
        raise HTTPException(
            status_code=502, detail="Scoring failed — try again."
        ) from exc
    return {"job_posting_id": job_posting["id"], "report": report}


@app.get("/api/crm/applications/{application_id}/match")
def application_match_get(
    application_id: int,
    user: dict = Depends(web_session),
):
    try:
        application = get_application(user["id"], application_id)
    except CRMError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    profile_row = get_profile(user["id"])
    version = profile_row["version"] if profile_row else 0
    report = match_report_for_posting(
        user["id"], application["job_posting_id"], version
    )
    return {"match": report, "profile_version": version}


@app.post("/api/crm/applications/{application_id}/match")
def application_match_compute(
    application_id: int,
    user: dict = Depends(csrf_web_session),
):
    rate_limit(user["id"], "match")
    try:
        report = match_for_application(user["id"], application_id)
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Match scoring failed")
        raise HTTPException(
            status_code=502, detail="Scoring failed — try again."
        ) from exc
    return {"match": report}


@app.post("/api/match/{job_posting_id}/feedback")
def match_feedback(
    job_posting_id: int,
    request: MatchFeedbackRequest,
    user: dict = Depends(csrf_web_session),
):
    profile_row = get_profile(user["id"])
    if profile_row is None:
        raise HTTPException(status_code=400, detail="No profile found.")
    try:
        set_match_feedback(
            user["id"],
            job_posting_id,
            profile_row["version"],
            request.feedback,
        )
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"ok": True}


@app.get("/user-guide")
def user_guide_page():
    return FileResponse(BASE_DIR / "user-guide.html")


@app.get("/admin-guide")
def admin_guide_page(request: Request):
    return RedirectResponse(
        f"{app_root_path(request)}/admin#guide", status_code=303
    )


# ---------- admin ----------


@app.get("/api/admin/members")
def admin_members(user: dict = Depends(admin_web_session)):
    return {"members": list_members()}


@app.post("/api/admin/members/{member_id}/status")
def admin_member_status(
    member_id: int,
    request: MemberStatusRequest,
    user: dict = Depends(admin_web_session),
):
    if member_id == user["id"]:
        raise HTTPException(
            status_code=400, detail="You cannot change your own status."
        )
    try:
        member = set_membership_status(member_id, request.status)
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"member": member}


@app.get("/api/admin/invites")
def admin_invites(user: dict = Depends(admin_web_session)):
    return {"invites": list_invite_codes()}


@app.post("/api/admin/invites")
def admin_invite_create(
    request: InviteCreateRequest,
    user: dict = Depends(admin_web_session),
):
    invite = create_invite_code(
        user["id"],
        max_uses=request.max_uses,
        expires_in_days=request.expires_in_days,
        note=request.note,
    )
    return {"invite": invite}


@app.post("/api/admin/invites/{invite_id}/revoke")
def admin_invite_revoke(
    invite_id: int, user: dict = Depends(admin_web_session)
):
    try:
        invite = revoke_invite_code(invite_id)
    except CRMError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"invite": invite}
