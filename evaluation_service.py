import logging
from typing import Literal

from langchain.agents import create_agent
from langchain_core.messages import HumanMessage
from pydantic import BaseModel, Field

from agent_service import get_llm

logger = logging.getLogger(__name__)


class JobEvaluation(BaseModel):
    score: int | None = Field(
        default=None, ge=0, le=100, description="Estimated fit score from 0 to 100"
    )
    decision: Literal["apply", "consider", "research", "skip", "unknown"] = "unknown"
    legitimacy: Literal["high_confidence", "caution", "suspicious", "unknown"] = (
        "unknown"
    )
    summary: str = Field(default="", description="Short explanation of the assessment")
    matched_requirements: list[str] = Field(default_factory=list)
    missing_requirements: list[str] = Field(default_factory=list)
    risks: list[str] = Field(default_factory=list)
    next_steps: list[str] = Field(default_factory=list)


def evaluate_job_posting(job_posting: dict) -> JobEvaluation:
    prompt = f"""
Evaluate this job posting using only the supplied fields. Do not invent salary,
posting dates, requirements, candidate experience, or company information. If a
fact is missing, explicitly say it is unavailable.

Title: {job_posting.get("title") or "Unavailable"}
Company: {job_posting.get("company") or "Unavailable"}
Location: {job_posting.get("location") or "Unavailable"}
Requirements: {job_posting.get("requirements") or "Unavailable"}
URL: {job_posting.get("canonical_url") or "Unavailable"}

Return a practical evaluation for a job seeker:
- score: estimate relevance only when enough information exists
- decision: apply, consider, research, or skip; use unknown if there is too little data
- legitimacy: identify warning signs only when supported by the supplied fields
- matched_requirements: requirements clearly present in the posting
- missing_requirements: important information absent from the posting
- risks: possible concerns for the applicant
- next_steps: concrete actions the applicant should take
""".strip()
    agent = create_agent(model=get_llm(), tools=[], response_format=JobEvaluation)
    result = agent.invoke({"messages": [HumanMessage(content=prompt)]})
    return result["structured_response"]


def deserialize_evaluation(report: str) -> JobEvaluation | None:
    try:
        return JobEvaluation.model_validate_json(report)
    except Exception:
        logger.exception("Stored job evaluation could not be parsed")
        return None


def format_evaluation_report(
    evaluation: JobEvaluation, job_posting: dict | None = None
) -> str:
    title = "Job evaluation"
    if job_posting:
        title = f"Job evaluation: {job_posting.get('title') or job_posting.get('canonical_url')}"

    lines = [title]
    if evaluation.score is not None:
        lines.append(f"Score: {evaluation.score}/100")
    lines.append(f"Decision: {evaluation.decision.replace('_', ' ')}")
    lines.append(f"Legitimacy: {evaluation.legitimacy.replace('_', ' ')}")
    if evaluation.summary:
        lines.extend(["", evaluation.summary])

    sections = [
        ("Matched requirements", evaluation.matched_requirements),
        ("Missing information", evaluation.missing_requirements),
        ("Risks", evaluation.risks),
        ("Next steps", evaluation.next_steps),
    ]
    for heading, items in sections:
        if not items:
            continue
        lines.extend(["", f"{heading}:"])
        lines.extend(f"- {item}" for item in items)

    return "\n".join(lines)
