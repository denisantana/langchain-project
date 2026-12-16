import asyncio
import hmac
import json
import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from dotenv import load_dotenv
from fastapi import APIRouter, BackgroundTasks, Header, HTTPException, Request

from agent_service import run_job_search
from analytics_service import crm_analytics
from auth_service import (
    AuthError,
    consume_telegram_link_code,
    telegram_user_is_authorized,
)
from crm_service import (
    VALID_STATUSES,
    CRMError,
    add_application_note,
    application_detail,
    application_stats,
    change_application_status,
    complete_follow_up,
    create_application_for_posting,
    create_follow_up,
    due_follow_ups,
    ensure_user,
    get_job_posting,
    latest_evaluation,
    list_applications,
    list_follow_ups,
    mark_follow_up_notified,
    parse_due_at,
    save_evaluation,
    save_job_for_user,
    schedule_status_follow_up,
    upsert_job_posting,
)
from evaluation_service import (
    deserialize_evaluation,
    evaluate_job_posting,
    format_evaluation_report,
)

load_dotenv()

logger = logging.getLogger(__name__)
router = APIRouter()

TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "")
TELEGRAM_WEBHOOK_SECRET = os.getenv("TELEGRAM_WEBHOOK_SECRET", "")


def parse_user_ids(raw_value: str) -> set[int]:
    user_ids = set()
    for value in raw_value.split(","):
        value = value.strip()
        if not value:
            continue
        try:
            user_ids.add(int(value))
        except ValueError:
            logger.warning(
                "Ignoring non-numeric Telegram user ID in TELEGRAM_ALLOWED_USERS"
            )
    return user_ids


TELEGRAM_ALLOWED_USERS = parse_user_ids(os.getenv("TELEGRAM_ALLOWED_USERS", ""))

CONTENT_PATH = Path(__file__).with_name("bot_content.json")
BOT_CONTENT = json.loads(CONTENT_PATH.read_text(encoding="utf-8"))
COMMUNITY_RULES = BOT_CONTENT.get("rules", [])

COMMAND_HANDLERS = {}
search_lock = asyncio.Lock()


def command(name, description, restricted=False, allow_group=True):
    def decorator(function):
        COMMAND_HANDLERS[name] = {
            "handler": function,
            "description": description,
            "restricted": restricted,
            "allow_group": allow_group,
        }
        return function

    return decorator


def split_message(text: str, size: int = 3900) -> list[str]:
    return [text[index : index + size] for index in range(0, len(text), size)] or [""]


async def telegram_api(client: httpx.AsyncClient, method: str, payload: dict):
    response = await client.post(
        f"https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/{method}",
        json=payload,
    )
    if response.status_code >= 400:
        raise RuntimeError(
            f"Telegram API {method} failed with HTTP {response.status_code}"
        )

    data = response.json()
    if not data.get("ok"):
        raise RuntimeError(f"Telegram API {method} returned an unsuccessful response")
    return data.get("result")


async def send_message(
    client: httpx.AsyncClient,
    chat_id: int,
    text: str,
    reply_markup: dict | None = None,
):
    payload = {
        "chat_id": chat_id,
        "text": text,
    }
    if reply_markup:
        payload["reply_markup"] = reply_markup
    return await telegram_api(client, "sendMessage", payload)


async def answer_callback_query(
    client: httpx.AsyncClient, callback_query_id: str, text: str
):
    return await telegram_api(
        client,
        "answerCallbackQuery",
        {
            "callback_query_id": callback_query_id,
            "text": text,
        },
    )


async def send_long_message(client: httpx.AsyncClient, chat_id: int, text: str):
    for part in split_message(text):
        await send_message(client, chat_id, part)


def format_search_result(result) -> str:
    sections = [result.answer or "Search completed."]

    if not result.jobs:
        sections.append("No job postings were found.")
        return "\n\n".join(sections)

    for index, job in enumerate(result.jobs, start=1):
        sections.append(format_job_card(job, index))

    return "\n\n".join(sections)


def format_job_card(job, index: int) -> str:
    lines = [f"{index}. {job.title}"]
    if job.company:
        lines.append(f"Company: {job.company}")
    if job.location:
        lines.append(f"Location: {job.location}")
    if job.requirements:
        lines.append(f"Requirements: {job.requirements}")
    if job.url:
        lines.append(job.url)
    return "\n".join(lines)


