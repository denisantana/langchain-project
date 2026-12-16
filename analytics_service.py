from collections import Counter
from datetime import datetime, timezone

from crm_service import session

RESPONSE_STATUSES = {
    "recruiter_contact",
    "hr_interview",
    "technical_interview",
    "offer",
    "rejected",
}
INTERVIEW_STATUSES = {"hr_interview", "technical_interview"}
SUBMITTED_STATUSES = {
    "applied",
    "recruiter_contact",
    "hr_interview",
    "technical_interview",
    "offer",
    "rejected",
    "withdrawn",
}
FUNNEL_STATUSES = [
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
]


def parse_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)


def days_between(start: datetime | None, end: datetime | None) -> float | None:
    if not start or not end or end < start:
        return None
    return round((end - start).total_seconds() / 86400, 2)


def percentage(part: int, total: int) -> float:
    return round((part / total) * 100, 1) if total else 0.0


def first_event_time(events: list[dict], statuses: set[str]) -> datetime | None:
    for event in events:
        if event["to_status"] in statuses:
            return parse_timestamp(event["created_at"])
    return None


def load_application_events(user_id: int) -> tuple[list[dict], dict[int, list[dict]]]:
    with session() as connection:
        applications = [
            dict(row)
            for row in connection.execute(
                """
                SELECT
                    applications.id,
                    applications.current_status,
                    applications.applied_at,
                    applications.created_at,
                    job_postings.title,
                    job_postings.company,
                    job_postings.source_site,
                    job_postings.canonical_url
                FROM applications
                JOIN job_postings ON job_postings.id = applications.job_posting_id
                WHERE applications.user_id = ?
                ORDER BY applications.created_at ASC, applications.id ASC
                """,
                (user_id,),
            ).fetchall()
        ]
        events = [
            dict(row)
            for row in connection.execute(
                """
                SELECT
                    status_events.application_id,
                    status_events.from_status,
                    status_events.to_status,
                    status_events.created_at,
                    status_events.note
                FROM status_events
                JOIN applications ON applications.id = status_events.application_id
                WHERE applications.user_id = ?
                ORDER BY status_events.application_id,
                         status_events.created_at,
                         status_events.id
                """,
                (user_id,),
            ).fetchall()
        ]

    events_by_application = {}
    for event in events:
        events_by_application.setdefault(event["application_id"], []).append(event)
    return applications, events_by_application


def application_facts(application: dict, events: list[dict]) -> dict:
    reached_statuses = {application["current_status"]}
    reached_statuses.update(event["to_status"] for event in events)
    if application.get("applied_at"):
        reached_statuses.add("applied")

    applied_at = parse_timestamp(application.get("applied_at")) or first_event_time(
        events, {"applied"}
    )
    responded_at = first_event_time(events, RESPONSE_STATUSES)
    interviewed_at = first_event_time(events, INTERVIEW_STATUSES)
    rejected_events = [event for event in events if event["to_status"] == "rejected"]
    rejected_at = (
        parse_timestamp(rejected_events[0]["created_at"]) if rejected_events else None
    )

    submitted = bool(
        application.get("applied_at")
        or reached_statuses.intersection(SUBMITTED_STATUSES)
    )
    responded = bool(reached_statuses.intersection(RESPONSE_STATUSES))
    interviewed = bool(reached_statuses.intersection(INTERVIEW_STATUSES))

    return {
        "submitted": submitted,
        "responded": responded,
        "interviewed": interviewed,
        "offered": "offer" in reached_statuses,
        "rejected": "rejected" in reached_statuses,
        "withdrawn": "withdrawn" in reached_statuses,
        "applied_at": applied_at,
        "responded_at": responded_at,
        "interviewed_at": interviewed_at,
        "rejected_at": rejected_at,
        "days_to_response": days_between(applied_at, responded_at),
        "days_to_rejection": days_between(applied_at, rejected_at),
        "rejection_stage": (
            rejected_events[0].get("from_status") or "unknown"
            if rejected_events
            else ""
        ),
        "reached_statuses": reached_statuses,
    }


