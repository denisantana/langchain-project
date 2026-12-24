import logging
import os
import re
import time
from concurrent.futures import ThreadPoolExecutor
from typing import List

import httpx
from dotenv import dotenv_values, load_dotenv
from langchain.agents import create_agent
from langchain.tools import tool
from langchain_core.messages import HumanMessage
from langchain_openai import ChatOpenAI
from langchain_tavily import TavilySearch
from pydantic import BaseModel, Field

load_dotenv()


class Source(BaseModel):
    """Schema for a source used by the agent."""

    title: str = Field(description="The title of the source")
    url: str = Field(description="The url of the source")


class JobPosting(BaseModel):
    """Schema for a single job posting."""

    title: str = Field(description="Job title")
    company: str = Field(description="Company name")
    location: str = Field(
        default="", description="Job location, e.g. 'Central Jakarta'"
    )
    requirements: str = Field(default="", description="Key requirements, one line")
    url: str = Field(default="", description="URL of the job posting")
    closed: bool = Field(
        default=False, description="Server-side flag; always leave false"
    )


class AgentResponse(BaseModel):
    """Schema for agent's response with answer, jobs and sources."""

    answer: str = Field(description="One-sentence overview of the search results")
    jobs: List[JobPosting] = Field(
        default_factory=list, description="List of job postings found"
    )
    sources: List[Source] = Field(
        default_factory=list, description="List of source used to generate an answer"
    )


_DEFAULT_MODELS = (
    "recursive/flint-v1.1:free",
    "nvidia/nemotron-3.5-lightning:free",
    "nvidia/nemotron-3-ultra-550b-a55b:free",
)

_llm: ChatOpenAI | None = None
_llm_models: tuple[str, ...] = ()


def _configured_models() -> tuple[str, ...]:
    raw = dotenv_values().get("OPENROUTER_MODELS") or os.getenv("OPENROUTER_MODELS", "")
    models = tuple(m.strip() for m in raw.split(",") if m.strip())
    return models or _DEFAULT_MODELS


def get_llm() -> ChatOpenAI:
    global _llm, _llm_models
    models = _configured_models()
    if _llm is None or models != _llm_models:
        _llm = ChatOpenAI(
            model=models[0],
            base_url="https://openrouter.ai/api/v1",
            api_key=os.getenv("OPENROUTER_API_KEY"),
            extra_body={"models": list(models)},
            max_tokens=4096,
            temperature=0,
            timeout=_env_int("LLM_TIMEOUT_SECONDS", 90),
        )
        _llm_models = models
    return _llm


_RAW_CONTENT_LIMIT = 4000  # "closed" banners sit near the top of a page
_SEARCH_CACHE_TTL_SECONDS = 30 * 60
_SEARCH_CACHE_MAX_ENTRIES = 200
_search_cache: dict = {}

logger = logging.getLogger(__name__)


def _env_int(name: str, default: int) -> int:
    try:
        return int(os.getenv(name, "").strip() or default)
    except ValueError:
        logger.warning("Ignoring malformed env var %s=%r", name, os.getenv(name))
        return default


SEARCH_MAX_POSTINGS = _env_int("SEARCH_MAX_POSTINGS", 10)
LIVENESS_CHECK = os.getenv("LIVENESS_CHECK", "1") != "0"

_BROWSER_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
)
_CLOSED_MARKERS = (
    "no longer accepting applications",
    "this job is no longer available",
    "job has expired",
    "lowongan sudah ditutup",
    "position has been filled",
)
_LIVENESS_TTL_SECONDS = 6 * 3600
_liveness_cache: dict = {}
_LINKEDIN_ID_RE = re.compile(r"(?:/jobs/view/|jobPosting:)(?:[^/?#]*-)?(\d{6,})")


def _linkedin_guest_status(job_id: str) -> str:
    time.sleep(0.6)  # LinkedIn 429s aggressive bursts; pace guest-endpoint hits
    url = f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{job_id}"
    response = httpx.get(
        url,
        headers={"User-Agent": _BROWSER_UA, "Accept-Language": "en-US,en;q=0.9"},
        timeout=10,
        follow_redirects=False,
    )
    if response.status_code == 404:
        return "closed"
    if response.status_code != 200:
        return "uncertain"
    body = response.text
    # The phrase "No longer accepting applications" also appears in hidden
    # template markup on OPEN postings — only the closed-job figure is reliable.
    if 'class="closed-job' in body:
        return "closed"
    if "topcard__title" in body or "top-card-layout" in body:
        return "open"
    return "uncertain"