def job_action_keyboard(job_posting_id: int) -> dict:
    return {
        "inline_keyboard": [
            [
                {
                    "text": "Save",
                    "callback_data": f"crm:save:{job_posting_id}",
                },
                {
                    "text": "Evaluate",
                    "callback_data": f"crm:eval:{job_posting_id}",
                },
            ]
        ]
    }


def follow_up_keyboard(application_id: int) -> dict:
    return {
        "inline_keyboard": [
            [
                {
                    "text": "Follow up in 7 days",
                    "callback_data": f"crm:followup:{application_id}",
                }
            ]
        ]
    }


async def handle_telegram_link(
    client,
    chat_id,
    args,
    telegram_user,
    context,
):
    if context.get("chat_type") != "private":
        await send_message(
            client,
            chat_id,
            "Open this link in a private chat with the bot to connect Telegram.",
        )
        return

    code = args.strip()
    if code.lower().startswith("link_"):
        code = code[5:]
    try:
        user = consume_telegram_link_code(code, telegram_user)
    except AuthError as exc:
        await send_message(client, chat_id, str(exc))
        return

    name = user.get("display_name") or user.get("email") or "your account"
    await send_message(
        client,
        chat_id,
        f"Telegram connected successfully to {name}.\n\n"
        "You can now use the bot commands for this CRM account.",
    )


@command("/start", "Start the bot and show basic information")
async def start_command(client, chat_id, user_id, args, telegram_user, context):
    if args.strip().lower().startswith("link_"):
        await handle_telegram_link(client, chat_id, args, telegram_user, context)
        return

    await send_message(
        client,
        chat_id,
        "Welcome to the community bot!\n\n"
        "Use /help to see the available commands.\n"
        f"Your Telegram user ID is: {user_id}",
    )


@command(
    "/link_telegram",
    "Connect Telegram to your web account: /link_telegram <code>",
    allow_group=False,
)
async def link_telegram_command(client, chat_id, user_id, args, telegram_user, context):
    await handle_telegram_link(client, chat_id, args, telegram_user, context)


@command("/help", "Show available commands")
async def help_command(client, chat_id, user_id, args, telegram_user, context):
    lines = ["Available commands:"]
    for name, spec in sorted(COMMAND_HANDLERS.items()):
        lines.append(f"{name} — {spec['description']}")

    lines.extend(
        [
            "",
            "Examples:",
            "/search AI engineer jobs that mention LangChain in Jakarta",
            "/save_job https://example.com/job | AI Engineer | Example Corp | Jakarta",
            "/applications",
            "/status 1 applied",
            "/evaluate 1",
            "/followup 1 tomorrow Check recruiter response",
            "/analytics",
            "/link_telegram A7K4-Q9M2",
        ]
    )
    await send_long_message(client, chat_id, "\n".join(lines))


@command("/rules", "Show the community rules", allow_group=False)
async def rules_command(client, chat_id, user_id, args, telegram_user, context):
    if not COMMUNITY_RULES:
        await send_message(client, chat_id, "No community rules have been configured.")
        return

    lines = ["Community rules:"]
    for index, rule in enumerate(COMMUNITY_RULES, start=1):
        lines.append(f"{index}. {rule}")
    await send_long_message(client, chat_id, "\n".join(lines))


@command(
    "/search",
    "Search job postings. Example: /search AI engineer jobs in Jakarta",
    restricted=True,
    allow_group=False,
)
async def search_command(client, chat_id, user_id, args, telegram_user, context):
    query = args.strip()
    if not query:
        await send_message(
            client,
            chat_id,
            "Usage:\n/search AI engineer jobs that mention LangChain in Jakarta",
        )
        return

    await send_message(
        client,
        chat_id,
        "On it — searching the web for you. Give me about a minute…",
    )

    try:
        async with search_lock:
            result = await asyncio.to_thread(
                run_job_search,
                query,
                "linkedin.com",
                3,
            )
    except Exception:
        logger.exception("Telegram job search failed")
        await send_message(
            client,
            chat_id,
            "Search failed. Please try again or check the server logs.",
        )
        return

    await send_message(
        client,
        chat_id,
        result.answer or "Search completed.",
    )
    if not result.jobs:
        await send_message(client, chat_id, "No job postings were found.")
        return

    for index, job in enumerate(result.jobs, start=1):
        reply_markup = None
        try:
            job_posting = upsert_job_posting(
                job.url,
                title=job.title,
                company=job.company,
                location=job.location,
                requirements=job.requirements,
            )
            reply_markup = job_action_keyboard(job_posting["id"])
        except CRMError:
            logger.warning("Search result has an unusable job URL: %s", job.url)

        await send_message(
            client,
            chat_id,
            format_job_card(job, index),
            reply_markup=reply_markup,
        )


