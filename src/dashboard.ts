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
  let lastAnalytics: Analytics | null = null;
  let lastStats: { total?: number } = {};
  let lastIntegrations: Integrations | null = null;

  const { escapeHtml, label, formatDate, formatDateTime, timeAgo, daysUntil, dueDays, icon, t } = App;
  const statusOrder: string[] = App.STATUS_ORDER;

  App.initLangToggle(document.getElementById("langToggle"));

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

  { id: "overview", icon: "dashboard", key: "d.nav.overview" },
  { id: "pipeline", icon: "kanban", key: "d.nav.pipeline" },
  { id: "applications", icon: "table", key: "d.nav.applications" },
  { id: "profile", icon: "user", key: "d.nav.profile" },
  { id: "reminders", icon: "bell", key: "d.nav.reminders" },
  { id: "integrations", icon: "link", key: "d.nav.integrations" },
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
      <span class="flex-1 text-left">${t(item.key)}</span>
      ${item.id === "reminders" && reminderCount ? `<span class="badge border-primary/30 text-primary">${reminderCount}</span>` : ""}
    </button>
  `).join("");

  el("mobileNav").innerHTML = BASE_NAV.map((item) => `
    <button data-nav="${item.id}" class="flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 transition ${
      item.id === currentSection
        ? "border-primary/40 bg-primary/10 font-medium text-primary"
        : "text-muted-foreground"
    }">
      ${icon(item.icon, "w-3.5 h-3.5")}${t(item.key)}
      ${item.id === "reminders" && reminderCount ? `<span class="font-semibold">${reminderCount}</span>` : ""}
    </button>
  `).join("");

  const active = BASE_NAV.find((item) => item.id === currentSection);
  pageTitle.textContent = active ? t(active.key) : "Tracker";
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
anchorEl("searchLink").href = `${basePath}/`;
anchorEl("guideLink").href = `${basePath}/user-guide`;
anchorEl("adminLink").href = `${basePath}/admin`;
el("logoutButton").innerHTML = icon("logout", "w-4 h-4");

function renderChrome() {
  anchorEl("searchLink").innerHTML = `${icon("search", "w-4 h-4")}${t("nav.backToSearch")}`;
  anchorEl("guideLink").innerHTML = `${icon("note", "w-4 h-4")}${t("nav.userGuide")}`;
  anchorEl("adminLink").innerHTML = `${icon("shield", "w-3.5 h-3.5")}${t("common.admin")}`;
  el("refreshButton").innerHTML = `${icon("refresh", "w-3.5 h-3.5")}<span class="hidden sm:inline">${t("common.refresh")}</span>`;
  el("addJobButton").innerHTML = `${icon("plus", "w-3.5 h-3.5")}<span class="hidden sm:inline">${t("d.addJob")}</span>`;
  if (!scoringInProgress) buttonEl("scoreAllButton").innerHTML = `${icon("gauge", "w-3.5 h-3.5")}${t("d.scoreAll")}`;
}
renderChrome();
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
    userIdentity.textContent = me.display_name || me.email || t("common.user").replace("{n}", String(me.id));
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
    lastAnalytics = analytics;
    lastStats = applicationsResponse.stats || {};
    lastIntegrations = integrations;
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
      showStatus(t("d.err.load"), "error");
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
    ${statCard(t("d.stat.tracked"), totals.tracked || stats.total || 0, t("d.stat.inPipeline").replace("{n}", String(stats.total || 0)))}
    ${statCard(t("d.stat.submitted"), totals.submitted || 0, t("d.stat.responses").replace("{n}", String(totals.responses || 0)), "text-sky-500 dark:text-sky-400")}
    ${statCard(t("d.stat.interviews"), totals.interviews || 0, t("d.stat.conversion").replace("{n}", String(rates.interview_conversion || 0)), "text-amber-500 dark:text-amber-400")}
    ${statCard(t("d.stat.offers"), totals.offers || 0, "", "text-emerald-500 dark:text-emerald-400")}
    ${statCard(t("d.stat.responseRate"), `${rates.response_rate || 0}%`, t("d.stat.avgReply").replace("{n}", String(timing.average_days_to_response ?? "—")))}
  `;

  const sites = (analytics.sites || []).filter((site) => (site.submitted ?? 0) > 0);
  analyticsSites.innerHTML = sites.length ? `
    <div class="overflow-x-auto">
      <table class="w-full min-w-[560px] text-sm">
        <thead>
          <tr class="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
            <th class="pb-2 pr-4 font-medium">${t("d.sites.site")}</th>
            <th class="pb-2 pr-4 font-medium">${t("d.stat.submitted")}</th>
            <th class="pb-2 pr-4 font-medium">${t("d.sites.responses")}</th>
            <th class="pb-2 pr-4 font-medium">${t("d.stat.interviews")}</th>
            <th class="pb-2 pr-4 font-medium">${t("d.stat.offers")}</th>
            <th class="pb-2 font-medium">${t("d.sites.rejection")}</th>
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
  ` : `<p class="text-sm text-muted-foreground">${t("d.sites.empty")}</p>`;

  const rejections = analytics.rejections || { by_stage: {}, by_site: {} };
  const stages = Object.entries(rejections.by_stage || {});
  const bySite = Object.entries(rejections.by_site || {});
  analyticsRejections.innerHTML = stages.length || bySite.length ? `
    ${stages.length ? `
      <p class="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">${t("d.reject.byStage")}</p>
      <ul class="mb-4 space-y-1.5 text-sm">
        ${stages.map(([stage, count]) => `
          <li class="flex items-center justify-between"><span class="flex items-center gap-2">${App.statusDot(stage)}${escapeHtml(label(stage))}</span><span class="font-medium">${escapeHtml(count)}</span></li>
        `).join("")}
      </ul>` : ""}
    ${bySite.length ? `
      <p class="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">${t("d.reject.bySite")}</p>
      <ul class="mb-4 space-y-1.5 text-sm">
        ${bySite.map(([site, count]) => `
          <li class="flex items-center justify-between"><span>${escapeHtml(site)}</span><span class="font-medium">${escapeHtml(count)}</span></li>
        `).join("")}
      </ul>` : ""}
    <p class="text-xs text-muted-foreground">${t("d.reject.avg").replace("{n}", String(timing.average_days_to_rejection ?? "—"))}</p>
  ` : `<p class="text-sm text-muted-foreground">${t("d.reject.empty")}</p>`;

  renderUpcoming();
}

