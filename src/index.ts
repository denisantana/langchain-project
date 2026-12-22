(() => {
  const basePath = window.location.pathname
    .replace(/\/index\.html$/, "")
    .replace(/\/+$/, "");
  App.setBasePath(basePath);

  const el = (id: string) => document.getElementById(id) as HTMLElement;

  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  const form = document.getElementById("searchForm") as HTMLFormElement;
  const btn = document.getElementById("submitBtn") as HTMLButtonElement;
  const statusEl = el("status");
  const resultsEl = el("results");
  const userIdentity = el("userIdentity");
  const dashboardLink = document.getElementById(
    "dashboardLink"
  ) as HTMLAnchorElement;
  const logoutButton = el("logoutButton");
  const themeToggle = el("themeToggle");

  const queryField = form.elements.namedItem("query") as HTMLInputElement;
  const siteField = form.elements.namedItem("site") as HTMLSelectElement;
  const countField = form.elements.namedItem("count") as HTMLInputElement;

  const { t } = App;
  App.initLangToggle(document.getElementById("langToggle"));

  el("brandIcon").innerHTML = App.icon("sparkles", "w-[18px] h-[18px]");
  el("searchIcon").innerHTML = App.icon("search", "w-4 h-4");
  dashboardLink.href = `${basePath}/dashboard`;

  function paintThemeButton() {
    const dark = document.documentElement.classList.contains("dark");
    themeToggle.innerHTML = App.icon(dark ? "sun" : "moon", "w-4 h-4");
  }
  paintThemeButton();
  themeToggle.addEventListener("click", () => {
    App.toggleTheme();
    paintThemeButton();
  });

  let maxPostings = 10;

  function paintCountLabel() {
    const countLabel = document.querySelector(
      'label[for="count"]'
    ) as HTMLElement;
    countLabel.textContent = t("s.countLabel").replace(
      "{n}",
      String(maxPostings)
    );
  }

  async function init() {
    try {
      const user = await App.requireAuth();
      userIdentity.textContent =
        user.display_name || user.email || t("s.signedIn");
      maxPostings = user.max_postings || 10;
      countField.max = String(maxPostings);
      paintCountLabel();
      if (user.role === "admin") {
        const adminLink = document.getElementById(
          "adminLink"
        ) as HTMLAnchorElement;
        adminLink.href = `${basePath}/admin`;
        adminLink.innerHTML = `${App.icon("shield", "w-3.5 h-3.5")}Admin`;
        adminLink.classList.remove("hidden");
        adminLink.classList.add("inline-flex");
      }
      btn.disabled = false;
    } catch {
      /* requireAuth redirects on 401 */
    }
  }

  logoutButton.innerHTML = App.icon("logout", "w-4 h-4");
  logoutButton.addEventListener("click", () => App.logout());

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    btn.disabled = true;
    btn.innerHTML = `${App.spinner("w-4 h-4")} ${t("s.searching")}`;
    statusEl.innerHTML = `${App.spinner("w-4 h-4")}<span>${t("s.searchWait")}</span>`;
    showSkeleton(Math.min(parseInt(countField.value, 10) || 3, 5));

    const body = {
      query: queryField.value,
      site: siteField.value,
      count: parseInt(countField.value, 10) || 3,
    };

    try {
      const data = await App.api("/api/search", {
        method: "POST",
        body: JSON.stringify(body),
      });
      statusEl.innerHTML = "";
      render(data);
    } catch (error) {
      resultsEl.innerHTML = "";
      statusEl.innerHTML = `<span class="text-destructive">${t("s.failed").replace("{e}", App.escapeHtml(errorText(error)))}</span>`;
    } finally {
      btn.disabled = false;
      btn.textContent = t("s.search");
    }
  });

  interface SearchSource {
    title: string;
    url: string;
  }

  let lastData: {
    answer?: string;
    jobs?: SearchJob[];
    sources?: SearchSource[];
  } | null = null;

  function fallbackUrl(job: SearchJob): string {
    const q = `${job.title} ${job.company}`.trim();
    if (job.url) {
      try {
        const host = new URL(job.url).hostname.replace(/^www\./, "");
        if (host.endsWith("linkedin.com"))
          return `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(q)}`;
        return `https://www.google.com/search?q=${encodeURIComponent(`site:${host} ${q}`)}`;
      } catch {
        /* fall through */
      }
    }
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }

  function render(data: { answer?: string; jobs?: SearchJob[]; sources?: SearchSource[] }) {
    const jobs = data.jobs || [];
    let html = "";

    if (data.answer) {
      html += `<div class="mb-4 rounded-lg border-l-2 border-primary bg-card px-4 py-3 text-sm leading-relaxed text-card-foreground">${App.escapeHtml(data.answer)}</div>`;
    }

    if (jobs.length) {
      html += `
      <div class="mb-3 flex items-center justify-between gap-3">
        <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">${t("s.found").replace("{n}", String(jobs.length)).replace("{p}", jobs.length > 1 ? "s" : "")}</p>
        <button class="btn-secondary btn-sm" id="scoreMatches">${App.icon("gauge", "w-3.5 h-3.5")}${t("s.scoreMatches")}</button>
      </div>`;
      html += '<div class="grid gap-3" id="jobGrid">';
      html += jobs.map((job, index) => `
      <article class="card group p-4 sm:p-5 transition hover:border-ring/50 hover:shadow-md ${job.closed ? "opacity-70" : ""}" data-job-index="${index}">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <h3 class="font-semibold leading-snug">${App.escapeHtml(job.title)}${job.closed ? ` <span class="badge border-destructive/50 text-destructive align-middle">${t("s.closed")}</span>` : ""}</h3>
            <div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              ${job.company ? `<span class="badge border-primary/30 text-primary">${App.icon("briefcase", "w-3 h-3")}${App.escapeHtml(job.company)}</span>` : ""}
              ${job.location ? `<span class="inline-flex items-center gap-1">${App.icon("pin", "w-3 h-3")}${App.escapeHtml(job.location)}</span>` : ""}
            </div>
          </div>
          ${job.url ? `<a class="btn-secondary btn-sm shrink-0" href="${App.escapeHtml(job.url)}" target="_blank" rel="noopener">${App.icon("external", "w-3.5 h-3.5")}${t("s.posting")}</a>` : ""}
        </div>
        ${job.requirements ? `<p class="mt-3 line-clamp-3 text-sm leading-relaxed text-muted-foreground">${App.escapeHtml(job.requirements)}</p>` : ""}
        <div class="mt-3 flex items-center gap-2 border-t pt-3">
          <button class="btn-ghost btn-sm text-primary" data-save-job="${index}">${App.icon("bookmark", "w-3.5 h-3.5")}${t("s.save")}</button>
          <span data-score-slot="${index}"></span>
          <a class="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline" href="${App.escapeHtml(fallbackUrl(job))}" target="_blank" rel="noopener" title="${App.escapeHtml(t("s.findAgainHint"))}">${App.icon("search", "w-3 h-3")}${t("s.findAgain")}</a>
        </div>
      </article>
    `).join("");
      html += "</div>";
    }

    resultsEl.innerHTML = html || `<p class="text-sm text-muted-foreground">${t("s.noResults")}</p>`;
    resultsEl.dataset.jobs = "1";
    window._lastJobs = jobs;
    lastData = data;
  }

  document.addEventListener("click", async (event) => {
    const scoreButton = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "#scoreMatches"
    );
    if (!scoreButton) return;
    const jobs = window._lastJobs || [];
    if (!jobs.length || scoreButton.disabled) return;

    scoreButton.disabled = true;
    scoreButton.innerHTML = `${App.spinner("w-3.5 h-3.5")}${t("s.checking")}`;
    try {
      const profile = await App.api("/api/profile");
      if (!profile.profile) {
        App.toast(t("s.noProfile"), "error");
        scoreButton.disabled = false;
        scoreButton.innerHTML = `${App.icon("gauge", "w-3.5 h-3.5")}${t("s.scoreMatches")}`;
        return;
      }
    } catch (error) {
      App.toast(errorText(error), "error");
      scoreButton.disabled = false;
      scoreButton.innerHTML = `${App.icon("gauge", "w-3.5 h-3.5")}${t("s.scoreMatches")}`;
      return;
    }

    const scored = new Map<number, number>();
    for (let index = 0; index < jobs.length; index++) {
      const job = jobs[index];
      const slot = resultsEl.querySelector(`[data-score-slot="${index}"]`);
      scoreButton.innerHTML = `${App.spinner("w-3.5 h-3.5")}${t("s.scoring").replace("{a}", String(index + 1)).replace("{b}", String(jobs.length))}`;
      if (!job.url) {
        if (slot) slot.innerHTML = `<span class="badge text-muted-foreground" title="${t("s.noUrl")}">—</span>`;
        continue;
      }
      try {
        const result = await App.api("/api/match/posting", {
          method: "POST",
          body: JSON.stringify({
            url: job.url,
            title: job.title || "",
            company: job.company || "",
            location: job.location || "",
            requirements: job.requirements || "",
          }),
        });
        const report = result.report?.report || result.report || {};
        scored.set(index, report.overall_score ?? 0);
        if (slot) slot.innerHTML = `${App.matchBadge(report.overall_score)}${App.verdictBadge(report.verdict)}`;
      } catch (error) {
        if (slot) slot.innerHTML = `<span class="badge border-destructive/50 text-destructive" title="${App.escapeHtml(errorText(error))}">${t("s.failedBadge")}</span>`;
      }
    }

    const grid = document.getElementById("jobGrid");
    if (grid && scored.size) {
      ([...grid.children] as HTMLElement[])
        .sort(
          (a, b) =>
            (scored.get(Number(b.dataset.jobIndex)) ?? -1) -
            (scored.get(Number(a.dataset.jobIndex)) ?? -1)
        )
        .forEach((card) => grid.appendChild(card));
    }
    scoreButton.disabled = false;
    scoreButton.innerHTML = `${App.icon("refresh", "w-3.5 h-3.5")}${t("s.rescore")}`;
    App.toast(t("s.sorted"), "success");
  });

  document.addEventListener("click", async (event) => {
    const saveButton = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "[data-save-job]"
    );
    if (!saveButton) return;
    const job = (window._lastJobs || [])[Number(saveButton.dataset.saveJob)];
    if (!job || saveButton.disabled) return;
    saveButton.disabled = true;
    try {
      const result = await App.api("/api/crm/applications", {
        method: "POST",
        body: JSON.stringify({
          url: job.url || `search-result-${Date.now()}`,
          title: job.title || "",
          company: job.company || "",
          location: job.location || "",
          requirements: job.requirements || "",
        }),
      });
      saveButton.innerHTML = `${App.icon("check", "w-3.5 h-3.5")}${t("s.saved")}`;
      App.toast(
        result.created
          ? t("s.savedToast").replace("{t}", job.title || t("label.application"))
          : t("s.alreadySaved"),
        "success"
      );
    } catch (error) {
      saveButton.disabled = false;
      App.toast(errorText(error), "error");
    }
  });

  function showSkeleton(count: number) {
    let html = '<div class="grid gap-3">';
    for (let i = 0; i < count; i++) {
      html += `
      <div class="card p-4 sm:p-5 animate-pulse">
        <div class="h-4 w-2/5 rounded bg-muted"></div>
        <div class="mt-2 h-3 w-1/4 rounded bg-muted"></div>
        <div class="mt-4 h-3 w-full rounded bg-muted"></div>
        <div class="mt-1.5 h-3 w-4/5 rounded bg-muted"></div>
      </div>`;
    }
    resultsEl.innerHTML = html + "</div>";
  }

  App.onLangChange(() => {
    document.title = t("s.docTitle");
    paintCountLabel();
    if (lastData) render(lastData);
  });
  document.title = t("s.docTitle");

  init();
})();
