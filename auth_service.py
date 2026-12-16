import hashlib
import os
import secrets
import smtplib
import string
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from crm_service import CRMError, session, utc_now, validate_invite_code


class AuthError(ValueError):
    """Raised for user-facing authentication and account-linking errors."""


PASSWORD_MIN_LENGTH = 12
PASSWORD_ITERATIONS = 600_000
LOGIN_FAILURE_LIMIT = 5
LOGIN_LOCK_MINUTES = 15
VERIFICATION_CODE_TTL_MINUTES = 10
VERIFICATION_RESEND_SECONDS = 60
VERIFICATION_ATTEMPT_LIMIT = 5


def secret_hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def session_ttl_seconds() -> int:
    try:
        hours = int(os.getenv("SESSION_TTL_HOURS", "168"))
    except ValueError:
        hours = 168
    return max(hours, 1) * 3600


def registration_mode() -> str:
    mode = os.getenv("REGISTRATION_MODE", "allowlist").strip().lower()
    return mode if mode in {"allowlist", "invite", "open"} else "allowlist"


def admin_emails() -> set[str]:
    return {
        item.strip().lower()
        for item in os.getenv("ADMIN_EMAILS", "").split(",")
        if item.strip()
    }


def get_user(user_id: int) -> dict:
    with session() as connection:
        row = connection.execute(
            "SELECT * FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    if row is None:
        raise AuthError("The user account was not found.")
    return dict(row)


def get_user_by_telegram_id(telegram_user_id: int) -> dict | None:
    with session() as connection:
        row = connection.execute(
            "SELECT * FROM users WHERE telegram_user_id = ?",
            (telegram_user_id,),
        ).fetchone()
    return dict(row) if row else None


def get_user_by_email(email: str) -> dict | None:
    with session() as connection:
        row = connection.execute(
            "SELECT * FROM users WHERE lower(email) = ?",
            (email.strip().lower(),),
        ).fetchone()
    return dict(row) if row else None


def telegram_user_is_authorized(telegram_user_id: int, allowed_ids: set[int]) -> bool:
    if telegram_user_id in allowed_ids:
        return True
    user = get_user_by_telegram_id(telegram_user_id)
    return user is not None


def create_oauth_state(
    state: str,
    code_verifier: str,
    nonce: str,
    ttl_minutes: int = 10,
):
    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=ttl_minutes)
    ).isoformat(timespec="seconds")
    with session() as connection:
        connection.execute(
            """
            INSERT INTO oauth_states (
                state_hash, code_verifier, nonce, expires_at, created_at
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (secret_hash(state), code_verifier, nonce, expires_at, utc_now()),
        )


def consume_oauth_state(state: str) -> dict:
    state_hash = secret_hash(state)
    now = utc_now()
    with session() as connection:
        row = connection.execute(
            """
            SELECT * FROM oauth_states
            WHERE state_hash = ? AND expires_at > ?
            """,
            (state_hash, now),
        ).fetchone()
        if row:
            connection.execute("DELETE FROM oauth_states WHERE id = ?", (row["id"],))
    if row is None:
        raise AuthError("The sign-in attempt expired. Please try again.")
    return dict(row)


def user_for_auth_account(provider: str, provider_subject: str) -> dict | None:
    with session() as connection:
        row = connection.execute(
            """
            SELECT users.*
            FROM auth_accounts
            JOIN users ON users.id = auth_accounts.user_id
            WHERE auth_accounts.provider = ?
              AND auth_accounts.provider_subject = ?
            """,
            (provider, provider_subject),
        ).fetchone()
    return dict(row) if row else None


def ensure_oauth_user(
    provider: str,
    provider_subject: str,
    email: str,
    display_name: str,
) -> dict:
    normalized_email = email.strip().lower()
    existing_user = user_for_auth_account(provider, provider_subject)
    if existing_user:
        now = utc_now()
        with session() as connection:
            connection.execute(
                """
                UPDATE auth_accounts
                SET email = ?, username = ?, updated_at = ?
                WHERE provider = ? AND provider_subject = ?
                """,
                (
                    normalized_email,
                    display_name or normalized_email,
                    now,
                    provider,
                    provider_subject,
                ),
            )
            connection.execute(
                """
                UPDATE users
                SET email = ?, display_name = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    normalized_email,
                    display_name or existing_user["display_name"],
                    now,
                    existing_user["id"],
                ),
            )
            return dict(
                connection.execute(
                    "SELECT * FROM users WHERE id = ?", (existing_user["id"],)
                ).fetchone()
            )

    now = utc_now()
    with session() as connection:
        cursor = connection.execute(
            """
            INSERT INTO users (
                telegram_user_id, telegram_username, display_name,
                email, role, membership_status, created_at, updated_at
            )
            VALUES (NULL, '', ?, ?, 'member', ?, ?, ?)
            """,
            (
                display_name or normalized_email,
                normalized_email,
                "active",
                now,
                now,
            ),
        )
        user_id = cursor.lastrowid
        connection.execute(
            """
            INSERT INTO auth_accounts (
                user_id, provider, provider_subject, email,
                username, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                provider,
                provider_subject,
                normalized_email,
                display_name,
                now,
                now,
            ),
        )
        return dict(
            connection.execute(
                "SELECT * FROM users WHERE id = ?", (user_id,)
            ).fetchone()
        )


def create_web_session(user_id: int) -> tuple[str, str, str]:
    token = secrets.token_urlsafe(32)
    csrf_token = secrets.token_urlsafe(32)
    expires_at = (
        datetime.now(timezone.utc) + timedelta(seconds=session_ttl_seconds())
    ).isoformat(timespec="seconds")

    with session() as connection:
        connection.execute(
            """
            INSERT INTO web_sessions (
                user_id, token_hash, csrf_token_hash, expires_at, created_at
            )
            VALUES (?, ?, ?, ?, ?)
            """,
            (
                user_id,
                secret_hash(token),
                secret_hash(csrf_token),
                expires_at,
                utc_now(),
            ),
        )
    return token, csrf_token, expires_at


def authenticate_web_session(raw_token: str) -> dict | None:
    if not raw_token:
        return None

    with session() as connection:
        row = connection.execute(
            """
            SELECT
                web_sessions.id AS session_id,
                web_sessions.csrf_token_hash,
                web_sessions.expires_at AS session_expires_at,
                users.*
            FROM web_sessions
            JOIN users ON users.id = web_sessions.user_id
            WHERE web_sessions.token_hash = ?
              AND web_sessions.revoked_at IS NULL
              AND web_sessions.expires_at > ?
            """,
            (secret_hash(raw_token), utc_now()),
        ).fetchone()
        if row is None:
            return None

        user = dict(row)
        if user.get("email", "").strip().lower() in admin_emails() and (
            user.get("role") != "admin"
            or user.get("membership_status") != "active"
        ):
            connection.execute(
                """
                UPDATE users
                SET role = 'admin', membership_status = 'active', updated_at = ?
                WHERE id = ?
                """,
                (utc_now(), user["id"]),
            )
            user["role"] = "admin"
            user["membership_status"] = "active"

        connection.execute(
            "UPDATE web_sessions SET last_used_at = ? WHERE id = ?",
            (utc_now(), row["session_id"]),
        )
        return user


def csrf_matches(session_user: dict, csrf_token: str) -> bool:
    return bool(csrf_token) and secrets.compare_digest(
        session_user["csrf_token_hash"], secret_hash(csrf_token)
    )


def refresh_csrf_token(session_id: int) -> str:
    csrf_token = secrets.token_urlsafe(32)
    with session() as connection:
        connection.execute(
            """
            UPDATE web_sessions
            SET csrf_token_hash = ?, last_used_at = ?
            WHERE id = ?
            """,
            (secret_hash(csrf_token), utc_now(), session_id),
        )
    return csrf_token


def revoke_web_session(raw_token: str):
    if not raw_token:
        return
    with session() as connection:
        connection.execute(
            """
            UPDATE web_sessions
            SET revoked_at = ?
            WHERE token_hash = ? AND revoked_at IS NULL
            """,
            (utc_now(), secret_hash(raw_token)),
        )


def normalize_email(email: str) -> str:
    return email.strip().lower()


def email_is_valid(email: str) -> bool:
    normalized = normalize_email(email)
    local, separator, domain = normalized.partition("@")
    return (
        bool(separator)
        and bool(local)
        and "." in domain
        and not any(character.isspace() for character in normalized)
        and len(normalized) <= 254
    )


def hash_password(password: str, iterations: int = PASSWORD_ITERATIONS) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        bytes.fromhex(salt),
        iterations,
    )
    return f"pbkdf2_sha256${iterations}${salt}${digest.hex()}"


def verify_password(password: str, password_hash: str) -> bool:
    try:
        algorithm, raw_iterations, salt, expected = password_hash.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        iterations = int(raw_iterations)
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            bytes.fromhex(salt),
            iterations,
        )
    except TypeError, ValueError:
        return False
    return secrets.compare_digest(digest.hex(), expected)


def password_auth_account(email: str) -> dict | None:
    normalized = normalize_email(email)
    with session() as connection:
        row = connection.execute(
            """
            SELECT auth_accounts.*, users.email AS user_email
            FROM auth_accounts
            JOIN users ON users.id = auth_accounts.user_id
            WHERE auth_accounts.provider = 'password'
              AND auth_accounts.provider_subject = ?
            """,
            (normalized,),
        ).fetchone()
    return dict(row) if row else None


def validate_registration(email: str, password: str) -> str:
    normalized = normalize_email(email)
    if not email_is_valid(normalized):
        raise AuthError("Enter a valid email address.")
    if len(password) < PASSWORD_MIN_LENGTH:
        raise AuthError(
            f"Password must contain at least {PASSWORD_MIN_LENGTH} characters."
        )
    return normalized


def create_email_verification_code(auth_account_id: int) -> tuple[str, str]:
    now = utc_now()
    with session() as connection:
        recent = connection.execute(
            """
            SELECT created_at
            FROM email_verification_codes
            WHERE auth_account_id = ?
              AND used_at IS NULL
              AND expires_at > ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (auth_account_id, now),
        ).fetchone()
        if recent:
            created_at = datetime.fromisoformat(recent["created_at"])
            retry_at = created_at + timedelta(seconds=VERIFICATION_RESEND_SECONDS)
            if retry_at > datetime.now(timezone.utc):
                raise AuthError(
                    "A verification code was already sent. "
                    "Please wait a moment before requesting another."
                )

        connection.execute(
            """
            UPDATE email_verification_codes
            SET used_at = ?
            WHERE auth_account_id = ? AND used_at IS NULL
            """,
            (now, auth_account_id),
        )
        code = f"{secrets.randbelow(1_000_000):06d}"
        expires_at = (
            datetime.now(timezone.utc)
            + timedelta(minutes=VERIFICATION_CODE_TTL_MINUTES)
        ).isoformat(timespec="seconds")
        connection.execute(
            """
            INSERT INTO email_verification_codes (
                auth_account_id, code_hash, expires_at, created_at
            )
            VALUES (?, ?, ?, ?)
            """,
            (auth_account_id, secret_hash(code), expires_at, now),
        )
    return code, expires_at