function reminderDueBadge(dueAt?: string | null) {
  const text = daysUntil(dueAt);
  const days = dueDays(dueAt);
  if (!text || days === null) return "";
  const style = days < 0
    ? "border-destructive/50 text-destructive"
    : days === 0
      ? "border-warning/50 text-warning"
      : "border-border text-muted-foreground";
  return `<span class="badge ${style}">${icon("clock", "w-3 h-3")}${text}</span>`;
}

function renderUpcoming() {
  const upcoming = followUps.slice(0, 4);
  upcomingReminders.innerHTML = upcoming.length ? upcoming.map((followUp) => `
    <div class="flex items-center gap-3 border-t py-2.5 first:border-t-0 first:pt-0 last:pb-0">
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-medium">${escapeHtml(followUp.title || followUp.company || t("label.application"))}</p>
        <p class="text-xs text-muted-foreground">${escapeHtml(label(followUp.kind))} · ${t("d.remind.duePrefix")} ${escapeHtml(formatDateTime(followUp.due_at))}</p>
      </div>
      ${reminderDueBadge(followUp.due_at)}
      <button class="btn-ghost btn-sm" data-show-detail="${escapeHtml(followUp.application_id)}">${t("common.open")}</button>
    </div>
  `).join("") : `<p class="text-sm text-muted-foreground">${t("d.remind.empty")}</p>`;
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
        `).join("") || `<p class="rounded-lg border border-dashed px-3 py-4 text-center text-xs text-muted-foreground/70">${t("d.board.drop")}</p>`}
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
    await updateStatus(applicationId, newStatus, t("d.board.movedNote"));
    App.toast(t("d.board.movedToast").replace("{status}", label(newStatus)), "success");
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
    App.toast(t("d.score.noProfile"), "error");
    switchSection("profile");
    return;
  }
  const targets = applications.filter(
    (application) =>
      !matchScores[String(application.job_posting_id)] ||
      matchScores[String(application.job_posting_id)]!.stale
  );
  if (!targets.length) {
    App.toast(t("d.score.allCurrent"), "info");
    return;
  }

  scoringInProgress = true;
  const button = buttonEl("scoreAllButton");
  let scored = 0;
  const paint = () => {
    button.innerHTML = `${App.spinner("w-3.5 h-3.5")}${t("d.score.progress").replace("{a}", String(scored)).replace("{b}", String(targets.length))}`;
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
        App.toast(t("d.score.failed").replace("{t}", applicationTitle(application)).replace("{e}", errorText(error)), "error");
      }
      scored += 1;
      paint();
    }
    App.toast(t(scored > 1 ? "d.score.doneN" : "d.score.done1").replace("{n}", String(scored)), "success");
  } finally {
    scoringInProgress = false;
    button.disabled = false;
    button.innerHTML = `${icon("gauge", "w-3.5 h-3.5")}${t("d.scoreAll")}`;
    await loadDashboard();
  }
}

buttonEl("scoreAllButton").addEventListener("click", scoreAllMissing);

/* ---------- profile ---------- */

const profileCard = el("profileCard");
let profileSetupMode = false;

const PROFILE_FIELDS = [
  { key: "full_name", label: "d.pf.full_name", type: "text" },
  { key: "headline", label: "d.pf.headline", type: "text", placeholder: "Backend Engineer" },
  { key: "years_experience", label: "d.pf.years_experience", type: "number" },
  { key: "seniority", label: "d.pf.seniority", type: "select", options: ["unknown", "junior", "mid", "senior", "lead", "executive"] },
  { key: "location", label: "d.pf.location", type: "text", placeholder: "Jakarta, Indonesia" },
  { key: "remote_ok", label: "d.pf.remote_ok", type: "tri" },
  { key: "open_to_relocation", label: "d.pf.open_to_relocation", type: "tri" },
  { key: "work_authorization", label: "d.pf.work_authorization", type: "text", placeholder: "d.pf.ph.work_authorization" },
  { key: "salary_expectation", label: "d.pf.salary_expectation", type: "text" },
  { key: "skills", label: "d.pf.skills", type: "list", placeholder: "Python, FastAPI, LangChain…", wide: true },
  { key: "roles", label: "d.pf.roles", type: "list", placeholder: "AI engineer, backend engineer…" },
  { key: "industries", label: "d.pf.industries", type: "list", placeholder: "SaaS, fintech…" },
  { key: "languages", label: "d.pf.languages", type: "list", placeholder: "d.pf.ph.languages" },
  { key: "preferences", label: "d.pf.preferences", type: "list", placeholder: "d.pf.ph.preferences" },
  { key: "summary", label: "d.pf.summary", type: "textarea", wide: true },
];

function profileField(field: ProfileField, value: unknown) {
  const id = `profile-${field.key}`;
  const fieldLabel = field.label.startsWith("d.") ? t(field.label) : field.label;
  const fieldPh = field.placeholder?.startsWith("d.") ? t(field.placeholder) : (field.placeholder || "");
  const base = `<label class="label" for="${id}">${fieldLabel}</label>`;
  if (field.type === "select") {
    return `<div>${base}<select id="${id}" name="${field.key}" class="input">${(field.options || []).map((option) => `<option value="${option}" ${option === value ? "selected" : ""}>${label(option)}</option>`).join("")}</select></div>`;
  }
  if (field.type === "tri") {
    const current = value === true ? "yes" : value === false ? "no" : "";
    return `<div>${base}<select id="${id}" name="${field.key}" class="input">
      <option value="" ${!current ? "selected" : ""}>${t("common.notSpecified")}</option>
      <option value="yes" ${current === "yes" ? "selected" : ""}>${t("common.yes")}</option>
      <option value="no" ${current === "no" ? "selected" : ""}>${t("common.no")}</option>
    </select></div>`;
  }
  if (field.type === "textarea") {
    return `<div class="sm:col-span-2">${base}<textarea id="${id}" name="${field.key}" rows="3" class="input">${escapeHtml(value || "")}</textarea></div>`;
  }
  if (field.type === "list") {
    const text = Array.isArray(value) ? value.join(", ") : (value || "");
    return `<div class="${field.wide ? "sm:col-span-2" : ""}">${base}<input id="${id}" name="${field.key}" class="input" placeholder="${escapeHtml(fieldPh || t("d.pf.ph.list"))}" value="${escapeHtml(text)}"></div>`;
  }
  return `<div>${base}<input id="${id}" name="${field.key}" type="${field.type}" class="input" placeholder="${escapeHtml(fieldPh)}" value="${escapeHtml(value ?? "")}"></div>`;
}

function renderProfileForm(profile?: Profile | null) {
  return `
    <div class="mb-4 flex items-center justify-between gap-3">
      <div>
        <h3 class="font-semibold">${t(profileDraft ? "d.profile.review" : "d.profile.editTitle")}</h3>
        <p class="text-xs text-muted-foreground">${t(profileDraft ? "d.profile.reviewHint" : "d.profile.editHint")}</p>
      </div>
      ${profileDraft ? `<span class="badge border-primary/40 text-primary">${t("d.profile.draft")}</span>` : ""}
    </div>
    <form id="profile-form" class="grid gap-3 sm:grid-cols-2">
      ${PROFILE_FIELDS.map((field) => profileField(field, profile?.[field.key])).join("")}
      <div class="flex justify-end gap-2 pt-2 sm:col-span-2">
        <button type="button" class="btn-secondary" data-profile-cancel>${t("common.cancel")}</button>
        <button type="submit" class="btn">${icon("check", "w-4 h-4")}${t("d.profile.save")}</button>
      </div>
    </form>`;
}

function profileSetupCard() {
  return `
    <div class="flex items-start gap-3">
      <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/15 text-primary">${icon("user", "w-4 h-4")}</span>
      <div>
        <h3 class="font-semibold">${t("d.cv.title")}</h3>
        <p class="mt-0.5 text-sm text-muted-foreground">${t("d.cv.body")}</p>
        <p class="mt-2 flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">${icon("alert", "w-3.5 h-3.5 mt-0.5 shrink-0")}<span>${t("d.cv.warn")}</span></p>
      </div>
    </div>
    <div id="cvDropzone" class="mt-4 flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center transition hover:border-ring/60 hover:bg-muted/30">
      <span class="text-muted-foreground">${icon("upload", "w-6 h-6")}</span>
      <p class="text-sm font-medium">${t("d.cv.drop")}</p>
      <p class="text-xs text-muted-foreground">${t("d.cv.formats")}</p>
      <input type="file" id="cvFile" accept=".pdf,.docx,.txt,.md" class="hidden">
    </div>
    <div class="mt-4">
      <div class="mb-2 flex items-center gap-2 text-xs text-muted-foreground"><span class="h-px flex-1 bg-border"></span>${t("d.cv.orPaste")}<span class="h-px flex-1 bg-border"></span></div>
      <textarea id="cvText" rows="5" class="input" placeholder="${t("d.cv.pastePh")}"></textarea>
      <div class="mt-3 flex justify-end">
        <button class="btn" id="cvParseText">${icon("sparkles", "w-4 h-4")}${t("d.cv.parse")}</button>
      </div>
    </div>`;
}

function profileSummaryCard(profile: Profile) {
  const meta = [
    [t("d.pf.seniority"), label(profile.seniority || "unknown")],
    [t("d.pf.years_experience"), profile.years_experience != null ? t("d.ps.exp").replace("{n}", String(profile.years_experience)) : "—"],
    [t("d.pf.location"), profile.location || "—"],
    [t("d.ps.workAuth"), profile.work_authorization || "—"],
    [t("d.ps.remote"), profile.remote_ok === true ? t("common.yes") : profile.remote_ok === false ? t("common.no") : "—"],
    [t("d.ps.reloc"), profile.open_to_relocation === true ? t("common.yes") : profile.open_to_relocation === false ? t("common.no") : "—"],
  ];
  return `
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 class="font-semibold">${escapeHtml(profile.full_name || t("d.ps.yourProfile"))}</h3>
        ${profile.headline ? `<p class="text-sm text-muted-foreground">${escapeHtml(profile.headline)}</p>` : ""}
      </div>
      <div class="flex items-center gap-2">
        ${profileData?.has_cv ? `<button class="btn-ghost btn-sm" data-profile-reparse title="${t("d.cv.reparseTitle")}">${icon("refresh", "w-3.5 h-3.5")}${t("d.cv.reparse")}</button>` : ""}
        <button class="btn-ghost btn-sm" data-profile-replace>${icon("upload", "w-3.5 h-3.5")}${t("d.cv.replace")}</button>
        <button class="btn-secondary btn-sm" data-profile-edit>${icon("note", "w-3.5 h-3.5")}${t("common.edit")}</button>
      </div>
    </div>
    ${profile.summary ? `<p class="mt-3 text-sm leading-relaxed text-muted-foreground">${escapeHtml(profile.summary)}</p>` : ""}
    <div class="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
      ${meta.map(([key, value]) => `<div class="rounded-lg bg-muted/50 px-3 py-2"><p class="text-xs text-muted-foreground">${key}</p><p class="mt-0.5 text-sm font-medium">${escapeHtml(value)}</p></div>`).join("")}
    </div>
    ${(profile.skills || []).length ? `
      <div class="mt-4">
        <p class="label mb-1.5">${t("d.pf.skills")}</p>
        <div class="flex flex-wrap gap-1.5">${(profile.skills || []).map((skill) => `<span class="badge border-primary/30 text-primary">${escapeHtml(skill)}</span>`).join("")}</div>
      </div>` : ""}
    ${([
        ["d.pf.roles", profile.roles],
        ["d.pf.industries", profile.industries],
        ["d.pf.languages", profile.languages],
        ["d.pf.preferences", profile.preferences],
      ] as [string, string[] | undefined][])
      .filter(([, items]) => items?.length)
      .map(([key, items]) => `<div class="mt-3"><p class="label mb-1">${t(key)}</p><p class="text-sm text-muted-foreground">${escapeHtml((items || []).join(" · "))}</p></div>`).join("")}
    <p class="mt-4 border-t pt-3 text-xs text-muted-foreground">${t("d.ps.footer").replace("{v}", String(profileData?.version)).replace("{d}", escapeHtml(formatDateTime(profileData?.updated_at)))}</p>`;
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
  if (dropzone) dropzone.innerHTML = `<div class="flex items-center gap-2 text-sm text-muted-foreground">${App.spinner()}${t("d.cv.parsingFile").replace("{file}", escapeHtml(file.name))}</div>`;
  try {
    const result = await App.apiUpload("/api/profile/parse-upload", formData);
    profileDraft = { profile: result.profile, cv_text: result.cv_text };
    profileSetupMode = false;
    profileEditing = false;
    renderProfile();
    App.toast(t("d.cv.parsed"), "success");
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
    button.innerHTML = `${App.spinner("w-3.5 h-3.5")}${t("d.cv.reparsing")}`;
    try {
      const result = await App.api("/api/profile/reparse", { method: "POST", body: "{}" });
      profileDraft = { profile: result.profile, cv_text: result.cv_text };
      renderProfile();
      App.toast(t("d.cv.reparsed"), "success");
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
      App.toast(t("d.cv.pasteFirst"), "error");
      return;
    }
    button.disabled = true;
    button.innerHTML = `${App.spinner("w-4 h-4")}${t("d.cv.parsing")}`;
    try {
      const result = await App.api("/api/profile/parse", {
        method: "POST",
        body: JSON.stringify({ cv_text: cvText }),
      });
      profileDraft = { profile: result.profile, cv_text: result.cv_text };
      profileSetupMode = false;
      renderProfile();
      App.toast(t("d.cv.parsed"), "success");
    } catch (error) {
      App.toast(errorText(error), "error");
      button.disabled = false;
      button.innerHTML = `${icon("sparkles", "w-4 h-4")}${t("d.cv.parse")}`;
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
  submitButton.innerHTML = `${App.spinner("w-4 h-4")}${t("d.profile.saving")}`;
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
    App.toast(t("d.profile.saved").replace("{n}", String(result.version)), "success");
    await loadDashboard();
  } catch (error) {
    App.toast(errorText(error), "error");
    submitButton.disabled = false;
    submitButton.innerHTML = `${icon("check", "w-4 h-4")}${t("d.profile.save")}`;
  }
});

/* ---------- applications table ---------- */

function applicationTitle(application: Application) {
  return application.title || application.company || application.source_site || t("d.untitled");
}

function renderFilterOptions() {
  const statusSelect = selectEl("filter-status");
  const selected = statusSelect.value;
  const statuses = filterOptions.statuses?.length ? filterOptions.statuses : statusOrder;
  statusSelect.innerHTML = `<option value="">${t("d.filters.allStatuses")}</option>` + statuses.map((status) => `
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
        <p class="text-sm text-muted-foreground">${t("d.table.empty")}</p>
        <button class="btn-secondary btn-sm" data-open-add-job>${icon("plus", "w-3.5 h-3.5")}${t("d.addJob")}</button>
      </div>`;
    return;
  }

  applicationsElement.innerHTML = `
    <table class="w-full min-w-[820px] text-sm">
      <thead>
        <tr class="border-b bg-muted/40 text-left text-xs uppercase tracking-wide text-muted-foreground">
          <th class="px-4 py-3 font-medium">${t("d.table.job")}</th>
          <th class="px-4 py-3 font-medium">${t("d.table.company")}</th>
          <th class="px-4 py-3 font-medium">${t("d.table.site")}</th>
          <th class="px-4 py-3 font-medium">${t("d.filters.status")}</th>
          <th class="px-4 py-3 font-medium">${t("d.table.match")}</th>
          <th class="px-4 py-3 font-medium">${t("d.table.updated")}</th>
          <th class="px-4 py-3 font-medium text-right">${t("d.table.actions")}</th>
        </tr>
      </thead>
      <tbody class="divide-y">
        ${applications.map((application) => `
          <tr class="transition hover:bg-muted/30">
            <td class="px-4 py-3">
              <p class="font-medium">${escapeHtml(applicationTitle(application))}</p>
              <a class="inline-flex items-center gap-1 text-xs text-primary hover:underline" href="${escapeHtml(application.canonical_url)}" target="_blank" rel="noopener noreferrer">${icon("external", "w-3 h-3")}${t("d.table.posting")}</a>
            </td>
            <td class="px-4 py-3 text-muted-foreground">${escapeHtml(application.company || "—")}</td>
            <td class="px-4 py-3 text-muted-foreground">${escapeHtml(application.source_site || "—")}</td>
            <td class="px-4 py-3">${statusSelect(application)}</td>
            <td class="px-4 py-3">${matchBadgeFor(application) || '<span class="text-xs text-muted-foreground">—</span>'}</td>
            <td class="px-4 py-3 text-muted-foreground whitespace-nowrap" title="${escapeHtml(formatDateTime(application.updated_at))}">${escapeHtml(timeAgo(application.updated_at) || "—")}</td>
            <td class="px-4 py-3 text-right">
              <button class="btn-ghost btn-sm" data-show-detail="${escapeHtml(application.id)}">${t("common.details")}</button>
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
        <p class="text-sm text-muted-foreground">${t("d.fu.empty")}</p>
      </div>`;
    return;
  }

  followupsElement.innerHTML = followUps.map((followUp) => `
    <article class="flex flex-wrap items-center gap-3 px-5 py-4">
      <div class="min-w-0 flex-1">
        <button class="font-medium hover:text-primary transition text-left" data-show-detail="${escapeHtml(followUp.application_id)}">
          ${escapeHtml(followUp.title || followUp.company || t("label.application"))}
        </button>
        <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span class="inline-flex items-center gap-1">${icon("calendar", "w-3 h-3")}${escapeHtml(formatDateTime(followUp.due_at))}</span>
          <span class="badge">${escapeHtml(label(followUp.kind))}</span>
          ${reminderDueBadge(followUp.due_at)}
        </div>
        ${followUp.message ? `<p class="mt-1.5 text-xs text-muted-foreground">${escapeHtml(followUp.message)}</p>` : ""}
      </div>
      <button class="btn-secondary btn-sm" data-followup-done="${escapeHtml(followUp.id)}">${icon("check", "w-3.5 h-3.5")}${t("common.done")}</button>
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
              <p class="flex items-center gap-1.5 text-xs text-success"><span class="h-1.5 w-1.5 rounded-full bg-success"></span>${t("d.tg.connected")}</p>
            </div>
          </div>
          <div class="mt-3 space-y-1 text-sm text-muted-foreground">
            ${telegram.telegram_username ? `<p>@${escapeHtml(telegram.telegram_username)}</p>` : ""}
            <p>User ID: ${escapeHtml(telegram.telegram_user_id || "—")}</p>
            <p>${t("d.tg.enabled")}</p>
          </div>
        </div>
        <button class="btn-secondary btn-sm" data-telegram-disconnect="1">${t("d.tg.disconnect")}</button>
      </div>`;
    return;
  }

  telegramIntegrationElement.innerHTML = `
    <div class="flex items-center gap-2">
      <span class="flex h-9 w-9 items-center justify-center rounded-lg bg-muted text-muted-foreground">${icon("send", "w-4 h-4")}</span>
      <div>
        <h3 class="font-semibold">Telegram</h3>
        <p class="flex items-center gap-1.5 text-xs text-muted-foreground"><span class="h-1.5 w-1.5 rounded-full bg-muted-foreground/50"></span>${t("d.tg.notConnected")}</p>
      </div>
    </div>
    <p class="mt-3 text-sm text-muted-foreground">${t("d.tg.hint")}</p>
    ${pendingTelegramLink ? `
      <div class="mt-4 rounded-lg border border-dashed border-primary/50 bg-primary/5 px-4 py-3 text-center font-mono text-lg tracking-[0.3em] text-primary">${escapeHtml(pendingTelegramLink.code)}</div>
      <p class="mt-2 text-xs text-muted-foreground">${t("d.tg.expires")} ${escapeHtml(formatDateTime(pendingTelegramLink.expires_at))}</p>
      ${pendingTelegramLink.telegram_url ? `
        <a class="btn mt-3 w-full" href="${escapeHtml(pendingTelegramLink.telegram_url)}" target="_blank" rel="noopener noreferrer">${icon("send", "w-4 h-4")}${t("d.tg.openLink")}</a>
      ` : `<p class="mt-3 text-xs text-muted-foreground">${t("d.tg.codeHint")}</p>`}
    ` : ""}
    <div class="mt-4 flex gap-2">
      <button class="btn" data-telegram-connect="1">${icon("link", "w-4 h-4")}${t("d.tg.connect")}</button>
      ${pendingTelegramLink ? `<button class="btn-secondary" data-refresh="1">${icon("refresh", "w-4 h-4")}${t("d.tg.refreshStatus")}</button>` : ""}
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
  if (!evaluation) return `<p class="text-sm text-muted-foreground">${t("d.eval.empty")}</p>`;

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
      ${listSection(t("d.eval.matched"), "check", parsed.matched_requirements)}
      ${listSection(t("d.eval.missing"), "alert", parsed.missing_requirements)}
      ${listSection(t("d.eval.risks"), "alert", parsed.risks)}
      ${listSection(t("d.eval.next"), "calendar", parsed.next_steps)}
    </div>`;
}

function renderMatchPanel(match: MatchRecord | null | undefined, hasProfile: boolean) {
  const report = match?.report;
  const actionButton = hasProfile
    ? `<button class="btn-secondary btn-sm" id="drawer-match-score">${icon("gauge", "w-3.5 h-3.5")}${t(match ? "d.match.rescore" : "d.match.score")}</button>`
    : `<button class="btn-secondary btn-sm" data-nav="profile">${icon("user", "w-3.5 h-3.5")}${t("d.match.setup")}</button>`;

  if (!report) {
    return `
      <div class="flex items-center justify-between gap-3">
        <p class="text-sm text-muted-foreground">${t(hasProfile ? "d.match.none" : "d.match.noCv")}</p>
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
        <div class="rounded-lg bg-muted/50 px-2 py-2"><p class="text-xs text-muted-foreground">${t("d.match.skills")}</p><p class="font-semibold">${escapeHtml(report.skills_match)}%</p></div>
        <div class="rounded-lg bg-muted/50 px-2 py-2"><p class="text-xs text-muted-foreground">${t("d.match.domain")}</p><p class="font-semibold">${escapeHtml(report.domain_fit)}%</p></div>
        <div class="rounded-lg bg-muted/50 px-2 py-2"><p class="text-xs text-muted-foreground">${t("d.match.seniority")}</p><p class="font-semibold capitalize">${escapeHtml(label(report.seniority_fit))}</p></div>
      </div>
      ${report.reasoning ? `<p class="text-sm leading-relaxed text-muted-foreground">${escapeHtml(report.reasoning)}</p>` : ""}
      ${(report.deal_breakers || []).length ? `
        <div class="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
          <p class="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-destructive">${icon("alert", "w-3.5 h-3.5")}${t("d.match.dealBreakers")}</p>
          <ul class="list-disc space-y-1 pl-5 text-sm text-destructive">
            ${(report.deal_breakers || []).map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
          </ul>
        </div>` : ""}
      ${listSection(t("d.match.matched"), "check", report.matched)}
      ${listSection(t("d.match.gaps"), "alert", report.gaps)}
      ${listSection(t("d.match.tips"), "sparkles", report.tailoring_tips)}
      <div class="flex items-center justify-between border-t pt-3">
        <p class="text-xs text-muted-foreground">${t("d.match.accurateQ")}</p>
        <div class="flex gap-1">
          ${[["up", "thumbs-up"], ["down", "thumbs-down"]].map(([value, iconName]) => `
            <button class="btn-ghost btn-sm ${match.feedback === value ? "text-primary" : "text-muted-foreground"}" data-match-feedback="${value}" data-posting-id="${escapeHtml(match.job_posting_id)}" title="${t(value === "up" ? "d.match.accurate" : "d.match.inaccurate")}">${icon(iconName, "w-4 h-4")}</button>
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
          ${application.company ? `<div><p class="label mb-0.5!">${t("d.detail.company")}</p><p>${escapeHtml(application.company)}</p></div>` : ""}
          ${application.location ? `<div><p class="label mb-0.5!">${t("d.detail.location")}</p><p>${escapeHtml(application.location)}</p></div>` : ""}
          ${application.source_site ? `<div><p class="label mb-0.5!">${t("d.detail.source")}</p><p>${escapeHtml(application.source_site)}</p></div>` : ""}
          <div><p class="label mb-0.5!">${t("d.table.updated")}</p><p>${escapeHtml(formatDateTime(application.updated_at))}</p></div>
        </div>
        <a class="btn-secondary btn-sm mt-3" href="${escapeHtml(application.canonical_url)}" target="_blank" rel="noopener noreferrer">${icon("external", "w-3.5 h-3.5")}${t("d.detail.openPosting")}</a>
        ${application.requirements ? `<p class="mt-3 rounded-lg bg-muted/50 p-3 text-xs leading-relaxed text-muted-foreground">${escapeHtml(application.requirements)}</p>` : ""}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">${t("d.detail.changeStatus")}</h3>
        <div class="flex gap-2">
          <select id="drawer-status" class="input flex-1">
            ${statusOrder.map((status) => `
              <option value="${escapeHtml(status)}" ${status === application.current_status ? "selected" : ""}>${escapeHtml(label(status))}</option>
            `).join("")}
          </select>
          <button class="btn" id="drawer-status-save">${t("common.update")}</button>
        </div>
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">${t("d.detail.notes")}</h3>
        ${application.notes ? `<pre class="mb-3 max-h-48 overflow-auto whitespace-pre-wrap rounded-lg bg-muted/50 p-3 text-xs leading-relaxed">${escapeHtml(application.notes)}</pre>` : `<p class="mb-3 text-sm text-muted-foreground">${t("d.detail.noNotes")}</p>`}
        <form id="note-form" class="flex gap-2">
          <input name="note" required placeholder="${t("d.detail.notePh")}" class="input flex-1">
          <button type="submit" class="btn-secondary">${t("common.add")}</button>
        </form>
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">${t("d.detail.scheduleReminder")}</h3>
        <form id="followup-form" class="flex flex-wrap gap-2">
          <input type="datetime-local" name="due_at" required class="input w-auto">
          <input name="message" placeholder="${t("d.detail.remindPh")}" class="input min-w-[180px] flex-1">
          <button type="submit" class="btn-secondary">${icon("bell", "w-4 h-4")}${t("d.detail.schedule")}</button>
        </form>
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">${t("d.detail.profileMatch")}</h3>
        ${renderMatchPanel(match, hasProfile)}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">${t("d.detail.evaluation")}</h3>
        ${renderEvaluation(evaluation)}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold">${t("d.detail.history")}</h3>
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
        ` : `<p class="text-sm text-muted-foreground">${t("d.detail.noHistory")}</p>`}
      </div>

      <div class="border-t pt-5">
        <h3 class="mb-3 text-sm font-semibold text-destructive">${t("d.detail.danger")}</h3>
        <button class="btn-secondary border-destructive/40 text-destructive hover:bg-destructive/10" id="drawer-delete">
          ${icon("trash", "w-3.5 h-3.5")}${t("d.detail.delete")}
        </button>
        <p class="mt-2 text-xs text-muted-foreground">${t("d.detail.deleteHint")}</p>
      </div>
    </div>`;
}

async function showApplication(applicationId: number | string | null) {
  try {
    drawerTitle.textContent = t("common.loading");
    drawerContent.innerHTML = `<div class="flex items-center gap-2 text-sm text-muted-foreground">${App.spinner()}${t("common.loading")}</div>`;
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
    App.toast(t("d.toast.jobAdded"), "success");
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
    await updateStatus(select.dataset.statusSelect || null, select.value, t("d.toast.updatedNote"));
    App.toast(t("d.toast.statusUpdated"), "success");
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
      App.toast(t("d.toast.tgDisconnected"), "success");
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
      App.toast(t("d.toast.remDone"), "success");
      await loadDashboard();
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).id === "drawer-status-save") {
    const select = selectEl("drawer-status");
    try {
      await updateStatus(selectedApplicationId, select.value, t("d.toast.updatedNote"));
      await showApplication(selectedApplicationId);
      App.toast(t("d.toast.statusUpdated"), "success");
    } catch (error) {
      App.toast(errorText(error), "error");
    }
    return;
  }

  if ((event.target as HTMLElement).closest("#drawer-delete")) {
    if (!confirm(t("d.confirmDelete"))) return;
    try {
      await App.api(`/api/crm/applications/${selectedApplicationId}`, {
        method: "DELETE",
      });
      App.toast(t("d.toast.deleted"), "success");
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
    button.innerHTML = `${App.spinner("w-3.5 h-3.5")}${t("d.match.scoring")}`;
    try {
      await App.api(`/api/crm/applications/${selectedApplicationId}/match`, {
        method: "POST",
        body: "{}",
      });
      App.toast(t("d.toast.matchUpdated"), "success");
      await loadDashboard();
      await showApplication(selectedApplicationId);
    } catch (error) {
      App.toast(errorText(error), "error");
      button.disabled = false;
      button.innerHTML = `${icon("gauge", "w-3.5 h-3.5")}${t("d.match.score")}`;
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
      App.toast(t("d.toast.noteAdded"), "success");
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
          message: data.message || t("d.detail.remindPh"),
        }),
      });
      await showApplication(selectedApplicationId);
      await loadDashboard();
      App.toast(t("d.toast.remScheduled"), "success");
    } catch (error) {
      App.toast(errorText(error), "error");
    }
  }
});

window.addEventListener("hashchange", () => {
  switchSection(location.hash.replace("#", "") || "overview");
});

App.onLangChange(() => {
  document.title = t("d.docTitle");
  renderChrome();
  renderNav();
  renderFilterOptions();
  if (lastAnalytics) renderOverview(lastAnalytics, lastStats);
  renderBoard();
  renderTable();
  renderFollowups();
  if (lastIntegrations) renderTelegramIntegration(lastIntegrations);
  renderProfile();
  if (selectedApplicationId) showApplication(selectedApplicationId);
});
document.title = t("d.docTitle");

/* ---------- boot ---------- */

switchSection(location.hash.replace("#", "") || "overview");
loadDashboard();

})();