def crm_analytics(user_id: int) -> dict:
    applications, events_by_application = load_application_events(user_id)
    facts_by_application = {
        application["id"]: application_facts(
            application, events_by_application.get(application["id"], [])
        )
        for application in applications
    }

    total = len(applications)
    submitted = [
        application
        for application in applications
        if facts_by_application[application["id"]]["submitted"]
    ]
    responded = [
        application
        for application in submitted
        if facts_by_application[application["id"]]["responded"]
    ]
    interviewed = [
        application
        for application in submitted
        if facts_by_application[application["id"]]["interviewed"]
    ]
    offers = [
        application
        for application in submitted
        if facts_by_application[application["id"]]["offered"]
    ]
    rejected = [
        application
        for application in submitted
        if facts_by_application[application["id"]]["rejected"]
    ]

    response_times = [
        facts["days_to_response"]
        for facts in facts_by_application.values()
        if facts["days_to_response"] is not None
    ]
    rejection_times = [
        facts["days_to_rejection"]
        for facts in facts_by_application.values()
        if facts["days_to_rejection"] is not None
    ]

    site_stats = {}
    rejection_stage_counts = Counter()
    rejection_site_counts = Counter()
    ever_reached_counts = Counter()
    current_status_counts = Counter()

    for application in applications:
        facts = facts_by_application[application["id"]]
        source_site = application.get("source_site") or "unknown"
        site = site_stats.setdefault(
            source_site,
            {
                "site": source_site,
                "submitted": 0,
                "responses": 0,
                "interviews": 0,
                "offers": 0,
                "rejections": 0,
            },
        )

        current_status_counts[application["current_status"]] += 1
        for status in facts["reached_statuses"]:
            ever_reached_counts[status] += 1

        if not facts["submitted"]:
            continue

        site["submitted"] += 1
        site["responses"] += int(facts["responded"])
        site["interviews"] += int(facts["interviewed"])
        site["offers"] += int(facts["offered"])
        site["rejections"] += int(facts["rejected"])

        if facts["rejected"]:
            rejection_stage_counts[facts["rejection_stage"] or "unknown"] += 1
            rejection_site_counts[source_site] += 1

    for site in site_stats.values():
        site["response_rate"] = percentage(site["responses"], site["submitted"])
        site["interview_rate"] = percentage(site["interviews"], site["submitted"])
        site["offer_rate"] = percentage(site["offers"], site["submitted"])
        site["rejection_rate"] = percentage(site["rejections"], site["submitted"])

    best_sites = sorted(
        site_stats.values(),
        key=lambda site: (
            site["interview_rate"],
            site["response_rate"],
            site["submitted"],
        ),
        reverse=True,
    )

    return {
        "totals": {
            "tracked": total,
            "submitted": len(submitted),
            "responses": len(responded),
            "interviews": len(interviewed),
            "offers": len(offers),
            "rejections": len(rejected),
        },
        "rates": {
            "response_rate": percentage(len(responded), len(submitted)),
            "interview_conversion": percentage(len(interviewed), len(submitted)),
            "response_to_interview": percentage(len(interviewed), len(responded)),
            "offer_conversion": percentage(len(offers), len(interviewed)),
            "rejection_rate": percentage(len(rejected), len(submitted)),
        },
        "timing": {
            "responses_measured": len(response_times),
            "average_days_to_response": (
                round(sum(response_times) / len(response_times), 1)
                if response_times
                else None
            ),
            "rejections_measured": len(rejection_times),
            "average_days_to_rejection": (
                round(sum(rejection_times) / len(rejection_times), 1)
                if rejection_times
                else None
            ),
        },
        "funnel": {
            "current": dict(current_status_counts),
            "ever_reached": {
                status: ever_reached_counts.get(status, 0) for status in FUNNEL_STATUSES
            },
        },
        "sites": best_sites,
        "rejections": {
            "by_stage": dict(rejection_stage_counts),
            "by_site": dict(rejection_site_counts),
        },
    }
