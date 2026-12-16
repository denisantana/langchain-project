import os
import secrets
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_DATABASE_PATH = BASE_DIR / "data" / "app.db"

VALID_STATUSES = {
    "saved",
    "evaluated",
    "applied",
    "recruiter_contact",
    "hr_interview",
    "technical_interview",
    "offer",
    "rejected",
    "withdrawn",
    "archived",
}

STATUS_ALIASES = {
    "hr": "hr_interview",
    "interview": "hr_interview",
    "recruiter": "recruiter_contact",
    "tech": "technical_interview",
    "technical": "technical_interview",
    "rejected": "rejected",
    "reject": "rejected",
    "withdraw": "withdrawn",
    "archive": "archived",
}

STATUS_FOLLOW_UP_DAYS = {
    "applied": 7,
    "recruiter_contact": 3,
    "hr_interview": 2,
    "technical_interview": 2,
    "offer": 1,
}

TRACKING_QUERY_PREFIXES = ("utm_",)
TRACKING_QUERY_KEYS = {"fbclid", "gclid", "mc_cid", "mc_eid"}


class CRMError(ValueError):
    """Raised for user-facing CRM validation errors."""


class ApplicationNotFoundError(CRMError):
    """Raised when an application does not exist for the current user."""


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def database_path() -> Path:
    configured = os.getenv("CRM_DATABASE_PATH", "").strip()
    return Path(configured).expanduser() if configured else DEFAULT_DATABASE_PATH