def telegram_display_name(telegram_user: dict) -> str:
    names = [
        telegram_user.get("first_name", ""),
        telegram_user.get("last_name", ""),
    ]
    full_name = " ".join(name for name in names if name).strip()
    return full_name or telegram_user.get("username", "")


def ensure_crm_user(user_id: int, telegram_user: dict) -> dict:
    return ensure_user(
        telegram_user_id=user_id,
        telegram_username=telegram_user.get("username", ""),
        display_name=telegram_display_name(telegram_user),
    )


def parse_save_job_input(args: str) -> tuple[str, str, str, str]:
    if not args.strip():
        raise CRMError(
            "Usage:\n"
            "/save_job <url>\n"
            "/save_job <url> | <title> | <company> | <location>"
        )

    if "|" in args:
        parts = [part.strip() for part in args.split("|")]
        url = parts[0] if parts else ""
        title = parts[1] if len(parts) > 1 else ""
        company = parts[2] if len(parts) > 2 else ""
        location = parts[3] if len(parts) > 3 else ""
        return url, title, company, location

    url, _, title = args.partition(" ")
    return url.strip(), title.strip(), "", ""


def application_title(application: dict) -> str:
    return (
        application.get("title")
        or application.get("company")
        or application.get("source_site")
        or application.get("canonical_url")
        or "Untitled job"
    )


def status_label(status: str) -> str:
    return status.replace("_", " ")


def format_application_summary(application: dict) -> str:
    lines = [
        f"#{application['id']} {application_title(application)}",
        f"Status: {status_label(application['current_status'])}",
    ]
    if application.get("company") and application.get("title"):
        lines.append(f"Company: {application['company']}")
    if application.get("location"):
        lines.append(f"Location: {application['location']}")
    if application.get("requirements"):
        lines.append(f"Requirements: {application['requirements']}")
    if application.get("source_site"):
        lines.append(f"Source: {application['source_site']}")
    lines.append(application["canonical_url"])
    return "\n".join(lines)


def format_application_detail(application: dict) -> str:
    sections = [format_application_summary(application)]

    if application.get("applied_at"):
        sections.append(f"Applied at: {application['applied_at']}")
    if application.get("notes"):
        sections.append(f"Notes:\n{application['notes']}")

    events = application.get("events", [])
    if events:
        lines = ["Status history:"]
        for event in events:
            old_status = status_label(event["from_status"] or "created")
            new_status = status_label(event["to_status"])
            line = f"- {event['created_at']}: {old_status} → {new_status}"
            if event.get("note"):
                line += f" — {event['note']}"
            lines.append(line)
        sections.append("\n".join(lines))

    return "\n\n".join(sections)


def parse_application_id(raw_value: str, usage: str) -> int:
    try:
        application_id = int(raw_value)
    except (TypeError, ValueError) as exc:
        raise CRMError(f"Usage: {usage}") from exc
    if application_id <= 0:
        raise CRMError("The application ID must be a positive number.")
    return application_id


@command(
    "/save_job",
    "Save a job to your tracker: /save_job <url> [| title | company | location]",
    restricted=True,
    allow_group=False,
)
async def save_job_command(client, chat_id, user_id, args, telegram_user, context):
    url, title, company, location = parse_save_job_input(args)
    user = ensure_crm_user(user_id, telegram_user)
    application, created = save_job_for_user(
        user["id"], url, title=title, company=company, location=location
    )

    heading = "Job saved." if created else "This job is already in your tracker."
    await send_message(
        client,
        chat_id,
        f"{heading}\n\n{format_application_detail(application)}",
    )


