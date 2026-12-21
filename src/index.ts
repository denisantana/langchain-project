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

  async function init() {
    try {
      const user = await App.requireAuth();
      userIdentity.textContent = user.display_name || user.email || "Signed in";
      const maxPostings = user.max_postings || 10;
      countField.max = String(maxPostings);
      const countLabel = document.querySelector(
        'label[for="count"]'
      ) as HTMLElement;
      countLabel.textContent = `Postings (max ${maxPostings})`;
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
    btn.innerHTML = `${App.spinner("w-4 h-4")} Searching…`;
    statusEl.innerHTML = `${App.spinner("w-4 h-4")}<span>On it — searching the web for you. Give me about a minute…</span>`;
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
      statusEl.innerHTML = `<span class="text-destructive">Search failed: ${App.escapeHtml(errorText(error))}</span>`;
    } finally {
      btn.disabled = false;
      btn.textContent = "Search";
    }
  });

  interface SearchSource {
    title: string;
    url: string;
  }

  function render(data: { answer?: string; jobs?: SearchJob[]; sources?: SearchSource[] }) {
    const jobs = data.jobs || [];
    const sources = data.sources || [];
    let html = "";

    if (data.answer) {
      html += `<div class="mb-4 rounded-lg border-l-2 border-primary bg-card px-4 py-3 text-sm leading-relaxed text-card-foreground">${App.escapeHtml(data.answer)}</div>`;
    }

    if (jobs.length) {
      html += `
      <div class="mb-3 flex items-center justify-between gap-3">
        <p class="text-xs font-medium uppercase tracking-wide text-muted-foreground">${jobs.length} posting${jobs.length > 1 ? "s" : ""} found</p>
        <button class="btn-secondary btn-sm" id="scoreMatches">${App.icon("gauge", "w-3.5 h-3.5")}Score matches</button>
      </div>`;
      html += '<div class="grid gap-3" id="jobGrid">';
      html += jobs.map((job, index) => `
      <article class="card group p-4 sm:p-5 transition hover:border-ring/50 hover:shadow-md" data-job-index="${index}">
        <div class="flex items-start justify-between gap-4">
          <div class="min-w-0">
            <h3 class="font-semibold leading-snug">${App.escapeHtml(job.title)}</h3>
            <div class="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              ${job.company ? `<span class="badge border-primary/30 text-primary">${App.icon("briefcase", "w-3 h-3")}${App.escapeHtml(job.company)}</span>` : ""}
              ${job.location ? `<span class="inline-flex items-center gap-1">${App.icon("pin", "w-3 h-3")}${App.escapeHtml(job.location)}</span>` : ""}
            </div>
          </div>
          ${job.url ? `<a class="btn-secondary btn-sm shrink-0" href="${App.escapeHtml(job.url)}" target="_blank" rel="noopener">${App.icon("external", "w-3.5 h-3.5")}Posting</a>` : ""}
        </div>
        ${job.requirements ? `<p class="mt-3 line-clamp-3 text-sm leading-relaxed text-muted-foreground">${App.escapeHtml(job.requirements)}</p>` : ""}
        <div class="mt-3 flex items-center gap-2 border-t pt-3">
          <button class="btn-ghost btn-sm text-primary" data-save-job="${index}">${App.icon("bookmark", "w-3.5 h-3.5")}Save to pipeline</button>
          <span data-score-slot="${index}"></span>
        </div>
      </article>
    `).join("");
      html += "</div>";
    }

    if (sources.length) {
      html += `
      <details class="mt-5 group">
        <summary class="cursor-pointer select-none text-xs font-medium text-muted-foreground hover:text-foreground transition">Sources (${sources.length})</summary>
        <div class="mt-2 grid gap-1.5">
          ${sources.map((source) => `
            <div class="rounded-lg border bg-muted/40 px-3 py-2 text-xs">
              <span class="block font-medium text-foreground">${App.escapeHtml(source.title)}</span>
              <a class="text-primary hover:underline break-all" href="${App.escapeHtml(source.url)}" target="_blank" rel="noopener">${App.escapeHtml(source.url)}</a>
            </div>
          `).join("")}
        </div>
      </details>`;
    }

    resultsEl.innerHTML = html || '<p class="text-sm text-muted-foreground">No results.</p>';
    resultsEl.dataset.jobs = "1";
    window._lastJobs = jobs;
  }

  document.addEventListener("click", async (event) => {
    const scoreButton = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "#scoreMatches"
    );
    if (!scoreButton) return;
    const jobs = window._lastJobs || [];
    if (!jobs.length || scoreButton.disabled) return;

    scoreButton.disabled = true;
    scoreButton.innerHTML = `${App.spinner("w-3.5 h-3.5")}Checking profile…`;
    try {
      const profile = await App.api("/api/profile");
      if (!profile.profile) {
        App.toast("Set up your profile first — Tracker → Profile.", "error");
        scoreButton.disabled = false;
        scoreButton.innerHTML = `${App.icon("gauge", "w-3.5 h-3.5")}Score matches`;
        return;
      }
    } catch (error) {
      App.toast(errorText(error), "error");
      scoreButton.disabled = false;
      scoreButton.innerHTML = `${App.icon("gauge", "w-3.5 h-3.5")}Score matches`;
      return;
    }

    const scored = new Map<number, number>();
    for (let index = 0; index < jobs.length; index++) {
      const job = jobs[index];
      const slot = resultsEl.querySelector(`[data-score-slot="${index}"]`);
      scoreButton.innerHTML = `${App.spinner("w-3.5 h-3.5")}Scoring ${index + 1}/${jobs.length}…`;
      if (!job.url) {
        if (slot) slot.innerHTML = '<span class="badge text-muted-foreground" title="No posting URL">—</span>';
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
        if (slot) slot.innerHTML = `<span class="badge border-destructive/50 text-destructive" title="${App.escapeHtml(errorText(error))}">failed</span>`;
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
    scoreButton.innerHTML = `${App.icon("refresh", "w-3.5 h-3.5")}Rescore`;
    App.toast("Results sorted by match score", "success");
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
      saveButton.innerHTML = `${App.icon("check", "w-3.5 h-3.5")}Saved`;
      App.toast(
        result.created
          ? `Saved "${job.title || "job"}" to your pipeline`
          : "Already in your pipeline",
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

  init();
})();