def send_verification_email(email: str, code: str, display_name: str) -> dict:
    smtp_host = os.getenv("SMTP_HOST", "").strip()
    if not smtp_host:
        if os.getenv("AUTH_DEV_SHOW_CODES", "").strip().lower() in {
            "1",
            "true",
            "yes",
            "on",
        }:
            return {"delivery": "development", "dev_verification_code": code}
        raise AuthError("Email verification is not configured on this server.")

    message = EmailMessage()
    message["Subject"] = "Your Job Hunt verification code"
    message["From"] = os.getenv(
        "SMTP_FROM", os.getenv("SMTP_USERNAME", smtp_host)
    ).strip()
    message["To"] = email
    greeting = f"Hi {display_name},\n\n" if display_name else "Hi,\n\n"
    message.set_content(
        greeting
        + "Your verification code is:\n\n"
        + f"{code}\n\n"
        + f"It expires in {VERIFICATION_CODE_TTL_MINUTES} minutes. "
        + "If you did not request it, you can ignore this email.\n"
    )

    try:
        smtp_port = int(os.getenv("SMTP_PORT", "587"))
    except ValueError:
        smtp_port = 587
    smtp_username = os.getenv("SMTP_USERNAME", "").strip()
    smtp_password = os.getenv("SMTP_PASSWORD", "")
    use_ssl = os.getenv("SMTP_USE_SSL", "").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }
    use_starttls = os.getenv("SMTP_STARTTLS", "true").strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
    }

    try:
        smtp_class = smtplib.SMTP_SSL if use_ssl else smtplib.SMTP
        with smtp_class(smtp_host, smtp_port, timeout=30) as server:
            if use_starttls and not use_ssl:
                server.starttls()
            if smtp_username:
                server.login(smtp_username, smtp_password)
            server.send_message(message)
    except (OSError, smtplib.SMTPException) as exc:
        raise AuthError("The verification email could not be sent.") from exc
    return {"delivery": "smtp"}