@command(
    "/applications",
    "List your tracked applications: /applications [limit]",
    restricted=True,
    allow_group=False,
)
async def applications_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    limit = 10
    if args.strip():
        try:
            limit = int(args.strip())
        except ValueError as exc:
            raise CRMError("Usage: /applications [limit]") from exc

    applications = list_applications(user["id"], limit=limit)
    if not applications:
        await send_message(
            client,
            chat_id,
            "You have no tracked applications yet.\n\n"
            "Save one with /save_job <job-url>.",
        )
        return

    sections = [f"Your tracked applications ({len(applications)} shown):"]
    sections.extend(format_application_summary(item) for item in applications)
    sections.append("Use /application <id> to view details.")
    await send_long_message(client, chat_id, "\n\n".join(sections))


@command(
    "/application",
    "Show one tracked application: /application <id>",
    restricted=True,
    allow_group=False,
)
async def application_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    application_id = parse_application_id(args.strip(), "/application <application-id>")
    application = application_detail(user["id"], application_id)
    await send_long_message(client, chat_id, format_application_detail(application))


@command(
    "/status",
    "Update application status: /status <id> <status> [note]",
    restricted=True,
    allow_group=False,
)
async def status_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    application_id_raw, _, remaining = args.strip().partition(" ")
    status, _, note = remaining.partition(" ")
    application_id = parse_application_id(
        application_id_raw, "/status <application-id> <status> [note]"
    )

    if not status:
        valid = ", ".join(sorted(VALID_STATUSES))
        raise CRMError(f"Usage: /status <id> <status> [note]\nValid: {valid}")

    application, old_status, new_status, changed = change_application_status(
        user["id"], application_id, status, note=note.strip()
    )

    follow_up_note = ""
    if changed:
        scheduled = schedule_status_follow_up(
            user["id"],
            application_id,
            new_status,
            message=f"Follow up on {application_title(application)}",
        )
        if scheduled:
            follow_up, _ = scheduled
            follow_up_note = (
                f"\n\nFollow-up reminder scheduled for {follow_up['due_at']} UTC."
            )

    if changed:
        heading = (
            f"Status updated: {status_label(old_status)} → "
            f"{status_label(new_status)}"
        )
    else:
        heading = (
            f"Application #{application_id} is already {status_label(new_status)}."
        )
    await send_message(
        client,
        chat_id,
        f"{heading}\n\n{format_application_detail(application)}{follow_up_note}",
    )


@command(
    "/note",
    "Add a note to an application: /note <id> <note>",
    restricted=True,
    allow_group=False,
)
async def note_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    application_id_raw, _, note = args.strip().partition(" ")
    application_id = parse_application_id(
        application_id_raw, "/note <application-id> <note>"
    )
    application = add_application_note(user["id"], application_id, note)
    await send_message(
        client,
        chat_id,
        f"Note added to application #{application_id}.\n\n"
        f"{format_application_detail(application)}",
    )


@command(
    "/stats",
    "Show your application funnel statistics",
    restricted=True,
    allow_group=False,
)
async def stats_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    stats = application_stats(user["id"])
    lines = [f"Total tracked applications: {stats['total']}"]

    if stats["by_status"]:
        lines.append("")
        lines.append("By status:")
        for status, count in stats["by_status"].items():
            lines.append(f"- {status_label(status)}: {count}")
    else:
        lines.append("Save a job with /save_job <url> to start tracking.")

    await send_message(client, chat_id, "\n".join(lines))