def connect() -> sqlite3.Connection:
    path = database_path()
    path.parent.mkdir(parents=True, exist_ok=True)

    connection = sqlite3.connect(path, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute("PRAGMA journal_mode = WAL")
    initialize_schema(connection)
    return connection


@contextmanager
def session() -> Iterator[sqlite3.Connection]:
    connection = connect()
    try:
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def initialize_schema(connection: sqlite3.Connection):
    connection.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            telegram_user_id INTEGER UNIQUE,
            telegram_username TEXT,
            display_name TEXT,
            email TEXT NOT NULL DEFAULT '',
            role TEXT NOT NULL DEFAULT 'member',
            membership_status TEXT NOT NULL DEFAULT 'active',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS auth_accounts (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            provider TEXT NOT NULL,
            provider_subject TEXT NOT NULL,
            email TEXT NOT NULL DEFAULT '',
            username TEXT NOT NULL DEFAULT '',
            password_hash TEXT NOT NULL DEFAULT '',
            email_verified_at TEXT,
            failed_login_attempts INTEGER NOT NULL DEFAULT 0,
            locked_until TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(provider, provider_subject)
        );

        CREATE TABLE IF NOT EXISTS email_verification_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            auth_account_id INTEGER NOT NULL REFERENCES auth_accounts(id) ON DELETE CASCADE,
            code_hash TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            used_at TEXT,
            attempts INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS web_sessions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            csrf_token_hash TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            last_used_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS oauth_states (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            state_hash TEXT NOT NULL UNIQUE,
            code_verifier TEXT NOT NULL,
            nonce TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS telegram_link_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            code_hash TEXT NOT NULL UNIQUE,
            expires_at TEXT NOT NULL,
            used_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_postings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            canonical_url TEXT NOT NULL UNIQUE,
            source_site TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '',
            company TEXT NOT NULL DEFAULT '',
            location TEXT NOT NULL DEFAULT '',
            requirements TEXT NOT NULL DEFAULT '',
            first_seen_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            is_active INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS applications (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            job_posting_id INTEGER NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
            current_status TEXT NOT NULL,
            applied_at TEXT,
            notes TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (user_id, job_posting_id)
        );

        CREATE TABLE IF NOT EXISTS status_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
            from_status TEXT,
            to_status TEXT NOT NULL,
            source TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS evaluations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            job_posting_id INTEGER NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
            score INTEGER,
            decision TEXT NOT NULL DEFAULT 'unknown',
            legitimacy TEXT NOT NULL DEFAULT 'unknown',
            report TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE (user_id, job_posting_id)
        );

        CREATE TABLE IF NOT EXISTS follow_ups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
            due_at TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'general',
            message TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            notified_at TEXT,
            completed_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS dashboard_tokens (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT NOT NULL UNIQUE,
            expires_at TEXT NOT NULL,
            revoked_at TEXT,
            last_used_at TEXT,
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS user_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
            cv_text TEXT NOT NULL DEFAULT '',
            profile_json TEXT NOT NULL DEFAULT '{}',
            version INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS job_constraints (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            job_posting_id INTEGER NOT NULL UNIQUE REFERENCES job_postings(id) ON DELETE CASCADE,
            constraints_json TEXT NOT NULL DEFAULT '{}',
            created_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS match_reports (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            job_posting_id INTEGER NOT NULL REFERENCES job_postings(id) ON DELETE CASCADE,
            profile_version INTEGER NOT NULL,
            overall_score INTEGER NOT NULL,
            verdict TEXT NOT NULL DEFAULT 'unknown',
            report_json TEXT NOT NULL DEFAULT '{}',
            feedback TEXT,
            created_at TEXT NOT NULL,
            UNIQUE(user_id, job_posting_id, profile_version)
        );

        CREATE TABLE IF NOT EXISTS invite_codes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            code TEXT NOT NULL UNIQUE,
            max_uses INTEGER NOT NULL DEFAULT 1,
            used_count INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            expires_at TEXT,
            revoked_at TEXT,
            created_by INTEGER,
            created_at TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_applications_user_updated
            ON applications (user_id, updated_at DESC);
        CREATE INDEX IF NOT EXISTS idx_status_events_application
            ON status_events (application_id, created_at);
        CREATE INDEX IF NOT EXISTS idx_evaluations_user_job
            ON evaluations (user_id, job_posting_id);
        CREATE INDEX IF NOT EXISTS idx_follow_ups_user_status
            ON follow_ups (user_id, status, due_at);
        CREATE INDEX IF NOT EXISTS idx_dashboard_tokens_hash
            ON dashboard_tokens (token_hash);
        CREATE INDEX IF NOT EXISTS idx_auth_accounts_user
            ON auth_accounts (user_id);
        CREATE INDEX IF NOT EXISTS idx_email_verification_codes_account
            ON email_verification_codes (auth_account_id, used_at, expires_at);
        CREATE INDEX IF NOT EXISTS idx_web_sessions_hash
            ON web_sessions (token_hash);
        CREATE INDEX IF NOT EXISTS idx_web_sessions_user
            ON web_sessions (user_id, expires_at);
        CREATE INDEX IF NOT EXISTS idx_oauth_states_expiry
            ON oauth_states (expires_at);
        CREATE INDEX IF NOT EXISTS idx_telegram_link_codes_user
            ON telegram_link_codes (user_id, expires_at);
        CREATE INDEX IF NOT EXISTS idx_match_reports_user_job
            ON match_reports (user_id, job_posting_id, profile_version);
        """)

    job_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(job_postings)")
    }
    if "requirements" not in job_columns:
        connection.execute(
            "ALTER TABLE job_postings ADD COLUMN requirements TEXT NOT NULL DEFAULT ''"
        )

    user_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(users)")
    }
    if "email" not in user_columns:
        connection.execute(
            "ALTER TABLE users ADD COLUMN email TEXT NOT NULL DEFAULT ''"
        )
    if "membership_status" not in user_columns:
        connection.execute(
            "ALTER TABLE users "
            "ADD COLUMN membership_status TEXT NOT NULL DEFAULT 'active'"
        )

    match_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(match_reports)")
    }
    if "feedback" not in match_columns:
        connection.execute(
            "ALTER TABLE match_reports ADD COLUMN feedback TEXT"
        )

    auth_account_columns = {
        row["name"] for row in connection.execute("PRAGMA table_info(auth_accounts)")
    }
    auth_column_statements = {
        "password_hash": (
            "ALTER TABLE auth_accounts "
            "ADD COLUMN password_hash TEXT NOT NULL DEFAULT ''"
        ),
        "email_verified_at": (
            "ALTER TABLE auth_accounts ADD COLUMN email_verified_at TEXT"
        ),
        "failed_login_attempts": (
            "ALTER TABLE auth_accounts "
            "ADD COLUMN failed_login_attempts INTEGER NOT NULL DEFAULT 0"
        ),
        "locked_until": ("ALTER TABLE auth_accounts ADD COLUMN locked_until TEXT"),
    }
    for column, statement in auth_column_statements.items():
        if column not in auth_account_columns:
            connection.execute(statement)

    telegram_column = next(
        row
        for row in connection.execute("PRAGMA table_info(users)")
        if row["name"] == "telegram_user_id"
    )
    if telegram_column["notnull"]:
        connection.execute("PRAGMA foreign_keys = OFF")
        connection.executescript("""
            BEGIN IMMEDIATE;
            DROP TABLE IF EXISTS users_new;
            CREATE TABLE users_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                telegram_user_id INTEGER UNIQUE,
                telegram_username TEXT,
                display_name TEXT,
                email TEXT NOT NULL DEFAULT '',
                role TEXT NOT NULL DEFAULT 'member',
                membership_status TEXT NOT NULL DEFAULT 'active',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            INSERT INTO users_new (
                id, telegram_user_id, telegram_username, display_name,
                email, role, created_at, updated_at
            )
            SELECT
                id, telegram_user_id, telegram_username, display_name,
                email, role, created_at, updated_at
            FROM users;
            DROP TABLE users;
            ALTER TABLE users_new RENAME TO users;
            COMMIT;
        """)
        connection.execute("PRAGMA foreign_keys = ON")


def parse_id_list(raw_value: str) -> set[int]:
    values = set()
    for item in raw_value.split(","):
        item = item.strip()
        if not item:
            continue
        try:
            values.add(int(item))
        except ValueError:
            continue
    return values


def admin_user_ids() -> set[int]:
    return parse_id_list(os.getenv("TELEGRAM_ADMIN_USERS", ""))


def ensure_user(
    telegram_user_id: int,
    telegram_username: str = "",
    display_name: str = "",
) -> dict:
    now = utc_now()
    is_admin = telegram_user_id in admin_user_ids()

    with session() as connection:
        existing = connection.execute(
            "SELECT * FROM users WHERE telegram_user_id = ?",
            (telegram_user_id,),
        ).fetchone()

        if existing is None:
            cursor = connection.execute(
                """
                INSERT INTO users (
                    telegram_user_id, telegram_username, display_name,
                    role, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    telegram_user_id,
                    telegram_username,
                    display_name,
                    "admin" if is_admin else "member",
                    now,
                    now,
                ),
            )
            user_id = cursor.lastrowid
        else:
            user_id = existing["id"]
            role = "admin" if is_admin else existing["role"]
            connection.execute(
                """
                UPDATE users
                SET telegram_username = ?, display_name = ?, role = ?, updated_at = ?
                WHERE id = ?
                """,
                (telegram_username, display_name, role, now, user_id),
            )

        return dict(
            connection.execute(
                "SELECT * FROM users WHERE id = ?", (user_id,)
            ).fetchone()
        )


def normalize_job_url(raw_url: str) -> str:
    url = raw_url.strip()
    if not url:
        raise CRMError("A job URL is required.")

    try:
        parsed = urlsplit(url)
    except ValueError as exc:
        raise CRMError("The job URL is invalid.") from exc

    if parsed.scheme.lower() not in {"http", "https"} or not parsed.netloc:
        raise CRMError("The job URL must start with http:// or https://.")

    query_items = []
    for key, value in parse_qsl(parsed.query, keep_blank_values=True):
        key_lower = key.lower()
        if key_lower in TRACKING_QUERY_KEYS or any(
            key_lower.startswith(prefix) for prefix in TRACKING_QUERY_PREFIXES
        ):
            continue
        query_items.append((key, value))

    query_items.sort(key=lambda item: (item[0], item[1]))
    path = parsed.path or "/"
    if path != "/":
        path = path.rstrip("/")

    netloc = parsed.netloc.lower()
    if netloc.startswith("www."):
        netloc = netloc.removeprefix("www.")

    return urlunsplit(
        (
            parsed.scheme.lower(),
            netloc,
            path,
            urlencode(query_items, doseq=True),
            "",
        )
    )


def source_site_from_url(canonical_url: str) -> str:
    hostname = urlsplit(canonical_url).hostname or ""
    return hostname.removeprefix("www.")


def normalize_status(raw_status: str) -> str:
    normalized = raw_status.strip().lower().replace("-", "_").replace(" ", "_")
    normalized = STATUS_ALIASES.get(normalized, normalized)
    if normalized not in VALID_STATUSES:
        valid = ", ".join(sorted(VALID_STATUSES))
        raise CRMError(f"Unknown status '{raw_status}'. Valid statuses: {valid}")
    return normalized


def upsert_job_posting(
    raw_url: str,
    title: str = "",
    company: str = "",
    location: str = "",
    requirements: str = "",
) -> dict:
    canonical_url = normalize_job_url(raw_url)
    source_site = source_site_from_url(canonical_url)
    now = utc_now()

    with session() as connection:
        connection.execute(
            """
            INSERT INTO job_postings (
                canonical_url, source_site, title, company, location,
                requirements, first_seen_at, last_seen_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(canonical_url) DO UPDATE SET
                last_seen_at = excluded.last_seen_at,
                title = CASE
                    WHEN excluded.title != '' THEN excluded.title
                    ELSE job_postings.title
                END,
                company = CASE
                    WHEN excluded.company != '' THEN excluded.company
                    ELSE job_postings.company
                END,
                location = CASE
                    WHEN excluded.location != '' THEN excluded.location
                    ELSE job_postings.location
                END,
                requirements = CASE
                    WHEN excluded.requirements != '' THEN excluded.requirements
                    ELSE job_postings.requirements
                END
            """,
            (
                canonical_url,
                source_site,
                title,
                company,
                location,
                requirements,
                now,
                now,
            ),
        )
        return dict(
            connection.execute(
                "SELECT * FROM job_postings WHERE canonical_url = ?",
                (canonical_url,),
            ).fetchone()
        )


def get_job_posting(job_posting_id: int) -> dict:
    with session() as connection:
        row = connection.execute(
            "SELECT * FROM job_postings WHERE id = ?",
            (job_posting_id,),
        ).fetchone()
    if row is None:
        raise CRMError(f"Job posting #{job_posting_id} was not found.")
    return dict(row)


def create_application_for_posting(
    user_id: int, job_posting_id: int
) -> tuple[dict, bool]:
    with session() as connection:
        existing = connection.execute(
            """
            SELECT * FROM applications
            WHERE user_id = ? AND job_posting_id = ?
            """,
            (user_id, job_posting_id),
        ).fetchone()
        if existing:
            application_id = existing["id"]
            created = False
        else:
            now = utc_now()
            cursor = connection.execute(
                """
                INSERT INTO applications (
                    user_id, job_posting_id, current_status, created_at, updated_at
                )
                VALUES (?, ?, 'saved', ?, ?)
                """,
                (user_id, job_posting_id, now, now),
            )
            application_id = cursor.lastrowid
            connection.execute(
                """
                INSERT INTO status_events (
                    application_id, from_status, to_status, source, note, created_at
                )
                VALUES (?, NULL, 'saved', 'telegram', 'Job saved', ?)
                """,
                (application_id, now),
            )
            created = True

    return application_detail(user_id, application_id), created


def save_job_for_user(
    user_id: int,
    raw_url: str,
    title: str = "",
    company: str = "",
    location: str = "",
    requirements: str = "",
) -> tuple[dict, bool]:
    job = upsert_job_posting(
        raw_url,
        title=title,
        company=company,
        location=location,
        requirements=requirements,
    )
    return create_application_for_posting(user_id, job["id"])


def list_applications(
    user_id: int,
    limit: int = 10,
    status: str = "",
    company: str = "",
    site: str = "",
) -> list[dict]:
    limit = min(max(limit, 1), 50)
    filters = ["applications.user_id = ?"]
    parameters = [user_id]

    if status.strip():
        filters.append("applications.current_status = ?")
        parameters.append(normalize_status(status))
    if company.strip():
        filters.append("LOWER(job_postings.company) LIKE ?")
        parameters.append(f"%{company.strip().lower()}%")
    if site.strip():
        filters.append("LOWER(job_postings.source_site) LIKE ?")
        parameters.append(f"%{site.strip().lower()}%")

    parameters.append(limit)
    where_clause = " AND ".join(filters)
    with session() as connection:
        rows = connection.execute(
            f"""
            SELECT
                applications.id,
                applications.job_posting_id,
                applications.current_status,
                applications.applied_at,
                applications.updated_at,
                job_postings.title,
                job_postings.company,
                job_postings.location,
                job_postings.requirements,
                job_postings.source_site,
                job_postings.canonical_url
            FROM applications
            JOIN job_postings ON job_postings.id = applications.job_posting_id
            WHERE {where_clause}
            ORDER BY applications.updated_at DESC, applications.id DESC
            LIMIT ?
            """,
            parameters,
        ).fetchall()
    return [dict(row) for row in rows]


def application_filter_options(user_id: int) -> dict:
    with session() as connection:
        rows = connection.execute(
            """
            SELECT DISTINCT job_postings.company, job_postings.source_site
            FROM applications
            JOIN job_postings ON job_postings.id = applications.job_posting_id
            WHERE applications.user_id = ?
            ORDER BY job_postings.company, job_postings.source_site
            """,
            (user_id,),
        ).fetchall()

    companies = sorted({row["company"] for row in rows if row["company"]})
    sites = sorted({row["source_site"] for row in rows if row["source_site"]})
    return {
        "companies": companies,
        "sites": sites,
        "statuses": sorted(VALID_STATUSES),
    }


def get_application(user_id: int, application_id: int) -> sqlite3.Row:
    with session() as connection:
        row = connection.execute(
            """
            SELECT
                applications.*,
                job_postings.title,
                job_postings.company,
                job_postings.location,
                job_postings.requirements,
                job_postings.source_site,
                job_postings.canonical_url
            FROM applications
            JOIN job_postings ON job_postings.id = applications.job_posting_id
            WHERE applications.id = ? AND applications.user_id = ?
            """,
            (application_id, user_id),
        ).fetchone()
    if row is None:
        raise ApplicationNotFoundError(f"Application #{application_id} was not found.")
    return row


def application_detail(user_id: int, application_id: int) -> dict:
    application = dict(get_application(user_id, application_id))
    with session() as connection:
        events = connection.execute(
            """
            SELECT from_status, to_status, source, note, created_at
            FROM status_events
            WHERE application_id = ?
            ORDER BY created_at ASC, id ASC
            """,
            (application_id,),
        ).fetchall()
    application["events"] = [dict(event) for event in events]
    return application


def change_application_status(
    user_id: int,
    application_id: int,
    raw_status: str,
    note: str = "",
    source: str = "telegram",
) -> tuple[dict, str, str, bool]:
    new_status = normalize_status(raw_status)
    application = get_application(user_id, application_id)
    old_status = application["current_status"]
    if old_status == new_status:
        return (
            application_detail(user_id, application_id),
            old_status,
            new_status,
            False,
        )

    now = utc_now()
    applied_at = application["applied_at"]
    if new_status == "applied" and not applied_at:
        applied_at = now

    with session() as connection:
        connection.execute(
            """
            UPDATE applications
            SET current_status = ?, applied_at = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (new_status, applied_at, now, application_id, user_id),
        )
        connection.execute(
            """
            INSERT INTO status_events (
                application_id, from_status, to_status, source, note, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (application_id, old_status, new_status, source, note, now),
        )

    return application_detail(user_id, application_id), old_status, new_status, True


def add_application_note(user_id: int, application_id: int, note: str) -> dict:
    note = note.strip()
    if not note:
        raise CRMError("A note is required.")

    application = get_application(user_id, application_id)
    entry = f"[{utc_now()}] {note}"
    notes = f"{application['notes']}\n{entry}" if application["notes"] else entry

    with session() as connection:
        connection.execute(
            """
            UPDATE applications
            SET notes = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (notes, utc_now(), application_id, user_id),
        )
    return application_detail(user_id, application_id)


def delete_application(user_id: int, application_id: int) -> None:
    application = get_application(user_id, application_id)
    job_posting_id = application["job_posting_id"]
    with session() as connection:
        # status_events and follow_ups cascade via application_id; evaluations
        # and match_reports reference job_postings, so remove them explicitly
        # to avoid leaving orphaned data behind.
        connection.execute(
            "DELETE FROM evaluations WHERE user_id = ? AND job_posting_id = ?",
            (user_id, job_posting_id),
        )
        connection.execute(
            "DELETE FROM match_reports WHERE user_id = ? AND job_posting_id = ?",
            (user_id, job_posting_id),
        )
        connection.execute(
            "DELETE FROM applications WHERE id = ? AND user_id = ?",
            (application_id, user_id),
        )


def application_stats(user_id: int) -> dict:
    with session() as connection:
        total = connection.execute(
            "SELECT COUNT(*) FROM applications WHERE user_id = ?",
            (user_id,),
        ).fetchone()[0]
        rows = connection.execute(
            """
            SELECT current_status, COUNT(*) AS count
            FROM applications
            WHERE user_id = ?
            GROUP BY current_status
            ORDER BY count DESC, current_status
            """,
            (user_id,),
        ).fetchall()
    return {
        "total": total,
        "by_status": {row["current_status"]: row["count"] for row in rows},
    }


def save_evaluation(
    user_id: int,
    job_posting_id: int,
    report: str,
    score: int | None = None,
    decision: str = "unknown",
    legitimacy: str = "unknown",
) -> dict:
    now = utc_now()
    with session() as connection:
        connection.execute(
            """
            INSERT INTO evaluations (
                user_id, job_posting_id, score, decision, legitimacy,
                report, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id, job_posting_id) DO UPDATE SET
                score = excluded.score,
                decision = excluded.decision,
                legitimacy = excluded.legitimacy,
                report = excluded.report,
                updated_at = excluded.updated_at
            """,
            (
                user_id,
                job_posting_id,
                score,
                decision,
                legitimacy,
                report,
                now,
                now,
            ),
        )
        return dict(
            connection.execute(
                """
                SELECT * FROM evaluations
                WHERE user_id = ? AND job_posting_id = ?
                """,
                (user_id, job_posting_id),
            ).fetchone()
        )


def latest_evaluation(user_id: int, job_posting_id: int) -> dict | None:
    with session() as connection:
        row = connection.execute(
            """
            SELECT * FROM evaluations
            WHERE user_id = ? AND job_posting_id = ?
            """,
            (user_id, job_posting_id),
        ).fetchone()
    return dict(row) if row else None


def evaluation_for_application(user_id: int, application_id: int) -> dict | None:
    application = get_application(user_id, application_id)
    return latest_evaluation(user_id, application["job_posting_id"])


def list_evaluations(user_id: int, limit: int = 50) -> list[dict]:
    limit = min(max(limit, 1), 100)
    with session() as connection:
        rows = connection.execute(
            """
            SELECT
                evaluations.*,
                job_postings.title,
                job_postings.company,
                job_postings.canonical_url
            FROM evaluations
            JOIN job_postings ON job_postings.id = evaluations.job_posting_id
            WHERE evaluations.user_id = ?
            ORDER BY evaluations.updated_at DESC, evaluations.id DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()
    return [dict(row) for row in rows]


def parse_due_at(raw_value: str) -> str:
    value = raw_value.strip().lower()
    now = datetime.now(timezone.utc)

    if value in {"today", "now"}:
        due_at = now
    elif value == "tomorrow":
        due_at = now + timedelta(days=1)
    elif value.endswith("d") and value[:-1].isdigit():
        due_at = now + timedelta(days=int(value[:-1]))
    elif value.isdigit():
        due_at = now + timedelta(days=int(value))
    else:
        try:
            due_at = datetime.fromisoformat(value.replace("z", "+00:00"))
        except ValueError as exc:
            raise CRMError(
                "Invalid due date. Use a day count, 'tomorrow', or YYYY-MM-DD."
            ) from exc
        if due_at.tzinfo is None:
            due_at = due_at.replace(tzinfo=timezone.utc)

    return due_at.astimezone(timezone.utc).isoformat(timespec="seconds")


def create_follow_up(
    user_id: int,
    application_id: int,
    due_at: str,
    kind: str = "general",
    message: str = "",
) -> tuple[dict, bool]:
    get_application(user_id, application_id)
    now = utc_now()

    with session() as connection:
        existing = connection.execute(
            """
            SELECT * FROM follow_ups
            WHERE user_id = ? AND application_id = ?
              AND kind = ? AND status = 'pending'
            ORDER BY due_at ASC
            LIMIT 1
            """,
            (user_id, application_id, kind),
        ).fetchone()
        if existing:
            connection.execute(
                """
                UPDATE follow_ups
                SET due_at = ?, message = ?, notified_at = NULL, updated_at = ?
                WHERE id = ?
                """,
                (due_at, message, now, existing["id"]),
            )
            return (
                dict(
                    connection.execute(
                        "SELECT * FROM follow_ups WHERE id = ?",
                        (existing["id"],),
                    ).fetchone()
                ),
                False,
            )

        cursor = connection.execute(
            """
            INSERT INTO follow_ups (
                user_id, application_id, due_at, kind, message,
                status, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)
            """,
            (user_id, application_id, due_at, kind, message, now, now),
        )
        follow_up_id = cursor.lastrowid
        return (
            dict(
                connection.execute(
                    "SELECT * FROM follow_ups WHERE id = ?",
                    (follow_up_id,),
                ).fetchone()
            ),
            True,
        )


def schedule_status_follow_up(
    user_id: int,
    application_id: int,
    status: str,
    message: str = "",
) -> tuple[dict, bool] | None:
    days = STATUS_FOLLOW_UP_DAYS.get(status)
    if days is None:
        return None

    due_at = (datetime.now(timezone.utc) + timedelta(days=days)).isoformat(
        timespec="seconds"
    )
    return create_follow_up(
        user_id,
        application_id,
        due_at,
        kind=status,
        message=message or "Follow up about this application",
    )


def list_follow_ups(
    user_id: int, status: str = "pending", limit: int = 20
) -> list[dict]:
    limit = min(max(limit, 1), 50)
    status_filter = "AND follow_ups.status = ?" if status else ""
    parameters = [user_id]
    if status:
        parameters.append(status)
    parameters.append(limit)

    with session() as connection:
        rows = connection.execute(
            f"""
            SELECT
                follow_ups.*,
                applications.current_status,
                job_postings.title,
                job_postings.company,
                job_postings.canonical_url
            FROM follow_ups
            JOIN applications ON applications.id = follow_ups.application_id
            JOIN job_postings ON job_postings.id = applications.job_posting_id
            WHERE follow_ups.user_id = ? {status_filter}
            ORDER BY follow_ups.due_at ASC, follow_ups.id ASC
            LIMIT ?
            """,
            parameters,
        ).fetchall()
    return [dict(row) for row in rows]


def due_follow_ups(now: str | None = None) -> list[dict]:
    due_before = now or utc_now()
    with session() as connection:
        rows = connection.execute(
            """
            SELECT
                follow_ups.*,
                users.telegram_user_id,
                job_postings.title,
                job_postings.company
            FROM follow_ups
            JOIN users ON users.id = follow_ups.user_id
            JOIN applications ON applications.id = follow_ups.application_id
            JOIN job_postings ON job_postings.id = applications.job_posting_id
            WHERE follow_ups.status = 'pending'
              AND follow_ups.notified_at IS NULL
              AND follow_ups.due_at <= ?
              AND users.telegram_user_id IS NOT NULL
            ORDER BY follow_ups.due_at ASC
            """,
            (due_before,),
        ).fetchall()
    return [dict(row) for row in rows]


def mark_follow_up_notified(follow_up_id: int):
    now = utc_now()
    with session() as connection:
        connection.execute(
            """
            UPDATE follow_ups
            SET notified_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (now, now, follow_up_id),
        )


def complete_follow_up(user_id: int, follow_up_id: int) -> dict:
    now = utc_now()
    with session() as connection:
        row = connection.execute(
            """
            SELECT * FROM follow_ups
            WHERE id = ? AND user_id = ?
            """,
            (follow_up_id, user_id),
        ).fetchone()
        if row is None:
            raise ApplicationNotFoundError(f"Follow-up #{follow_up_id} was not found.")

        connection.execute(
            """
            UPDATE follow_ups
            SET status = 'done', completed_at = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (now, now, follow_up_id, user_id),
        )
        return dict(
            connection.execute(
                "SELECT * FROM follow_ups WHERE id = ?",
                (follow_up_id,),
            ).fetchone()
        )


# ---------- invites and membership ----------


def set_match_feedback(
    user_id: int, job_posting_id: int, profile_version: int, feedback: str | None
) -> dict:
    if feedback not in {None, "up", "down"}:
        raise CRMError("Feedback must be 'up' or 'down'.")
    with session() as connection:
        row = connection.execute(
            """
            SELECT id FROM match_reports
            WHERE user_id = ? AND job_posting_id = ? AND profile_version = ?
            """,
            (user_id, job_posting_id, profile_version),
        ).fetchone()
        if row is None:
            raise CRMError("No match report found to rate.")
        connection.execute(
            "UPDATE match_reports SET feedback = ? WHERE id = ?",
            (feedback, row["id"]),
        )
        return dict(
            connection.execute(
                "SELECT * FROM match_reports WHERE id = ?", (row["id"],)
            ).fetchone()
        )


def create_invite_code(
    created_by: int,
    max_uses: int = 1,
    expires_in_days: int | None = None,
    note: str = "",
) -> dict:
    code = secrets.token_urlsafe(6).replace("-", "").replace("_", "")[:8].upper()
    expires_at = None
    if expires_in_days:
        expires_at = (
            datetime.now(timezone.utc) + timedelta(days=expires_in_days)
        ).isoformat(timespec="seconds")
    with session() as connection:
        cursor = connection.execute(
            """
            INSERT INTO invite_codes (
                code, max_uses, note, expires_at, created_by, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (
                code,
                max(1, min(max_uses, 100)),
                note,
                expires_at,
                created_by,
                utc_now(),
            ),
        )
        return dict(
            connection.execute(
                "SELECT * FROM invite_codes WHERE id = ?", (cursor.lastrowid,)
            ).fetchone()
        )


def list_invite_codes() -> list[dict]:
    with session() as connection:
        rows = connection.execute(
            "SELECT * FROM invite_codes ORDER BY created_at DESC, id DESC LIMIT 200"
        ).fetchall()
    return [dict(row) for row in rows]


def revoke_invite_code(invite_id: int) -> dict:
    with session() as connection:
        connection.execute(
            "UPDATE invite_codes SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL",
            (utc_now(), invite_id),
        )
        row = connection.execute(
            "SELECT * FROM invite_codes WHERE id = ?", (invite_id,)
        ).fetchone()
    if row is None:
        raise CRMError(f"Invite #{invite_id} was not found.")
    return dict(row)


def validate_invite_code(code: str) -> dict:
    normalized = code.strip().upper()
    if not normalized:
        raise CRMError("An invite code is required.")
    with session() as connection:
        row = connection.execute(
            "SELECT * FROM invite_codes WHERE code = ?", (normalized,)
        ).fetchone()
        if row is None:
            raise CRMError("The invite code is invalid.")
        if row["revoked_at"]:
            raise CRMError("This invite code has been revoked.")
        if row["expires_at"] and row["expires_at"] < utc_now():
            raise CRMError("This invite code has expired.")
        if row["used_count"] >= row["max_uses"]:
            raise CRMError("This invite code has already been used.")
        connection.execute(
            "UPDATE invite_codes SET used_count = used_count + 1 WHERE id = ?",
            (row["id"],),
        )
        return dict(row)


def list_members() -> list[dict]:
    with session() as connection:
        rows = connection.execute(
            """
            SELECT
                users.id, users.email, users.display_name, users.role,
                users.membership_status, users.created_at
            FROM users
            ORDER BY users.created_at DESC, users.id DESC
            LIMIT 500
            """
        ).fetchall()
    return [dict(row) for row in rows]


def set_membership_status(user_id: int, status: str) -> dict:
    if status not in {"active", "suspended"}:
        raise CRMError("Status must be active or suspended.")
    with session() as connection:
        connection.execute(
            "UPDATE users SET membership_status = ?, updated_at = ? WHERE id = ?",
            (status, utc_now(), user_id),
        )
        row = connection.execute(
            "SELECT * FROM users WHERE id = ?", (user_id,)
        ).fetchone()
    if row is None:
        raise CRMError(f"User #{user_id} was not found.")
    return dict(row)
