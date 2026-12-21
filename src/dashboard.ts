(() => {
  const basePath = window.location.pathname.replace(/\/dashboard\/?$/, "");
  App.setBasePath(basePath);

  const el = (id: string) => document.getElementById(id) as HTMLElement;
  const anchorEl = (id: string) =>
    document.getElementById(id) as HTMLAnchorElement;
  const formEl = (id: string) =>
    document.getElementById(id) as HTMLFormElement;
  const selectEl = (id: string) =>
    document.getElementById(id) as HTMLSelectElement;
  const inputEl = (id: string) =>
    document.getElementById(id) as HTMLInputElement;
  const textareaEl = (id: string) =>
    document.getElementById(id) as HTMLTextAreaElement;
  const buttonEl = (id: string) =>
    document.getElementById(id) as HTMLButtonElement;

  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  /* ---------- domain types ---------- */

  interface ApplicationEvent {
    from_status?: string | null;
    to_status: string;
    note?: string;
    created_at?: string;
  }

  interface Application {
    id: number | string;
    job_posting_id?: number | string;
    title?: string;
    company?: string;
    location?: string;
    source_site?: string;
    current_status: string;
    canonical_url?: string;
    requirements?: string;
    notes?: string;
    updated_at?: string;
    events?: ApplicationEvent[];
  }

  interface FollowUp {
    id: number | string;
    application_id: number | string;
    title?: string;
    company?: string;
    kind?: string;
    due_at?: string;
    message?: string;
  }

  interface MatchScore {
    overall_score?: number;
    verdict?: string;
    stale?: boolean;
  }

  interface MatchReport {
    overall_score?: number;
    verdict?: string;
    skills_match?: number;
    domain_fit?: number;
    seniority_fit?: string;
    reasoning?: string;
    deal_breakers?: string[];
    matched?: string[];
    gaps?: string[];
    tailoring_tips?: string[];
  }

  interface MatchRecord {
    report?: MatchReport;
    feedback?: string;
    job_posting_id?: number | string;
  }

  interface Evaluation {
    report?: string;
  }

  interface Profile {
    full_name?: string;
    headline?: string;
    seniority?: string;
    years_experience?: number | null;
    location?: string;
    work_authorization?: string;
    remote_ok?: boolean | null;
    open_to_relocation?: boolean | null;
    salary_expectation?: string;
    skills?: string[];
    roles?: string[];
    industries?: string[];
    languages?: string[];
    preferences?: string[];
    summary?: string;
    [key: string]: unknown;
  }

  interface ProfileResponse {
    profile?: Profile | null;
    has_cv?: boolean;
    version?: number;
    updated_at?: string;
  }

  interface ProfileDraft {
    profile?: Profile;
    cv_text?: string;
  }

  interface TelegramLink {
    code: string;
    expires_at?: string;
    telegram_url?: string;
  }

  interface Integrations {
    telegram?: {
      connected?: boolean;
      telegram_username?: string;
      telegram_user_id?: number | string;
    };
  }

  interface FilterOptions {
    companies?: string[];
    sites?: string[];
    statuses?: string[];
  }

  interface SiteStats {
    site?: string;
    submitted?: number;
    responses?: number;
    response_rate?: number;
    interviews?: number;
    interview_rate?: number;
    offers?: number;
    offer_rate?: number;
    rejection_rate?: number;
  }

  interface Analytics {
    totals?: Record<string, number>;
    rates?: Record<string, number>;
    timing?: Record<string, number | null>;
    sites?: SiteStats[];
    rejections?: {
      by_stage?: Record<string, number>;
      by_site?: Record<string, number>;
    };
  }

  interface ProfileField {
    key: string;
    label: string;
    type: string;
    placeholder?: string;
    options?: string[];
    wide?: boolean;
  }

  let applications: Application[] = [];
  let followUps: FollowUp[] = [];
  let filterOptions: FilterOptions = { companies: [], sites: [], statuses: [] };
  let selectedApplicationId: number | string | null = null;
  let pendingTelegramLink: TelegramLink | null = null;
  let currentSection = "overview";
  let matchScores: Record<string, MatchScore> = {};
  let profileData: ProfileResponse | null = null;
  let profileDraft: ProfileDraft | null = null; // parsed but not yet saved
  let profileEditing = false;
  let scoringInProgress = false;
  let isAdmin = false;

  const { escapeHtml, label, formatDate, formatDateTime, timeAgo, daysUntil, icon } = App;
  const statusOrder: string[] = App.STATUS_ORDER;

  const statusMessage = el("statusMessage");
  const statCards = el("statCards");
  const analyticsSites = el("analyticsSites");
  const analyticsRejections = el("analyticsRejections");
  const upcomingReminders = el("upcomingReminders");
  const boardElement = el("board");
  const applicationsElement = el("applications");
  const followupsElement = el("followups");
  const telegramIntegrationElement = el("telegramIntegration");
  const filtersForm = formEl("filters");
  const drawer = el("drawer");
  const drawerBackdrop = el("drawerBackdrop");
  const drawerContent = el("drawerContent");
  const drawerTitle = el("drawerTitle");
  const addJobModal = el("addJobModal");
  const addJobForm = formEl("addJobForm");
  const userIdentity = el("userIdentity");
  const pageTitle = el("pageTitle");

  const BASE_NAV = [

  { id: "overview", icon: "dashboard", label: "Overview" },
  { id: "pipeline", icon: "kanban", label: "Pipeline" },
  { id: "applications", icon: "table", label: "Applications" },
  { id: "profile", icon: "user", label: "Profile" },
  { id: "reminders", icon: "bell", label: "Reminders" },
  { id: "integrations", icon: "link", label: "Integrations" },
];

/* ---------- chrome ---------- */

function renderNav() {
  const reminderCount = followUps.length;
  el("sideNav").innerHTML = BASE_NAV.map((item) => `
    <button data-nav="${item.id}" class="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 transition ${
      item.id === currentSection
        ? "bg-accent font-medium text-accent-foreground"
        : "text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground"
    }">
      ${icon(item.icon, "w-4 h-4 shrink-0")}
      <span class="flex-1 text-left">${item.label}</span>
      ${item.id === "reminders" && reminderCount ? `<span class="badge border-primary/30 text-primary">${reminderCount}</span>` : ""}
    </button>
  `).join("");

  el("mobileNav").innerHTML = BASE_NAV.map((item) => `
    <button data-nav="${item.id}" class="flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 transition ${
      item.id === currentSection
        ? "border-primary/40 bg-primary/10 font-medium text-primary"
        : "text-muted-foreground"
    }">
      ${icon(item.icon, "w-3.5 h-3.5")}${item.label}
      ${item.id === "reminders" && reminderCount ? `<span class="font-semibold">${reminderCount}</span>` : ""}
    </button>
  `).join("");

  const active = BASE_NAV.find((item) => item.id === currentSection);
  pageTitle.textContent = active ? active.label : "Tracker";
}

function switchSection(section: string) {
  if (!BASE_NAV.some((item) => item.id === section)) section = "overview";
  currentSection = section;
  BASE_NAV.forEach((item) => {
    document.getElementById(`section-${item.id}`)?.classList.toggle("hidden", item.id !== section);
  });
  renderNav();
  if (location.hash !== `#${section}`) history.replaceState(null, "", `#${section}`);
}

function showStatus(message: string, type?: ToastType) {
  if (!message) {
    statusMessage.classList.add("hidden");
    return;
  }
  const styles: Record<ToastType, string> = {
    error: "border-destructive/40 bg-destructive/10 text-destructive",
    success: "border-success/40 bg-success/10 text-success",
    info: "border-border bg-card text-muted-foreground",
  };
  statusMessage.textContent = message;
  statusMessage.className = `mb-4 rounded-lg border px-3 py-2.5 text-sm ${styles[type || "info"]}`;
}

el("brandIcon").innerHTML = icon("sparkles", "w-[18px] h-[18px]");
el("brandIconMobile").innerHTML = icon("sparkles", "w-[18px] h-[18px]");
anchorEl("searchLink").innerHTML = `${icon("search", "w-4 h-4")}Back to search`;
anchorEl("searchLink").href = `${basePath}/`;
anchorEl("guideLink").innerHTML = `${icon("note", "w-4 h-4")}User guide`;
anchorEl("guideLink").href = `${basePath}/user-guide`;
anchorEl("adminLink").innerHTML = `${icon("shield", "w-3.5 h-3.5")}Admin`;
anchorEl("adminLink").href = `${basePath}/admin`;
el("refreshButton").innerHTML = `${icon("refresh", "w-3.5 h-3.5")}<span class="hidden sm:inline">Refresh</span>`;
el("addJobButton").innerHTML = `${icon("plus", "w-3.5 h-3.5")}<span class="hidden sm:inline">Add job</span>`;
buttonEl("scoreAllButton").innerHTML = `${icon("gauge", "w-3.5 h-3.5")}Score matches`;
el("logoutButton").innerHTML = icon("logout", "w-4 h-4");
el("drawerClose").innerHTML = icon("x", "w-4 h-4");
addJobModal.querySelectorAll<HTMLElement>("[data-close-modal]").forEach((el) => {
  if (el.tagName === "BUTTON" && !el.innerHTML) el.innerHTML = icon("x", "w-4 h-4");
});

function paintThemeButton() {
  const dark = document.documentElement.classList.contains("dark");
  el("themeToggle").innerHTML = icon(dark ? "sun" : "moon", "w-4 h-4");
}
paintThemeButton();
el("themeToggle").addEventListener("click", () => {
  App.toggleTheme();
  paintThemeButton();
});

/* ---------- data ---------- */

function currentFilters() {
  const data = new FormData(filtersForm);
  return {
    status: String(data.get("status") || ""),
    company: String(data.get("company") || ""),
    site: String(data.get("site") || ""),
  };
}

function filterQuery() {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(currentFilters())) {
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

async function loadDashboard() {
  try {
    const me = await App.requireAuth();
    userIdentity.textContent = me.display_name || me.email || `User ${me.id}`;
    userIdentity.title = me.email || "";
    isAdmin = me.role === "admin";
    anchorEl("adminLink").classList.toggle("hidden", !isAdmin);
    anchorEl("adminLink").classList.toggle("inline-flex", isAdmin);

    filterOptions = await App.api("/api/crm/filters");
    renderFilterOptions();

    const [applicationsResponse, followupsResponse, analytics, integrations, profileResponse, scoresResponse] = await Promise.all([
      App.api(`/api/crm/applications${filterQuery()}`),
      App.api("/api/crm/followups"),
      App.api("/api/crm/analytics"),
      App.api("/api/account/integrations"),
      App.api("/api/profile"),
      App.api("/api/match/scores"),
    ]);
    applications = applicationsResponse.applications || [];
    followUps = followupsResponse.follow_ups || [];
    profileData = profileResponse;
    matchScores = scoresResponse.scores || {};
    renderOverview(analytics, applicationsResponse.stats || {});
    renderBoard();
    renderTable();
    renderFollowups();
    renderTelegramIntegration(integrations);
    renderProfile();
    renderNav();
    showStatus("");
  } catch (error) {
    if (errorText(error) !== "Login required") {
      showStatus("Unable to load the dashboard. Please sign in again.", "error");
    }
  }
}

/* ---------- overview ---------- */

function statCard(title: string, value: unknown, sub = "", accent = "text-primary") {
  return `
    <div class="card p-4">
      <p class="text-xs font-medium text-muted-foreground">${title}</p>
      <p class="mt-1.5 text-2xl font-bold tracking-tight ${accent}">${escapeHtml(value)}</p>
      ${sub ? `<p class="mt-0.5 text-xs text-muted-foreground">${sub}</p>` : ""}
    </div>`;
}

function renderOverview(analytics: Analytics, stats: { total?: number }) {
  const totals = analytics.totals || {};
  const rates = analytics.rates || {};
  const timing = analytics.timing || {};

  statCards.innerHTML = `
    ${statCard("Tracked", totals.tracked || stats.total || 0, `${stats.total || 0} in pipeline`)}
    ${statCard("Submitted", totals.submitted || 0, `${totals.responses || 0} responses`, "text-sky-500 dark:text-sky-400")}
    ${statCard("Interviews", totals.interviews || 0, `${rates.interview_conversion || 0}% conversion`, "text-amber-500 dark:text-amber-400")}
    ${statCard("Offers", totals.offers || 0, "", "text-emerald-500 dark:text-emerald-400")}
    ${statCard("Response rate", `${rates.response_rate || 0}%`, `avg reply ${timing.average_days_to_response ?? "—"}d`)}
  `;

  const sites = (analytics.sites || []).filter((site) => (site.submitted ?? 0) > 0);
  analyticsSites.innerHTML = sites.length ? `
    <div class="overflow-x-auto">
      <table class="w-full min-w-[560px] text-sm">
        <thead>
          <tr class="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th class="pb-2 pr-4 font-medium">Site</th>
            <th class="pb-2 pr-4 font-medium">Submitted</th>
            <th class="pb-2 pr-4 font-medium">Responses</th>
            <th class="pb-2 pr-4 font-medium">Interviews</th>
            <th class="pb-2 pr-4 font-medium">Offers</th>
            <th class="pb-2 font-medium">Rejection</th>
          </tr>
        </thead>
        <tbody class="divide-y">
          ${sites.map((site) => `
            <tr>
              <td class="py-2.5 pr-4 font-medium">${escapeHtml(site.site)}</td>
              <td class="py-2.5 pr-4">${escapeHtml(site.submitted)}</td>
              <td class="py-2.5 pr-4">${escapeHtml(site.responses)} <span class="text-muted-foreground">(${escapeHtml(site.response_rate)}%)</span></td>
              <td class="py-2.5 pr-4">${escapeHtml(site.interviews)} <span class="text-muted-foreground">(${escapeHtml(site.interview_rate)}%)</span></td>
              <td class="py-2.5 pr-4">${escapeHtml(site.offers)} <span class="text-muted-foreground">(${escapeHtml(site.offer_rate)}%)</span></td>
              <td class="py-2.5">${escapeHtml(site.rejection_rate)}%</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  ` : '<p class="text-sm text-muted-foreground">Submit applications to see which sites perform best.</p>';

  const rejections = analytics.rejections || { by_stage: {}, by_site: {} };
  const stages = Object.entries(rejections.by_stage || {});
  const bySite = Object.entries(rejections.by_site || {});
  analyticsRejections.innerHTML = stages.length || bySite.length ? `
    ${stages.length ? `
      <p class="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">By stage</p>
      <ul class="mb-4 space-y-1.5 text-sm">
        ${stages.map(([stage, count]) => `
          <li class="flex items-center justify-between"><span class="flex items-center gap-2">${App.statusDot(stage)}${escapeHtml(label(stage))}</span><span class="font-medium">${escapeHtml(count)}</span></li>
        `).join("")}
      </ul>` : ""}
    ${bySite.length ? `
      <p class="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">By site</p>
      <ul class="mb-4 space-y-1.5 text-sm">
        ${bySite.map(([site, count]) => `
          <li class="flex items-center justify-between"><span>${escapeHtml(site)}</span><span class="font-medium">${escapeHtml(count)}</span></li>
        `).join("")}
      </ul>` : ""}
    <p class="text-xs text-muted-foreground">Average rejection time: ${timing.average_days_to_rejection ?? "—"} days</p>
  ` : '<p class="text-sm text-muted-foreground">No rejections recorded yet.</p>';

  renderUpcoming();
}

function reminderDueBadge(dueAt?: string | null) {
  const text = daysUntil(dueAt);
  if (!text) return "";
  const overdue = text.includes("overdue");
  const today = text === "due today";
  const style = overdue
    ? "border-destructive/50 text-destructive"
    : today
      ? "border-warning/50 text-warning"
      : "border-border text-muted-foreground";
  return `<span class="badge ${style}">${icon("clock", "w-3 h-3")}${text}</span>`;
}

function renderUpcoming() {
  const upcoming = followUps.slice(0, 4);
  upcomingReminders.innerHTML = upcoming.length ? upcoming.map((followUp) => `
    <div class="flex items-center gap-3 border-t py-2.5 first:border-t-0 first:pt-0 last:pb-0">
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">${escapeHtml(followUp.title || followUp.company || "Application")}</p>
        <p class="text-xs text-muted-foreground">${escapeHtml(label(followUp.kind))} · due ${escapeHtml(formatDateTime(followUp.due_at))}</p>
      </div>
      ${reminderDueBadge(followUp.due_at)}
      <button class="btn-ghost btn-sm" data-show-detail="${escapeHtml(followUp.application_id)}">Open</button>
    </div>
  `).join("") : '<p class="text-sm text-muted-foreground">No pending reminders.</p>';
}

/* ---------- pipeline board ---------- */

function renderBoard() {
  const grouped: Record<string, Application[]> = Object.fromEntries(statusOrder.map((status) => [status, [] as Application[]]));
  applications.forEach((application) => {
    (grouped[application.current_status] ||= []).push(application);
  });

  boardElement.innerHTML = statusOrder.map((status) => `
    <section class="flex w-64 shrink-0 flex-col rounded-xl border bg-muted/30" data-column="${status}">
      <header class="flex items-center gap-2 px-3 pb-2 pt-3">
        ${App.statusDot(status)}
        <h3 class="flex-1 truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground">${escapeHtml(label(status))}</h3>
        <span class="text-xs font-medium text-muted-foreground">${grouped[status].length}</span>
      </header>
      <div class="flex min-h-[120px] flex-1 flex-col gap-2 px-2 pb-2" data-dropzone="${status}">
        ${grouped[status].map((application) => `
          <article draggable="true" data-drag-id="${escapeHtml(application.id)}" data-show-detail="${escapeHtml(application.id)}"
            class="card cursor-grab p-3 text-sm shadow-sm transition hover:border-ring/50 hover:shadow-md active:cursor-grabbing">
            <p class="font-medium leading-snug">${escapeHtml(applicationTitle(application))}</p>
            <div class="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
              ${application.company ? `<p class="flex items-center gap-1.5">${icon("briefcase", "w-3 h-3")}${escapeHtml(application.company)}</p>` : ""}
              <p class="flex items-center gap-1.5">${icon("clock", "w-3 h-3")}${escapeHtml(timeAgo(application.updated_at) || "—")}</p>
            </div>
            ${matchBadgeFor(application) ? `<div class="mt-2 border-t pt-2">${matchBadgeFor(application)}</div>` : ""}
          </article>
        `).join("") || '<p class="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground/70">Drop here</p>'}
      </div>
    </section>
  `).join("");
}

boardElement.addEventListener("dragstart", (event) => {
  const card = (event.target as HTMLElement).closest<HTMLElement>("[data-drag-id]");
  if (!card) return;
  event.dataTransfer!.setData("text/plain", card.dataset.dragId || "");
  event.dataTransfer!.effectAllowed = "move";
  card.classList.add("opacity-40");
});

boardElement.addEventListener("dragend", (event) => {
  const card = (event.target as HTMLElement).closest<HTMLElement>("[data-drag-id]");
  if (card) card.classList.remove("opacity-40");
  boardElement.querySelectorAll<HTMLElement>("[data-dropzone]").forEach((zone) => {
    zone.classList.remove("ring-2", "ring-primary/40", "rounded-lg");
  });
});

boardElement.addEventListener("dragover", (event) => {
  const zone = (event.target as HTMLElement).closest<HTMLElement>("[data-dropzone]");
  if (!zone) return;
  event.preventDefault();
  event.dataTransfer!.dropEffect = "move";
  boardElement.querySelectorAll<HTMLElement>("[data-dropzone]").forEach((z) => {
    z.classList.toggle("ring-2", z === zone);
    z.classList.toggle("ring-primary/40", z === zone);
    z.classList.toggle("rounded-lg", z === zone);
  });
});

boardElement.addEventListener("drop", async (event) => {
  const zone = (event.target as HTMLElement).closest<HTMLElement>("[data-dropzone]");
  if (!zone) return;
  event.preventDefault();
  const applicationId = event.dataTransfer!.getData("text/plain");
  const newStatus = zone.dataset.dropzone || "";
  const application = applications.find((item) => String(item.id) === applicationId);
  if (!application || application.current_status === newStatus) return;
  try {
    await updateStatus(applicationId, newStatus, "Moved on pipeline board");
    App.toast(`Moved to ${label(newStatus)}`, "success");
  } catch (error) {
    App.toast(errorText(error), "error");
  }
});

async function updateStatus(applicationId: number | string | null, status: string, note: string) {
  await App.api(`/api/crm/applications/${applicationId}/status`, {
    method: "POST",
    body: JSON.stringify({ status, note }),
  });
  await loadDashboard();
}

/* ---------- matching ---------- */

function matchBadgeFor(application: Application) {
  const score = matchScores[String(application.job_posting_id)];
  return score ? App.matchBadge(score.overall_score, score.stale) : "";
}

async function scoreAllMissing() {
  if (scoringInProgress) return;
  if (!profileData?.profile) {
    App.toast("Set up your profile first — upload your CV.", "error");
    switchSection("profile");
    return;
  }
  const targets = applications.filter(
    (application) =>
      !matchScores[String(application.job_posting_id)] ||
      matchScores[String(application.job_posting_id)]!.stale
  );
  if (!targets.length) {
    App.toast("Every tracked job already has a current score.", "info");
    return;
  }

  scoringInProgress = true;
  const button = buttonEl("scoreAllButton");
  let scored = 0;
  const paint = () => {
    button.innerHTML = `${App.spinner("w-3.5 h-3.5")}Scoring ${scored}/${targets.length}…`;
    button.disabled = true;
  };
  paint();
  try {
    for (const application of targets) {
      try {
        const result = await App.api(
          `/api/crm/applications/${application.id}/match`,
          { method: "POST", body: "{}" }
        );
        const report = result.match?.report || {};
        matchScores[String(application.job_posting_id)] = {
          overall_score: result.match?.overall_score ?? report.overall_score,
          verdict: result.match?.verdict ?? report.verdict,
          stale: false,
        };
      } catch (error) {
        App.toast(`Failed: ${applicationTitle(application)} — ${errorText(error)}`, "error");
      }
      scored += 1;
      paint();
    }
    App.toast(`Scored ${scored} job${scored > 1 ? "s" : ""}`, "success");
  } finally {
    scoringInProgress = false;
    button.disabled = false;
    button.innerHTML = `${icon("gauge", "w-3.5 h-3.5")}Score matches`;
    await loadDashboard();
  }
}

buttonEl("scoreAllButton").addEventListener("click", scoreAllMissing);

/* ---------- profile ---------- */

const profileCard = el("profileCard");
let profileSetupMode = false;

const PROFILE_FIELDS = [
  { key: "full_name", label: "Full name", type: "text" },
  { key: "headline", label: "Headline", type: "text", placeholder: "Backend Engineer" },
  { key: "years_experience", label: "Years of experience", type: "number" },
  { key: "seniority", label: "Seniority", type: "select", options: ["unknown", "junior", "mid", "senior", "lead", "executive"] },
  { key: "location", label: "Location", type: "text", placeholder: "Jakarta, Indonesia" },
  { key: "remote_ok", label: "Open to remote", type: "tri" },
  { key: "open_to_relocation", label: "Open to relocation", type: "tri" },
  { key: "work_authorization", label: "Work authorization", type: "text", placeholder: "Indonesia citizen" },
  { key: "salary_expectation", label: "Salary expectation", type: "text" },
  { key: "skills", label: "Skills", type: "list", placeholder: "Python, FastAPI, LangChain…", wide: true },
  { key: "roles", label: "Target roles", type: "list", placeholder: "AI engineer, backend engineer…" },
  { key: "industries", label: "Industries", type: "list", placeholder: "SaaS, fintech…" },
  { key: "languages", label: "Languages", type: "list", placeholder: "Indonesian, English…" },
  { key: "preferences", label: "Preferences", type: "list", placeholder: "Remote only, no on-call…" },
  { key: "summary", label: "Summary", type: "textarea", wide: true },
];

function profileField(field: ProfileField, value: unknown) {
  const id = `profile-${field.key}`;
  const base = `<label class="label" for="${id}">${field.label}</label>`;
  if (field.type === "select") {
    return `<div>${base}<select id="${id}" name="${field.key}" class="input">${(field.options || []).map((option) => `<option value="${option}" ${option === value ? "selected" : ""}>${label(option)}</option>`).join("")}</select></div>`;
  }
  if (field.type === "tri") {
    const current = value === true ? "yes" : value === false ? "no" : "";
    return `<div>${base}<select id="${id}" name="${field.key}" class="input">
      <option value="" ${!current ? "selected" : ""}>Not specified</option>
      <option value="yes" ${current === "yes" ? "selected" : ""}>Yes</option>
      <option value="no" ${current === "no" ? "selected" : ""}>No</option>
    </select></div>`;
  }
  if (field.type === "textarea") {
    return `<div class="sm:col-span-2">${base}<textarea id="${id}" name="${field.key}" rows="3" class="input">${escapeHtml(value || "")}</textarea></div>`;
  }
  if (field.type === "list") {
    const text = Array.isArray(value) ? value.join(", ") : (value || "");
    return `<div class="${field.wide ? "sm:col-span-2" : ""}">${base}<input id="${id}" name="${field.key}" class="input" placeholder="${escapeHtml(field.placeholder || "Comma-separated")}" value="${escapeHtml(text)}"></div>`;
  }
  return `<div>${base}<input id="${id}" name="${field.key}" type="${field.type}" class="input" placeholder="${escapeHtml(field.placeholder || "")}" value="${escapeHtml(value ?? "")}"></div>`;
}

function renderProfileForm(profile?: Profile | null) {
  return `
    <div class="mb-4 flex items-center justify-between gap-3">
      <div>
        <h3 class="font-semibold">${profileDraft ? "Review parsed profile" : "Edit profile"}</h3>
        <p class="text-xs text-muted-foreground">${profileDraft ? "Check the parsed fields below, then save." : "Changes invalidate older match scores — they will be re-scored."}</p>
      </div>
      ${profileDraft ? '<span class="badge border-primary/40 text-primary">draft</span>' : ""}
    </div>
    <form id="profile-form" class="grid gap-3 sm:grid-cols-2">
      ${PROFILE_FIELDS.map((field) => profileField(field, profile?.[field.key])).join("")}
      <div class="flex justify-end gap-2 pt-2 sm:col-span-2">
        <button type="button" class="btn-secondary" data-profile-cancel>Cancel</button>
        <button type="submit" class="btn">${icon("check", "w-4 h-4")}Save profile</button>
      </div>
    </form>`;
}

function profileSetupCard() {
  return `
    <div class="flex items-start gap-3">
      <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary">${icon("user", "w-4 h-4")}</span>
      <div>
        <h3 class="font-semibold">Score jobs against your profile</h3>
        <p class="mt-0.5 text-sm text-muted-foreground">Upload your CV once — it is parsed into a structured profile used to score every job you track. The file itself is discarded after parsing.</p>
        <p class="mt-2 flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">${icon("alert", "w-3.5 h-3.5 mt-0.5 shrink-0")}<span>Remove personal details (phone, address, ID numbers) from your CV before uploading — the parser only needs skills and experience.</span></p>
      </div>
    </div>
    <div id="cvDropzone" class="mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center transition hover:border-ring/60 hover:bg-muted/30">
      <span class="text-muted-foreground">${icon("upload", "w-6 h-6")}</span>
      <p class="text-sm font-medium">Drop your CV here or click to browse</p>
      <p class="text-xs text-muted-foreground">PDF, DOCX, or TXT — max 5 MB</p>
      <input type="file" id="cvFile" accept=".pdf,.docx,.txt,.md" class="hidden">
    </div>
    <div class="mt-4">
      <div class="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><span class="h-px flex-1 bg-border"></span>or paste your CV text<span class="h-px flex-1 bg-border"></span></div>
      <textarea id="cvText" rows="5" class="input" placeholder="Paste the full text of your CV…"></textarea>
      <div class="mt-3 flex justify-end">
        <button class="btn" id="cvParseText">${icon("sparkles", "w-4 h-4")}Parse CV</button>
      </div>
    </div>`;
}

function profileSummaryCard(profile: Profile) {
  const meta = [
    ["Seniority", label(profile.seniority || "unknown")],
    ["Experience", profile.years_experience != null ? `${profile.years_experience} yrs` : "—"],
    ["Location", profile.location || "—"],
    ["Work auth", profile.work_authorization || "—"],
    ["Remote", profile.remote_ok === true ? "Yes" : profile.remote_ok === false ? "No" : "—"],
    ["Relocation", profile.open_to_relocation === true ? "Yes" : profile.open_to_relocation === false ? "No" : "—"],
  ];
  return `
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 class="font-semibold">${escapeHtml(profile.full_name || "Your profile")}</h3>
        ${profile.headline ? `<p class="text-sm text-muted-foreground">${escapeHtml(profile.headline)}</p>` : ""}
      </div>
      <div class="flex items-center gap-2">
        ${profileData?.has_cv ? `<button class="btn-ghost btn-sm" data-profile-reparse title="Re-run parsing on the stored CV">${icon("refresh", "w-3.5 h-3.5")}Re-parse</button>` : ""}
        <button class="btn-ghost btn-sm" data-profile-replace>${icon("upload", "w-3.5 h-3.5")}Replace CV</button>
        <button class="btn-secondary btn-sm" data-profile-edit>${icon("note", "w-3.5 h-3.5")}Edit</button>
      </div>
    </div>
    ${profile.summary ? `<p class="mt-3 text-sm leading-relaxed text-muted-foreground">${escapeHtml(profile.summary)}</p>` : ""}
    <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
      ${meta.map(([key, value]) => `<div class="rounded-lg bg-muted/50 px-3 py-2"><p class="text-xs text-muted-foreground">${key}</p><p class="mt-0.5 text-sm font-medium">${escapeHtml(value)}</p></div>`).join("")}
    </div>
    ${(profile.skills || []).length ? `
      <div class="mt-4">
        <p class="label mb-1.5">Skills</p>
        <div class="flex flex-wrap gap-1.5">${(profile.skills || []).map((skill) => `<span class="badge border-primary/30 text-primary">${escapeHtml(skill)}</span>`).join("")}</div>
      </div>` : ""}
    ${([
        ["Target roles", profile.roles],
        ["Industries", profile.industries],
        ["Languages", profile.languages],
        ["Preferences", profile.preferences],
      ] as [string, string[] | undefined][])
      .filter(([, items]) => items?.length)
      .map(([key, items]) => `<div class="mt-3"><p class="label mb-1">${key}</p><p class="text-sm text-muted-foreground">${escapeHtml((items || []).join(" · "))}</p></div>`).join("")}
    <p class="mt-4 border-t pt-3 text-xs text-muted-foreground">Profile v${profileData?.version} · updated ${escapeHtml(formatDateTime(profileData?.updated_at))} · editing bumps the version and marks existing scores stale</p>`;
}

function renderProfile() {
  const profile = profileData?.profile;
  if (profileEditing || profileDraft) {
    profileCard.innerHTML = renderProfileForm(profileDraft?.profile || profile);
    return;
  }
  if (!profile || profileSetupMode) {
    profileCard.innerHTML = profileSetupCard();
    return;
  }
  profileCard.innerHTML = profileSummaryCard(profile);
}

function collectProfileForm(form: HTMLFormElement) {
  const data = Object.fromEntries(new FormData(form).entries());
  const profile: Record<string, unknown> = {};
  for (const field of PROFILE_FIELDS) {
    const raw = (data[field.key] ?? "").toString().trim();
    if (field.type === "list") {
      profile[field.key] = raw ? raw.split(",").map((item) => item.trim()).filter(Boolean) : [];
    } else if (field.type === "tri") {
      profile[field.key] = raw === "yes" ? true : raw === "no" ? false : null;
    } else if (field.type === "number") {
      profile[field.key] = raw ? parseInt(raw, 10) : null;
    } else {
      profile[field.key] = raw;
    }
  }
  return profile;
}

async function parseCvUpload(file: File) {
  const formData = new FormData();
  formData.append("file", file);
  const dropzone = el("cvDropzone");
  if (dropzone) dropzone.innerHTML = `<div class="flex items-center gap-2 text-sm text-muted-foreground">${App.spinner()}Parsing ${escapeHtml(file.name)} — usually 15–30s…</div>`;
  try {
    const result = await App.apiUpload("/api/profile/parse-upload", formData);
    profileDraft = { profile: result.profile, cv_text: result.cv_text };
    profileSetupMode = false;
    profileEditing = false;
    renderProfile();
    App.toast("CV parsed — review and save.", "success");
  } catch (error) {
    App.toast(errorText(error), "error");
    renderProfile();
  }
}

document.addEventListener("click", async (event) => {
  const target = event.target as HTMLElement;

  if (target.closest<HTMLElement>("#cvDropzone") && !target.closest("input")) {
    inputEl("cvFile").click();
    return;
  }
  if (target.closest("[data-profile-edit]")) {
    profileEditing = true;
    renderProfile();
    return;
  }
  if (target.closest("[data-profile-cancel]")) {
    profileEditing = false;
    profileDraft = null;
    profileSetupMode = false;
    renderProfile();
    return;
  }
  if (target.closest("[data-profile-replace]")) {
    profileSetupMode = true;
    profileDraft = null;
    profileEditing = false;
    renderProfile();
    return;
  }
  if (target.closest<HTMLButtonElement>("[data-profile-reparse]")) {
    const button = target.closest<HTMLButtonElement>("[data-profile-reparse]")!;
    button.disabled = true;
    button.innerHTML = `${App.spinner("w-3.5 h-3.5")}Re-parsing…`;
    try {
      const result = await App.api("/api/profile/reparse", { method: "POST", body: "{}" });
      profileDraft = { profile: result.profile, cv_text: result.cv_text };
      renderProfile();
      App.toast("Re-parsed — review and save.", "success");
    } catch (error) {
      App.toast(errorText(error), "error");
      button.disabled = false;
    }
    return;
  }
  if (target.closest<HTMLButtonElement>("#cvParseText")) {
    const button = target.closest<HTMLButtonElement>("#cvParseText")!;
    const cvText = textareaEl("cvText").value.trim();
    if (!cvText || cvText.length < 50) {
      App.toast("Paste your full CV text first.", "error");
      return;
    }
    button.disabled = true;
    button.innerHTML = `${App.spinner("w-4 h-4")}Parsing…`;
    try {
      const result = await App.api("/api/profile/parse", {
        method: "POST",
        body: JSON.stringify({ cv_text: cvText }),
      });
      profileDraft = { profile: result.profile, cv_text: result.cv_text };
      profileSetupMode = false;
      renderProfile();
      App.toast("CV parsed — review and save.", "success");
    } catch (error) {
      App.toast(errorText(error), "error");
      button.disabled = false;
      button.innerHTML = `${icon("sparkles", "w-4 h-4")}Parse CV`;
    }
  }
});

document.addEventListener("change", (event) => {
  const fileInput = (event.target as HTMLElement).closest<HTMLInputElement>("#cvFile");
  if (fileInput?.files?.length) parseCvUpload(fileInput.files[0]);
});

document.addEventListener("dragover", (event) => {
  if ((event.target as HTMLElement).closest("#cvDropzone")) {
    event.preventDefault();
    (event.target as HTMLElement).closest("#cvDropzone")?.classList.add("border-primary/60", "bg-primary/5");
  }
});
document.addEventListener("dragleave", (event) => {
  (event.target as HTMLElement).closest("#cvDropzone")?.classList.remove("border-primary/60", "bg-primary/5");
});
document.addEventListener("drop", (event) => {
  const zone = (event.target as HTMLElement).closest("#cvDropzone");
  if (!zone) return;
  event.preventDefault();
  zone.classList.remove("border-primary/60", "bg-primary/5");
  const file = event.dataTransfer!.files?.[0];
  if (file) parseCvUpload(file);
});

document.addEventListener("submit", async (event) => {
  if ((event.target as HTMLElement).id !== "profile-form") return;
  event.preventDefault();
  const profile = collectProfileForm(event.target as HTMLFormElement);
  const submitButton = (event.target as HTMLFormElement).querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!submitButton) return;
  submitButton.disabled = true;
  submitButton.innerHTML = `${App.spinner("w-4 h-4")}Saving…`;
  try {
    const result = await App.api("/api/profile", {
      method: "PUT",
      body: JSON.stringify({
        profile,
        cv_text: profileDraft?.cv_text ?? null,
      }),
    });
    profileData = result;
    profileDraft = null;
    profileEditing = false;
    profileSetupMode = false;
    App.toast(`Profile saved (v${result.version})`, "success");
    await loadDashboard();
  } catch (error) {
    App.toast(errorText(error), "error");
    submitButton.disabled = false;
    submitButton.innerHTML = `${icon("check", "w-4 h-4")}Save profile`;
  }
});

/* ---------- applications table ---------- */

function applicationTitle(application: Application) {
  return application.title || application.company || application.source_site || "Untitled job";
}

function renderFilterOptions() {
  const statusSelect = selectEl("filter-status");
  const selected = statusSelect.value;
  const statuses = filterOptions.statuses?.length ? filterOptions.statuses : statusOrder;
  statusSelect.innerHTML = '<option value="">All statuses</option>' + statuses.map((status) => `
    <option value="${escapeHtml(status)}" ${status === selected ? "selected" : ""}>${escapeHtml(label(status))}</option>
  `).join("");
  el("company-options").innerHTML = (filterOptions.companies || [])
    .map((company) => `<option value="${escapeHtml(company)}"></option>`).join("");
  el("site-options").innerHTML = (filterOptions.sites || [])
    .map((site) => `<option value="${escapeHtml(site)}"></option>`).join("");
}

function statusSelect(application: Application) {
  return `
    <select data-status-select="${escapeHtml(application.id)}" class="input w-auto! border-0! bg-transparent! py-1! pl-2! pr-7! text-xs font-medium cursor-pointer">
      ${statusOrder.map((status) => `
        <option value="${escapeHtml(status)}" ${status === application.current_status ? "selected" : ""}>${escapeHtml(label(status))}</option>
      `).join("")}
    </select>
  `;
}

function renderTable() {
  if (!applications.length) {
    applicationsElement.innerHTML = `
      <div class="flex flex-col items-center gap-2 py-14 text-center">
        <span class="text-muted-foreground">${icon("inbox", "w-8 h-8")}</span>
        <p class="text-sm text-muted-foreground">No applications match these filters.</p>
        <button class="btn-secondary btn-sm" data-open-add-job>${icon("plus", "w-3.5 h-3.5")}Add a job</button>
      </div>`;
    return;
  }

  applicationsElement.innerHTML = `
    <table class="w-full min-w-[820px] text-sm">
      <thead>
        <tr class="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <th class="px-4 py-3 font-medium">Job</th>
          <th class="px-4 py-3 font-medium">Company</th>
          <th class="px-4 py-3 font-medium">Site</th>
          <th class="px-4 py-3 font-medium">Status</th>
          <th class="px-4 py-3 font-medium">Match</th>
          <th class="px-4 py-3 font-medium">Updated</th>
          <th class="px-4 py-3 font-medium text-right">Actions</th>
        </tr>
      </thead>
      <tbody class="divide-y">
        ${applications.map((application) => `
          <tr class="transition hover:bg-muted/30">
            <td class="px-4 py-3">
              <p class="font-medium">${escapeHtml(applicationTitle(application))}</p>
              <a class="inline-flex items-center gap-1 text-xs text-primary hover:underline" href="${escapeHtml(application.canonical_url)}" target="_blank" rel="noopener noreferrer">${icon("external", "w-3 h-3")}posting</a>
            </td>
            <td class="px-4 py-3 text-muted-foreground">${escapeHtml(application.company || "—")}</td>
            <td class="px-4 py-3 text-muted-foreground">${escapeHtml(application.source_site || "—")}</td>
            <td class="px-4 py-3">${statusSelect(application)}</td>
            <td class="px-4 py-3">${matchBadgeFor(application) || '<span class="text-xs text-muted-foreground">—</span>'}</td>
            <td class="px-4 py-3 text-muted-foreground whitespace-nowrap" title="${escapeHtml(formatDateTime(application.updated_at))}">${escapeHtml(timeAgo(application.updated_at) || "—")}</td>
            <td class="px-4 py-3 text-right">
              <button class="btn-ghost btn-sm" data-show-detail="${escapeHtml(application.id)}">Details</button>
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

/* ---------- reminders ---------- */

function renderFollowups() {
  if (!followUps.length) {
    followupsElement.innerHTML = `
      <div class="flex flex-col items-center gap-2 py-14 text-center">
        <span class="text-muted-foreground">${icon("bell", "w-8 h-8")}</span>
        <p class="text-sm text-muted-foreground">No pending reminders. Schedule one from an application's details.</p>
      </div>`;
    return;
  }

  followupsElement.innerHTML = followUps.map((followUp) => `
    <article class="flex flex-wrap items-center gap-3 px-5 py-4">
      <div class="min-w-0 flex-1">
        <button class="font-medium hover:text-primary transition text-left" data-show-detail="${escapeHtml(followUp.application_id)}">
          ${escapeHtml(followUp.title || followUp.company || "Application")}
        </button>
        <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span class="inline-flex items-center gap-1">${icon("calendar", "w-3 h-3")}${escapeHtml(formatDateTime(followUp.due_at))}</span>
          <span class="badge">${escapeHtml(label(followUp.kind))}</span>
          ${reminderDueBadge(followUp.due_at)}
        </div>
        ${followUp.message ? `<p class="mt-1.5 text-xs text-muted-foreground">${escapeHtml(followUp.message)}</p>` : ""}
      </div>
      <button class="btn-secondary btn-sm" data-followup-done="${escapeHtml(followUp.id)}">${icon("check", "w-3.5 h-3.5")}Done</button>
    </article>
  `).join("");
}

/* ---------- integrations ---------- */

function renderTelegramIntegration(integrations: Integrations) {
  const telegram = integrations?.telegram || {};
  if (telegram.connected) {
    telegramIntegrationElement.innerHTML = `
      <div class="flex items-start justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-sky-400/10 text-sky-500">${icon("send", "w-4 h-4")}</span>
            <div>
              <h3 class="font-semibold">Telegram</h3>
              <p class="flex items-center gap-1.5 text-xs text-success"><span class="h-1.5 w-1.5 rounded-full bg-success"></span>Connected</p>
            </div>
          </div>
          <div class="mt-3 space-y-1 text-sm text-muted-foreground">
            ${telegram.telegram_username ? `<p>@${escapeHtml(telegram.telegram_username)}</p>` : ""}
            <p>User ID: ${escapeHtml(telegram.telegram_user_id || "—")}</p>
            <p>Bot commands and follow-up reminders are enabled.</p>
          </div>
        </div>
        <button class="btn-secondary btn-sm" data-telegram-disconnect="1">Disconnect</button>
      </div>`;
    return;
  }

  telegramIntegrationElement.innerHTML = `
    <div class="flex items-center gap-2">
      <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">${icon("send", "w-4 h-4")}</span>
      <div>
        <h3 class="font-semibold">Telegram</h3>
        <p class="flex items-center gap-1.5 text-xs text-muted-foreground"><span class="h-1.5 w-1.5 rounded-full bg-muted-foreground/50"></span>Not connected</p>
      </div>
    </div>
    <p class="mt-3 text-sm text-muted-foreground">Connect Telegram to use bot commands and receive follow-up reminders.</p>
    ${pendingTelegramLink ? `
      <div class="mt-4 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-4 py-3 text-center font-mono text-lg tracking-[0.3em] text-primary">${escapeHtml(pendingTelegramLink.code)}</div>
      <p class="mt-2 text-xs text-muted-foreground">Expires: ${escapeHtml(formatDateTime(pendingTelegramLink.expires_at))}</p>
      ${pendingTelegramLink.telegram_url ? `
        <a class="btn mt-3 w-full" href="${escapeHtml(pendingTelegramLink.telegram_url)}" target="_blank" rel="noopener noreferrer">${icon("send", "w-4 h-4")}Open Telegram and link</a>
      ` : '<p class="mt-3 text-xs text-muted-foreground">Send the code to the bot privately with /link_telegram.</p>'}
    ` : ""}
    <div class="mt-4 flex gap-2">
      <button class="btn" data-telegram-connect="1">${icon("link", "w-4 h-4")}Connect Telegram</button>
      ${pendingTelegramLink ? `<button class="btn-secondary" data-refresh="1">${icon("refresh", "w-4 h-4")}Refresh status</button>` : ""}
    </div>`;
}

/* ---------- detail drawer ---------- */

function openDrawer() {
  drawerBackdrop.classList.remove("hidden");
  requestAnimationFrame(() => drawer.classList.remove("translate-x-full"));
}

function closeDrawer() {
  drawer.classList.add("translate-x-full");
  drawerBackdrop.classList.add("hidden");
  selectedApplicationId = null;
}

el("drawerClose").addEventListener("click", closeDrawer);
drawerBackdrop.addEventListener("click", closeDrawer);

function listSection(title: string, iconName: string, items?: string[]) {
  if (!items?.length) return "";
  return `
    <div>
      <p class="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">${icon(iconName, "w-3.5 h-3.5")}${escapeHtml(title)}</p>
      <ul class="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        ${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
      </ul>
    </div>`;
}

function renderEvaluation(evaluation?: Evaluation | null) {
  if (!evaluation) return '<p class="text-sm text-muted-foreground">No evaluation has been generated yet.</p>';

  let parsed: any = null;
  try {
    parsed = JSON.parse(evaluation.report || "");
  } catch {
    parsed = null;
  }
  if (!parsed) {
    return `<pre class="max-h-60 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-xs">${escapeHtml(evaluation.report)}</pre>`;
  }

  const scoreColor =
    parsed.score >= 70 ? "text-emerald-500 dark:text-emerald-400"
    : parsed.score >= 40 ? "text-amber-500 dark:text-amber-400"
    : "text-muted-foreground";
  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-3">
        ${parsed.score !== null && parsed.score !== undefined ? `<span class="text-2xl font-bold ${scoreColor}">${escapeHtml(parsed.score)}<span class="text-sm font-normal text-muted-foreground">/100</span></span>` : ""}
        <div class="flex gap-1.5">
          <span class="badge">${escapeHtml(label(parsed.decision))}</span>
          <span class="badge">${escapeHtml(label(parsed.legitimacy))}</span>
        </div>
      </div>
      ${parsed.summary ? `<p class="text-sm leading-relaxed text-muted-foreground">${escapeHtml(parsed.summary)}</p>` : ""}
      ${listSection("Matched requirements", "check", parsed.matched_requirements)}
      ${listSection("Missing information", "alert", parsed.missing_requirements)}
      ${listSection("Risks", "alert", parsed.risks)}
      ${listSection("Next steps", "calendar", parsed.next_steps)}
    </div>`;
}

function renderMatchPanel(match: MatchRecord | null | undefined, hasProfile: boolean) {
  const report = match?.report;
  const actionButton = hasProfile
    ? `<button class="btn-secondary btn-sm" id="drawer-match-score">${icon("gauge", "w-3.5 h-3.5")}${match ? "Rescore" : "Score match"}</button>`
    : `<button class="btn-secondary btn-sm" data-nav="profile">${icon("user", "w-3.5 h-3.5")}Set up profile first</button>`;

  if (!report) {
    return `
      <div class="flex items-center justify-between gap-3">
        <p class="text-sm text-muted-foreground">${hasProfile ? "No match score yet." : "Upload your CV to score jobs against it."}</p>
        ${actionButton}
      </div>`;
  }

  const scoreColor = App.matchStyle(report.overall_score ?? 0).split(" ").pop() || "text-muted-foreground";
  return `
    <div class="space-y-4">
      <div class="flex flex-wrap items-center gap-3">
        <span class="text-2xl font-bold ${scoreColor}">${escapeHtml(report.overall_score)}<span class="text-sm font-normal text-muted-foreground">/100</span></span>
        ${App.verdictBadge(report.verdict || "")}
        ${actionButton}
      </div>
      <div class="grid grid-cols-3 gap-2 text-center">
        <div class="rounded-lg bg-muted/50 px-2 py-2"><p class="text-xs text-muted-foreground">Skills</p><p class="font-semibold">${escapeHtml(report.skills_match)}%</p></div>
        <div class="rounded-lg bg-muted/50 px-2 py-2"><p class="text-xs text-muted-foreground">Domain</p><p class="font-semibold">${escapeHtml(report.domain_fit)}%</p></div>
        <div class="rounded-lg bg-muted/50 px-2 py-2"><p class="text-xs text-muted-foreground">Seniority</p><p class="font-semibold capitalize">${escapeHtml(label(report.seniority_fit))}</p></div>
      </div>
      ${report.reasoning ? `<p class="text-sm leading-relaxed text-muted-foreground">${escapeHtml(report.reasoning)}</p>` : ""}
      ${(report.deal_breakers || []).length ? `
        <div class="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
          <p class="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-destructive">${icon("alert", "w-3.5 h-3.5")}Deal-breakers</p>
          <ul class="list-disc space-y-1 pl-5 text-sm text-destructive">
            ${(report.deal_breakers || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
          </ul>
        </div>` : ""}
      ${listSection("Matched", "check", report.matched)}
      ${listSection("Gaps", "alert", report.gaps)}
      ${listSection("Tailoring tips", "sparkles", report.tailoring_tips)}
      <div class="flex items-center justify-between border-t pt-3">
        <p class="text-xs text-muted-foreground">Was this score accurate?</p>
        <div class="flex gap-1">
          ${[["up", "thumbs-up"], ["down", "thumbs-down"]].map(([value, iconName]) => `
            <button class="btn-ghost btn-sm ${match.feedback === value ? "text-primary" : "text-muted-foreground"}" data-match-feedback="${value}" data-posting-id="${escapeHtml(match.job_posting_id)}" title="${value === "up" ? "Accurate" : "Inaccurate"}">${icon(iconName, "w-4 h-4")}</button>
          `).join("")}
        </div>
      </div>
    </div>`;
}

function renderDetail(application: Application, evaluation: Evaluation | null, match: MatchRecord | null | undefined, hasProfile: boolean) {
  selectedApplicationId = application.id;
  drawerTitle.textContent = applicationTitle(application);
  drawerContent.innerHTML = `
    <div class="space-y-6">
      <div>
        <div class="flex flex-wrap items-center gap-2">
          ${App.statusBadge(application.current_status)}
          <span class="text-xs text-muted-foreground">#${escapeHtml(application.id)}</span>
        </div>
        <div class="mt-3 grid grid-cols-2 gap-3 text-sm">
          ${application.company ? `<div><p class="label mb-0.5!">Company</p><p>${escapeHtml(application.company)}</p></div>` : ""}
          ${application.location ? `<div><p class="label mb-0.5!">Location</p><p>${escapeHtml(application.location)}</p></div>` : ""}
          ${application.source_site ? `<div><p class="label mb-0.5!">Source</p><p>${escapeHtml(application.source_site)}</p></div>` : ""}
          <div><p class="label mb-0.5!">Updated</p><p>${escapeHtml(formatDateTime(application.updated_at))}</p></div>
        </div>
        <a class="btn-secondary btn-sm mt-3" href="${escapeHtml(application.canonical_url)}" target="_blank" rel="noopener noreferrer">${icon("external", "w-3.5 h-3.5")}Open posting</a>
        ${application.requirements ? `<p class="mt-3 rounded-lg bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">${escapeHtml(application.requirements)}</p>` : ""}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">Change status</h3>
        <div class="flex gap-2">
          <select id="drawer-status" class="input flex-1">
            ${statusOrder.map((status) => `
              <option value="${escapeHtml(status)}" ${status === application.current_status ? "selected" : ""}>${escapeHtml(label(status))}</option>
            `).join("")}
          </select>
          <button class="btn" id="drawer-status-save">Update</button>
        </div>
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">Notes</h3>
        ${application.notes ? `<pre class="mb-3 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-xs leading-relaxed">${escapeHtml(application.notes)}</pre>` : '<p class="mb-3 text-sm text-muted-foreground">No notes yet.</p>'}
        <form id="note-form" class="flex gap-2">
          <input name="note" required placeholder="Add a note…" class="input flex-1">
          <button type="submit" class="btn-secondary">Add</button>
        </form>
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">Schedule reminder</h3>
        <form id="followup-form" class="flex flex-wrap gap-2">
          <input type="datetime-local" name="due_at" required class="input w-auto">
          <input name="message" placeholder="Follow up about this application" class="input min-w-[180px] flex-1">
          <button type="submit" class="btn-secondary">${icon("bell", "w-4 h-4")}Schedule</button>
        </form>
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">Profile match</h3>
        ${renderMatchPanel(match, hasProfile)}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">Posting evaluation</h3>
        ${renderEvaluation(evaluation)}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">Status history</h3>
        ${(application.events || []).length ? `
          <ol class="relative space-y-3 border-l pl-5">
            ${(application.events || []).map((event) => `
              <li class="text-sm">
                <span class="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full border-2 border-card ${App.STATUS_DOTS[event.to_status] || "bg-muted-foreground"}"></span>
                <span class="text-muted-foreground">${escapeHtml(formatDateTime(event.created_at))}</span><br>
                ${escapeHtml(label(event.from_status || "created"))} → <span class="font-medium">${escapeHtml(label(event.to_status))}</span>
                ${event.note ? `<span class="text-muted-foreground"> — ${escapeHtml(event.note)}</span>` : ""}
              </li>
            `).join("")}
          </ol>
        ` : '<p class="text-sm text-muted-foreground">No status history.</p>'}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold text-destructive">Danger zone</h3>
        <button class="btn-secondary border-destructive/40 text-destructive hover:bg-destructive/10" id="drawer-delete">
          ${icon("trash", "w-3.5 h-3.5")}Delete application
        </button>
        <p class="mt-2 text-xs text-muted-foreground">Removes this job from your pipeline along with its notes, reminders, evaluation, and match data.</p>
      </div>
    </div>`;
}

async function showApplication(applicationId: number | string | null) {
  try {
    drawerTitle.textContent = "Loading…";
    drawerContent.innerHTML = `<div class="flex items-center gap-2 text-sm text-muted-foreground">${App.spinner()}Loading…</div>`;
    openDrawer();
    const [application, evaluationResponse, matchResponse] = await Promise.all([
      App.api(`/api/crm/applications/${applicationId}`),
      App.api(`/api/crm/applications/${applicationId}/evaluation`),
      App.api(`/api/crm/applications/${applicationId}/match`),
    ]);
    renderDetail(
      application,
      evaluationResponse.evaluation,
      matchResponse.match,
      Boolean(profileData?.profile)
    );
  } catch (error) {
    App.toast(errorText(error), "error");
    closeDrawer();
  }
}

/* ---------- modal ---------- */

function openModal() {
  addJobModal.classList.remove("hidden");
  addJobModal.classList.add("flex");
}
function closeModal() {
  addJobModal.classList.add("hidden");
  addJobModal.classList.remove("flex");
  addJobForm.reset();
}

el("addJobButton").addEventListener("click", openModal);
addJobModal.addEventListener("click", (event) => {
  if ((event.target as HTMLElement) === addJobModal || (event.target as HTMLElement).closest("[data-close-modal]")) closeModal();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeDrawer();
    closeModal();
  }
});

addJobForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(addJobForm).entries());
  try {
    await App.api("/api/crm/applications", {
      method: "POST",
      body: JSON.stringify(data),
    });
    closeModal();
    App.toast("Job added to your pipeline", "success");
    await loadDashboard();
  } catch (error) {
    App.toast(errorText(error), "error");
  }
});

/* ---------- events ---------- */

filtersForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  await loadDashboard();
});

el("resetFilters").addEventListener("click", async () => {
  filtersForm.reset();
  await loadDashboard();
});

el("refreshButton").addEventListener("click", loadDashboard);
el("logoutButton").addEventListener("click", () => App.logout());

document.addEventListener("change", async (event) => {
  const select = (event.target as HTMLElement).closest<HTMLSelectElement>("[data-status-select]");
  if (!select) return;
  try {
    await updateStatus(select.dataset.statusSelect || null, select.value, "Updated from dashboard");
    App.toast("Status updated", "success");
  } catch (error) {
    App.toast(errorText(error), "error");
  }
});

document.addEventListener("click", async (event) => {
  const nav = (event.target as HTMLElement).closest<HTMLElement>("[data-nav]");
  if (nav) {
    closeDrawer();
    switchSection(nav.dataset.nav || "overview");
    return;
  }

  if ((event.target as HTMLElement).closest("[data-open-add-job]")) {
    openModal();
    return;
  }

  if ((event.target as HTMLElement).closest("[data-telegram-connect]")) {
    try {
      pendingTelegramLink = await App.api("/api/account/telegram/link-code", {
        method: "POST",
        body: "{}",
      });
      const integrations = await App.api("/api/account/integrations");
      renderTelegramIntegration(integrations);
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).closest("[data-telegram-disconnect]")) {
    try {
      pendingTelegramLink = null;
      const integrations = await App.api("/api/account/telegram/disconnect", {
        method: "POST",
        body: "{}",
      });
      renderTelegramIntegration(integrations);
      App.toast("Telegram disconnected", "success");
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).closest("[data-refresh]")) {
    await loadDashboard();
    return;
  }

  const card = (event.target as HTMLElement).closest<HTMLElement>("[data-drag-id]");
  const detailButton = (event.target as HTMLElement).closest<HTMLElement>("[data-show-detail]");
  const detailId = detailButton?.dataset.showDetail || (card && !(event.target as HTMLElement).closest("select, a, button") ? card.dataset.dragId : null);
  if (detailId) {
    await showApplication(detailId);
    return;
  }

  const followUpId = (event.target as HTMLElement).closest<HTMLElement>("[data-followup-done]")?.dataset.followupDone;
  if (followUpId) {
    try {
      await App.api(`/api/crm/followups/${followUpId}/done`, {
        method: "POST",
        body: "{}",
      });
      App.toast("Reminder marked done", "success");
      await loadDashboard();
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).id === "drawer-status-save") {
    const select = selectEl("drawer-status");
    try {
      await updateStatus(selectedApplicationId, select.value, "Updated from dashboard");
      await showApplication(selectedApplicationId);
      App.toast("Status updated", "success");
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).closest("#drawer-delete")) {
    if (!confirm("Delete this saved job? Its notes, reminders, evaluation, and match data will be removed.")) return;
    try {
      await App.api(`/api/crm/applications/${selectedApplicationId}`, {
        method: "DELETE",
      });
      App.toast("Application deleted", "success");
      selectedApplicationId = null;
      closeDrawer();
      await loadDashboard();
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  const feedbackButton = (event.target as HTMLElement).closest<HTMLElement>("[data-match-feedback]");
  if (feedbackButton) {
    const postingId = feedbackButton.dataset.postingId;
    const value = feedbackButton.dataset.matchFeedback;
    try {
      await App.api(`/api/match/${postingId}/feedback`, {
        method: "POST",
        body: JSON.stringify({ feedback: value }),
      });
      await showApplication(selectedApplicationId);
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).id === "drawer-match-score") {
    const button = event.target as HTMLButtonElement;
    button.disabled = true;
    button.innerHTML = `${App.spinner("w-3.5 h-3.5")}Scoring…`;
    try {
      await App.api(`/api/crm/applications/${selectedApplicationId}/match`, {
        method: "POST",
        body: "{}",
      });
      App.toast("Match score updated", "success");
      await loadDashboard();
      await showApplication(selectedApplicationId);
    } catch (error) {
      App.toast(errorText(error), "error");
      button.disabled = false;
      button.innerHTML = `${icon("gauge", "w-3.5 h-3.5")}Score match`;
    }
  }
});

document.addEventListener("submit", async (event) => {
  if ((event.target as HTMLElement).id === "note-form") {
    event.preventDefault();
    const note = new FormData(event.target as HTMLFormElement).get("note");
    try {
      const application = await App.api(`/api/crm/applications/${selectedApplicationId}/notes`, {
        method: "POST",
        body: JSON.stringify({ note }),
      });
      await showApplication(application.id);
      App.toast("Note added", "success");
    } catch (error) {
      App.toast(errorText(error), "error");
    }
  }

  if ((event.target as HTMLElement).id === "followup-form") {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.target as HTMLFormElement).entries());
    try {
      await App.api(`/api/crm/applications/${selectedApplicationId}/followups`, {
        method: "POST",
        body: JSON.stringify({
          due_at: data.due_at,
          kind: "general",
          message: data.message || "Follow up about this application",
        }),
      });
      await showApplication(selectedApplicationId);
      await loadDashboard();
      App.toast("Reminder scheduled", "success");
    } catch (error) {
      App.toast(errorText(error), "error");
    }
  }
});

window.addEventListener("hashchange", () => {
  switchSection(location.hash.replace("#", "") || "overview");
});

/* ---------- boot ---------- */

switchSection(location.hash.replace("#", "") || "overview");
loadDashboard();

})();