@command(
    "/analytics",
    "Show response, interview, timing, site, and rejection analytics",
    restricted=True,
    allow_group=False,
)
async def analytics_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    analytics = crm_analytics(user["id"])
    totals = analytics["totals"]
    rates = analytics["rates"]
    timing = analytics["timing"]

    lines = [
        "Application analytics",
        "",
        f"Tracked: {totals['tracked']}",
        f"Submitted: {totals['submitted']}",
    ]
    if not totals["submitted"]:
        lines.append(
            "Move an application to 'applied' to calculate response analytics."
        )
    else:
        lines.extend(
            [
                f"Responses: {totals['responses']}/{totals['submitted']} "
                f"({rates['response_rate']}%)",
                f"Interviews: {totals['interviews']}/{totals['submitted']} "
                f"({rates['interview_conversion']}%)",
                f"Response → interview: {rates['response_to_interview']}%",
                f"Interview → offer: {rates['offer_conversion']}%",
                f"Rejections: {totals['rejections']}/{totals['submitted']} "
                f"({rates['rejection_rate']}%)",
            ]
        )
        if timing["average_days_to_response"] is not None:
            lines.append(
                "Average time to response: "
                f"{timing['average_days_to_response']} days "
                f"({timing['responses_measured']} measured)"
            )
        if timing["average_days_to_rejection"] is not None:
            lines.append(
                "Average time to rejection: "
                f"{timing['average_days_to_rejection']} days "
                f"({timing['rejections_measured']} measured)"
            )

    submitted_sites = [site for site in analytics["sites"] if site["submitted"] > 0][:3]
    if submitted_sites:
        lines.extend(["", "Best-performing sites:"])
        for site in submitted_sites:
            lines.append(
                f"- {site['site']}: {site['interview_rate']}% interviews, "
                f"{site['response_rate']}% responses ({site['submitted']} submitted)"
            )

    rejection_stages = sorted(
        analytics["rejections"]["by_stage"].items(),
        key=lambda item: item[1],
        reverse=True,
    )
    if rejection_stages:
        lines.extend(["", "Rejection patterns:"])
        for stage, count in rejection_stages[:4]:
            lines.append(f"- {status_label(stage)}: {count}")

    await send_long_message(client, chat_id, "\n".join(lines))


def format_follow_up(follow_up: dict) -> str:
    title = follow_up.get("title") or follow_up.get("company") or "Tracked application"
    lines = [
        f"#{follow_up['id']} Application #{follow_up['application_id']} — {title}",
        f"Due: {follow_up['due_at']} UTC",
        f"Type: {status_label(follow_up['kind'])}",
    ]
    if follow_up.get("message"):
        lines.append(f"Message: {follow_up['message']}")
    return "\n".join(lines)


async def evaluation_report_for_job(user: dict, job_posting: dict) -> str:
    stored = latest_evaluation(user["id"], job_posting["id"])
    if stored:
        evaluation = deserialize_evaluation(stored["report"])
        if evaluation:
            return format_evaluation_report(evaluation, job_posting)
        return stored["report"]

    evaluation = await asyncio.to_thread(evaluate_job_posting, job_posting)
    save_evaluation(
        user["id"],
        job_posting["id"],
        report=evaluation.model_dump_json(),
        score=evaluation.score,
        decision=evaluation.decision,
        legitimacy=evaluation.legitimacy,
    )
    return format_evaluation_report(evaluation, job_posting)


@command(
    "/evaluate",
    "Evaluate a tracked application: /evaluate <application-id>",
    restricted=True,
    allow_group=False,
)
async def evaluate_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    application_id = parse_application_id(args.strip(), "/evaluate <application-id>")
    application = application_detail(user["id"], application_id)
    job_posting = get_job_posting(application["job_posting_id"])

    await send_message(client, chat_id, "Evaluating the job posting…")
    report = await evaluation_report_for_job(user, job_posting)

    if application["current_status"] == "saved":
        change_application_status(
            user["id"], application_id, "evaluated", source="telegram"
        )

    await send_long_message(
        client,
        chat_id,
        report,
    )


@command(
    "/followup",
    "Schedule a follow-up: /followup <application-id> [days|date] [message]",
    restricted=True,
    allow_group=False,
)
async def followup_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    application_id_raw, _, remainder = args.strip().partition(" ")
    application_id = parse_application_id(
        application_id_raw, "/followup <application-id> [days|date] [message]"
    )

    due_raw = "7"
    message = "Follow up about this application"
    if remainder.strip():
        due_raw, _, custom_message = remainder.partition(" ")
        if custom_message.strip():
            message = custom_message.strip()

    due_at = parse_due_at(due_raw)
    follow_up, created = create_follow_up(
        user["id"],
        application_id,
        due_at,
        kind="general",
        message=message,
    )
    verb = "scheduled" if created else "updated"
    await send_message(
        client,
        chat_id,
        f"Follow-up {verb}.\n\n{format_follow_up(follow_up)}",
    )