def register_password_user(
    email: str, password: str, display_name: str, invite_code: str = ""
) -> dict:
    normalized = validate_registration(email, password)
    if registration_mode() == "invite" and invite_code.strip():
        try:
            validate_invite_code(invite_code)
        except CRMError as exc:
            raise AuthError(str(exc)) from exc
    now = utc_now()

    existing_account = password_auth_account(normalized)
    if existing_account and existing_account["email_verified_at"]:
        raise AuthError("An account with this email already exists. Please log in.")

    with session() as connection:
        if existing_account:
            user_id = existing_account["user_id"]
            auth_account_id = existing_account["id"]
            connection.execute(
                """
                UPDATE auth_accounts
                SET password_hash = ?, username = ?, email = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    hash_password(password),
                    display_name or normalized,
                    normalized,
                    now,
                    auth_account_id,
                ),
            )
        else:
            existing_user = get_user_by_email(normalized)
            if existing_user:
                user_id = existing_user["id"]
            else:
                cursor = connection.execute(
                    """
                    INSERT INTO users (
                        telegram_user_id, telegram_username, display_name,
                        email, role, membership_status, created_at, updated_at
                    )
                    VALUES (NULL, '', ?, ?, 'member', ?, ?, ?)
                    """,
                    (
                        display_name or normalized,
                        normalized,
                        "active",
                        now,
                        now,
                    ),
                )
                user_id = cursor.lastrowid

            cursor = connection.execute(
                """
                INSERT INTO auth_accounts (
                    user_id, provider, provider_subject, email,
                    username, password_hash, created_at, updated_at
                )
                VALUES (?, 'password', ?, ?, ?, ?, ?, ?)
                """,
                (
                    user_id,
                    normalized,
                    normalized,
                    display_name or normalized,
                    hash_password(password),
                    now,
                    now,
                ),
            )
            auth_account_id = cursor.lastrowid

        connection.execute(
            """
            UPDATE users
            SET display_name = ?, email = ?, updated_at = ?
            WHERE id = ?
            """,
            (display_name or normalized, normalized, now, user_id),
        )

    code, expires_at = create_email_verification_code(auth_account_id)
    delivery = send_verification_email(
        normalized,
        code,
        display_name or normalized,
    )
    return {
        "email": normalized,
        "verification_required": True,
        "expires_at": expires_at,
        **delivery,
    }


def resend_verification_code(email: str) -> dict:
    normalized = normalize_email(email)
    account = password_auth_account(normalized)
    if not account:
        raise AuthError("No pending registration was found for this email.")
    if account["email_verified_at"]:
        raise AuthError("This email address is already verified. Please log in.")

    code, expires_at = create_email_verification_code(account["id"])
    delivery = send_verification_email(
        normalized,
        code,
        account.get("username", "") or normalized,
    )
    return {
        "email": normalized,
        "verification_required": True,
        "expires_at": expires_at,
        **delivery,
    }


def verify_email_code(email: str, code: str) -> dict:
    normalized = normalize_email(email)
    normalized_code = code.strip()
    account = password_auth_account(normalized)
    if not account:
        raise AuthError("The verification code is invalid or expired.")
    if account["email_verified_at"]:
        raise AuthError("This email address is already verified. Please log in.")

    now = utc_now()
    with session() as connection:
        row = connection.execute(
            """
            SELECT * FROM email_verification_codes
            WHERE auth_account_id = ?
              AND used_at IS NULL
              AND expires_at > ?
            ORDER BY id DESC
            LIMIT 1
            """,
            (account["id"], now),
        ).fetchone()
        if row is None or row["attempts"] >= VERIFICATION_ATTEMPT_LIMIT:
            raise AuthError("The verification code is invalid or expired.")

        if not secrets.compare_digest(row["code_hash"], secret_hash(normalized_code)):
            attempts = row["attempts"] + 1
            connection.execute(
                """
                UPDATE email_verification_codes
                SET attempts = ?, used_at = CASE WHEN ? >= ? THEN ? ELSE NULL END
                WHERE id = ?
                """,
                (attempts, attempts, VERIFICATION_ATTEMPT_LIMIT, now, row["id"]),
            )
            raise AuthError("The verification code is invalid or expired.")

        connection.execute(
            "UPDATE email_verification_codes SET used_at = ? WHERE id = ?",
            (now, row["id"]),
        )
        connection.execute(
            """
            UPDATE auth_accounts
            SET email_verified_at = ?, failed_login_attempts = 0,
                locked_until = NULL, updated_at = ?
            WHERE id = ?
            """,
            (now, now, account["id"]),
        )

    return get_user(account["user_id"])


def password_login(email: str, password: str) -> dict:
    normalized = normalize_email(email)

    account = password_auth_account(normalized)
    if not account:
        verify_password(password, hash_password("not-the-password"))
        raise AuthError("Invalid email or password.")
    if not account["email_verified_at"]:
        raise AuthError("Verify your email address before logging in.")

    locked_until = account.get("locked_until")
    if locked_until and datetime.fromisoformat(locked_until) > datetime.now(
        timezone.utc
    ):
        raise AuthError("Too many failed login attempts. Please try again later.")

    if not verify_password(password, account["password_hash"]):
        now_dt = datetime.now(timezone.utc)
        attempts = account["failed_login_attempts"] + 1
        lock_until = None
        if attempts >= LOGIN_FAILURE_LIMIT:
            lock_until = (now_dt + timedelta(minutes=LOGIN_LOCK_MINUTES)).isoformat(
                timespec="seconds"
            )
        with session() as connection:
            connection.execute(
                """
                UPDATE auth_accounts
                SET failed_login_attempts = ?, locked_until = ?, updated_at = ?
                WHERE id = ?
                """,
                (attempts, lock_until, utc_now(), account["id"]),
            )
        raise AuthError("Invalid email or password.")

    with session() as connection:
        connection.execute(
            """
            UPDATE auth_accounts
            SET failed_login_attempts = 0, locked_until = NULL, updated_at = ?
            WHERE id = ?
            """,
            (utc_now(), account["id"]),
        )
    return get_user(account["user_id"])


def user_has_crm_data(user_id: int) -> bool:
    with session() as connection:
        counts = [
            connection.execute(
                f"SELECT COUNT(*) FROM {table} WHERE user_id = ?",
                (user_id,),
            ).fetchone()[0]
            for table in ("applications", "evaluations", "follow_ups")
        ]
    return any(counts)


def create_telegram_link_code(user_id: int, ttl_minutes: int = 10) -> tuple[str, str]:
    alphabet = string.ascii_uppercase + string.digits
    first = "".join(secrets.choice(alphabet) for _ in range(4))
    second = "".join(secrets.choice(alphabet) for _ in range(4))
    code = f"{first}-{second}"
    expires_at = (
        datetime.now(timezone.utc) + timedelta(minutes=ttl_minutes)
    ).isoformat(timespec="seconds")

    with session() as connection:
        connection.execute(
            """
            INSERT INTO telegram_link_codes (
                user_id, code_hash, expires_at, created_at
            )
            VALUES (?, ?, ?, ?)
            """,
            (user_id, secret_hash(code), expires_at, utc_now()),
        )
    return code, expires_at


def attach_telegram_to_user(
    user_id: int,
    telegram_user_id: int,
    telegram_username: str,
    display_name: str,
) -> dict:
    existing = get_user_by_telegram_id(telegram_user_id)
    target = get_user(user_id)
    if existing and existing["id"] == user_id:
        return existing

    now = utc_now()
    if existing and user_has_crm_data(existing["id"]) and user_has_crm_data(user_id):
        raise AuthError(
            "Both accounts already have CRM records. "
            "Account merging is not available yet."
        )

    with session() as connection:
        if existing and user_has_crm_data(existing["id"]):
            connection.execute(
                """
                UPDATE auth_accounts
                SET user_id = ?, updated_at = ?
                WHERE user_id = ?
                """,
                (existing["id"], now, user_id),
            )
            connection.execute(
                """
                UPDATE web_sessions
                SET user_id = ?
                WHERE user_id = ?
                """,
                (existing["id"], user_id),
            )
            connection.execute(
                """
                UPDATE users
                SET telegram_username = ?, display_name = ?,
                    email = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    telegram_username,
                    display_name or existing["display_name"],
                    target["email"] or existing["email"],
                    now,
                    existing["id"],
                ),
            )
            connection.execute("DELETE FROM users WHERE id = ?", (user_id,))
            user_id = existing["id"]
        else:
            if existing:
                connection.execute(
                    "UPDATE users SET telegram_user_id = NULL WHERE id = ?",
                    (existing["id"],),
                )
                connection.execute(
                    """
                    UPDATE auth_accounts
                    SET user_id = ?, updated_at = ?
                    WHERE user_id = ?
                    """,
                    (target["id"], now, existing["id"]),
                )
                connection.execute(
                    """
                    UPDATE web_sessions
                    SET user_id = ?
                    WHERE user_id = ?
                    """,
                    (target["id"], existing["id"]),
                )
                connection.execute("DELETE FROM users WHERE id = ?", (existing["id"],))

            connection.execute(
                """
                UPDATE users
                SET telegram_user_id = ?, telegram_username = ?,
                    display_name = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    telegram_user_id,
                    telegram_username,
                    display_name or target["display_name"],
                    now,
                    user_id,
                ),
            )

        return dict(
            connection.execute(
                "SELECT * FROM users WHERE id = ?", (user_id,)
            ).fetchone()
        )


def consume_telegram_link_code(code: str, telegram_user: dict) -> dict:
    normalized_code = code.strip().upper()
    telegram_user_id = telegram_user.get("id")
    if not telegram_user_id:
        raise AuthError("A Telegram user ID is required.")

    with session() as connection:
        row = connection.execute(
            """
            SELECT * FROM telegram_link_codes
            WHERE code_hash = ?
              AND used_at IS NULL
              AND expires_at > ?
            """,
            (secret_hash(normalized_code), utc_now()),
        ).fetchone()
        if row is None:
            raise AuthError("The Telegram link code is invalid or expired.")

        connection.execute(
            "UPDATE telegram_link_codes SET used_at = ? WHERE id = ?",
            (utc_now(), row["id"]),
        )
        target_user_id = row["user_id"]

    return attach_telegram_to_user(
        target_user_id,
        telegram_user_id,
        telegram_user.get("username", ""),
        " ".join(
            part
            for part in (
                telegram_user.get("first_name", ""),
                telegram_user.get("last_name", ""),
            )
            if part
        ).strip(),
    )


def disconnect_telegram(user_id: int) -> dict:
    user = get_user(user_id)
    if not user.get("telegram_user_id"):
        return user

    with session() as connection:
        connection.execute(
            """
            UPDATE users
            SET telegram_user_id = NULL, telegram_username = '', updated_at = ?
            WHERE id = ?
            """,
            (utc_now(), user_id),
        )
        return dict(
            connection.execute(
                "SELECT * FROM users WHERE id = ?", (user_id,)
            ).fetchone()
        )


def account_integrations(user_id: int) -> dict:
    user = get_user(user_id)
    with session() as connection:
        auth_accounts = [
            dict(row)
            for row in connection.execute(
                """
                SELECT provider, email, username, created_at, updated_at
                FROM auth_accounts
                WHERE user_id = ?
                ORDER BY provider
                """,
                (user_id,),
            ).fetchall()
        ]

    return {
        "google_accounts": [
            account for account in auth_accounts if account["provider"] == "google"
        ],
        "telegram": {
            "connected": bool(user.get("telegram_user_id")),
            "telegram_user_id": user.get("telegram_user_id"),
            "telegram_username": user.get("telegram_username") or "",
        },
    }