def _generic_status(url: str) -> str:
    response = httpx.get(
        url,
        headers={"User-Agent": _BROWSER_UA, "Accept-Language": "en-US,en;q=0.9"},
        timeout=10,
        follow_redirects=True,
    )
    if response.status_code == 404:
        return "closed"
    if response.status_code != 200:
        return "uncertain"
    body = response.text.lower()
    if any(marker in body for marker in _CLOSED_MARKERS):
        return "closed"
    return "open"


def check_posting_status(url: str) -> str:
    """Return 'open', 'closed', or 'uncertain' for a job posting URL."""
    cached = _liveness_cache.get(url)
    if cached and (
        cached[1] == "closed" or time.time() - cached[0] < _LIVENESS_TTL_SECONDS
    ):
        return cached[1]
    status = "uncertain"
    try:
        match = _LINKEDIN_ID_RE.search(url)
        if "linkedin.com" in url and match:
            status = _linkedin_guest_status(match.group(1))
        else:
            status = _generic_status(url)
    except httpx.HTTPError as exc:
        logger.debug("Liveness check failed for %s: %s", url, exc)
    _liveness_cache[url] = (time.time(), status)
    return status


def apply_liveness_checks(response: AgentResponse) -> None:
    """Flag closed postings in-place. Uncertain jobs are left untouched."""
    urls = [job.url for job in response.jobs if job.url]
    if not urls:
        return
    with ThreadPoolExecutor(max_workers=3) as pool:
        statuses = list(pool.map(check_posting_status, urls))
    for job, status in zip((j for j in response.jobs if j.url), statuses):
        job.closed = status == "closed"


def run_job_search(
    query: str, site: str = "linkedin.com", count: int = 3
) -> AgentResponse:
    count = min(max(count, 1), SEARCH_MAX_POSTINGS)
    key = (query.strip().lower(), (site or "").strip().lower(), count)
    now = time.time()
    cached = _search_cache.get(key)
    if cached and now - cached[0] < _SEARCH_CACHE_TTL_SECONDS:
        return cached[1]

    tavily_kwargs = {
        "max_results": count + 2,
        "include_raw_content": "markdown",
    }
    if site:
        tavily_kwargs["include_domains"] = [site]
    search_tool = TavilySearch(**tavily_kwargs)

    @tool("tavily_search")
    def tavily_search(search_query: str) -> dict:
        """Search the web for job postings and return real results."""
        output = search_tool._run(query=search_query)
        if isinstance(output, dict):
            for item in output.get("results") or []:
                raw = item.get("raw_content")
                if isinstance(raw, str) and len(raw) > _RAW_CONTENT_LIMIT:
                    item["raw_content"] = raw[:_RAW_CONTENT_LIMIT]
        return output

    agent = create_agent(
        model=get_llm(), tools=[tavily_search], response_format=AgentResponse
    )

    site_clause = f"restricted to {site}" if site else "on job listing websites"
    prompt = (
        "You MUST call the tavily_search tool first to get real data. "
        f"Search for {query}, {site_clause}. "
        f"Fill the jobs field with exactly {count} of the most relevant postings. For each: title, company, "
        "location, key requirements in one line, and the posting URL. "
        "Only include postings that still accept applications. Skip any page "
        "marked 'no longer accepting applications', 'job closed', "
        "'no longer available', 'expired', or similar — check the fetched page "
        "content, not just the snippet. If a result turns out closed, call the "
        "search tool again until you have the requested count of open postings. "
        "When a page cannot be fetched, judge from its snippet and prefer "
        "clearly-active listings. "
        "Put a one-sentence overview in the answer field. "
        "Do not set start_date or end_date in the search. "
        "Copy each job's url field verbatim from the search result — "
        "never construct, shorten, reformat, or modify a URL. "
        "Never invent job postings, companies, or dates."
    )
    result = agent.invoke({"messages": [HumanMessage(content=prompt)]})
    response = result["structured_response"]
    if response is None:
        result = agent.invoke(
            {
                "messages": result["messages"]
                + [
                    HumanMessage(
                        content="You did not finish. Call the AgentResponse tool "
                        "now with the results you already have."
                    )
                ]
            }
        )
        response = result["structured_response"]
    if response is None:
        raise RuntimeError("Model returned no structured response")

    if LIVENESS_CHECK:
        try:
            apply_liveness_checks(response)
        except Exception:
            logger.warning(
                "Posting liveness check failed; returning unchecked results",
                exc_info=True,
            )

    _search_cache[key] = (now, response)

    if len(_search_cache) > _SEARCH_CACHE_MAX_ENTRIES:
        oldest = min(_search_cache, key=lambda k: _search_cache[k][0])
        del _search_cache[oldest]
    return response