@command(
    "/followups",
    "List pending follow-up reminders",
    restricted=True,
    allow_group=False,
)
async def followups_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    follow_ups = list_follow_ups(user["id"])
    if not follow_ups:
        await send_message(client, chat_id, "You have no pending follow-ups.")
        return

    sections = ["Pending follow-ups:"]
    sections.extend(format_follow_up(item) for item in follow_ups)
    sections.append("Use /followup_done <id> when finished.")
    await send_long_message(client, chat_id, "\n\n".join(sections))


@command(
    "/followup_done",
    "Mark a follow-up as done: /followup_done <id>",
    restricted=True,
    allow_group=False,
)
async def followup_done_command(client, chat_id, user_id, args, telegram_user, context):
    user = ensure_crm_user(user_id, telegram_user)
    follow_up_id = parse_application_id(args.strip(), "/followup_done <follow-up-id>")
    follow_up = complete_follow_up(user["id"], follow_up_id)
    await send_message(
        client,
        chat_id,
        f"Follow-up #{follow_up_id} marked as done.\n\n"
        f"{format_follow_up(follow_up)}",
    )


async def process_callback_query(update: dict, public_base_url: str):
    callback = update.get("callback_query") or {}
    callback_query_id = callback.get("id")
    telegram_user = callback.get("from", {})
    user_id = telegram_user.get("id")
    message = callback.get("message", {})
    chat = message.get("chat", {})
    chat_id = chat.get("id")
    data = callback.get("data", "")

    async with httpx.AsyncClient(timeout=30) as client:
        if not callback_query_id or not chat_id:
            return

        if chat.get("type") != "private":
            await answer_callback_query(
                client, callback_query_id, "Use the bot in a private chat."
            )
            return

        if not telegram_user_is_authorized(user_id, TELEGRAM_ALLOWED_USERS):
            await answer_callback_query(
                client, callback_query_id, "This action is restricted."
            )
            return

        try:
            parts = data.split(":")
            if len(parts) != 3 or parts[0] != "crm":
                raise CRMError("Unknown button action.")
            action, raw_target = parts[1], int(parts[2])
            user = ensure_crm_user(user_id, telegram_user)

            if action == "save":
                job_posting = get_job_posting(raw_target)
                application, created = create_application_for_posting(
                    user["id"], job_posting["id"]
                )
                await answer_callback_query(
                    client,
                    callback_query_id,
                    "Saved to your tracker" if created else "Already saved",
                )
                heading = (
                    "Job saved." if created else "This job is already in your tracker."
                )
                await send_message(
                    client,
                    chat_id,
                    f"{heading}\n\n{format_application_detail(application)}",
                    reply_markup=follow_up_keyboard(application["id"]),
                )
                return

            if action == "eval":
                job_posting = get_job_posting(raw_target)
                await answer_callback_query(
                    client, callback_query_id, "Evaluating job posting…"
                )
                report = await evaluation_report_for_job(user, job_posting)
                await send_long_message(
                    client,
                    chat_id,
                    report,
                )
                await send_message(
                    client,
                    chat_id,
                    "Actions:",
                    reply_markup=job_action_keyboard(job_posting["id"]),
                )
                return

            if action == "followup":
                application = application_detail(user["id"], raw_target)
                due_at = (datetime.now(timezone.utc) + timedelta(days=7)).isoformat(
                    timespec="seconds"
                )
                follow_up, created = create_follow_up(
                    user["id"],
                    application["id"],
                    due_at,
                    kind="general",
                    message="Follow up about this application",
                )
                await answer_callback_query(
                    client,
                    callback_query_id,
                    "Reminder scheduled" if created else "Reminder updated",
                )
                await send_message(
                    client,
                    chat_id,
                    f"Follow-up reminder:\n\n{format_follow_up(follow_up)}",
                )
                return

            raise CRMError("Unknown button action.")
        except CRMError as exc:
            await answer_callback_query(client, callback_query_id, str(exc)[:200])
        except Exception:
            logger.exception("Telegram callback action failed")
            await answer_callback_query(
                client, callback_query_id, "The action failed. Please try again."
            )


async def process_update(update: dict, public_base_url: str = ""):
    if update.get("callback_query"):
        await process_callback_query(update, public_base_url)
        return

    message = update.get("message")
    if not message:
        return

    chat = message.get("chat", {})
    chat_id = chat.get("id")
    chat_type = chat.get("type")
    user_id = message.get("from", {}).get("id")
    text = message.get("text", "").strip()

    if not chat_id or not text:
        return

    parts = text.split(maxsplit=1)
    command_token = parts[0]
    if not command_token.startswith("/"):
        if chat_type == "private":
            async with httpx.AsyncClient(timeout=30) as client:
                await send_message(
                    client,
                    chat_id,
                    "Send /help to see the available commands.",
                )
        return

    command_name = command_token.split("@", 1)[0].lower()
    args = parts[1].strip() if len(parts) > 1 else ""

    async with httpx.AsyncClient(timeout=30) as client:
        spec = COMMAND_HANDLERS.get(command_name)
        if spec is None:
            if chat_type == "private":
                await send_message(
                    client,
                    chat_id,
                    "Unknown command. Use /help to see the available commands.",
                )
            return

        if chat_type != "private" and not spec["allow_group"]:
            await send_message(
                client,
                chat_id,
                "Please use this command in a private chat with the bot.",
            )
            return

        if spec["restricted"] and not telegram_user_is_authorized(
            user_id, TELEGRAM_ALLOWED_USERS
        ):
            await send_message(
                client,
                chat_id,
                "This command is restricted. Send /start to see your Telegram user ID.",
            )
            return

        try:
            await spec["handler"](
                client,
                chat_id,
                user_id,
                args,
                message.get("from", {}),
                {
                    "public_base_url": public_base_url,
                    "chat_type": chat_type,
                },
            )
        except CRMError as exc:
            await send_message(client, chat_id, str(exc))
        except Exception:
            logger.exception("Telegram command %s failed", command_name)
            await send_message(
                client,
                chat_id,
                "The command failed. Please try again or check the server logs.",
            )


async def followup_reminder_loop():
    try:
        interval = max(int(os.getenv("FOLLOWUP_CHECK_SECONDS", "300")), 60)
    except ValueError:
        logger.warning("Invalid FOLLOWUP_CHECK_SECONDS; using 300 seconds")
        interval = 300
    await asyncio.sleep(10)

    while True:
        try:
            reminders = due_follow_ups()
            if reminders and TELEGRAM_BOT_TOKEN:
                async with httpx.AsyncClient(timeout=30) as client:
                    for reminder in reminders:
                        try:
                            await send_message(
                                client,
                                reminder["telegram_user_id"],
                                "Follow-up reminder is due:\n\n"
                                f"{format_follow_up(reminder)}",
                            )
                            mark_follow_up_notified(reminder["id"])
                        except Exception:
                            logger.exception(
                                "Failed to send follow-up reminder %s",
                                reminder["id"],
                            )
        except Exception:
            logger.exception("Follow-up reminder loop failed")

        await asyncio.sleep(max(interval, 60))


def request_public_base_url(request: Request) -> str:
    configured = os.getenv("PUBLIC_BASE_URL", "").strip().rstrip("/")
    if configured:
        return configured

    proto = request.headers.get("x-forwarded-proto", request.url.scheme)
    host = request.headers.get(
        "x-forwarded-host",
        request.headers.get("host", request.url.netloc),
    )
    root_path = request.scope.get("root_path", "").rstrip("/")
    return (
        f"{proto.split(',', 1)[0].strip()}://{host.split(',', 1)[0].strip()}{root_path}"
    )


@router.post("/api/telegram/webhook")
async def telegram_webhook(
    request: Request,
    background_tasks: BackgroundTasks,
    x_telegram_bot_api_secret_token: str | None = Header(default=None),
):
    if not TELEGRAM_BOT_TOKEN or not TELEGRAM_WEBHOOK_SECRET:
        raise HTTPException(
            status_code=503, detail="Telegram webhook is not configured"
        )

    if not x_telegram_bot_api_secret_token or not hmac.compare_digest(
        x_telegram_bot_api_secret_token,
        TELEGRAM_WEBHOOK_SECRET,
    ):
        raise HTTPException(status_code=403, detail="Forbidden")

    update = await request.json()
    background_tasks.add_task(
        process_update,
        update,
        request_public_base_url(request),
    )
    return {"ok": True}
