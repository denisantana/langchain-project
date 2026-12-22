const App: AppApi = (() => {
  let csrfToken = "";
  let basePath = "";

  function setBasePath(path: string) {
    basePath = path.replace(/\/+$/, "");
  }

  // ---- i18n ----
  type Lang = "id" | "en";
  type Dict = Record<string, { id: string; en: string }>;

  let currentLang: Lang =
    (document.documentElement.dataset.lang as Lang) ||
    (localStorage.getItem("ajs-lang") === "en" ? "en" : "id");

  const STRINGS: Dict = {};

  const langListeners: (() => void)[] = [];

  function t(key: string) {
    return STRINGS[key]?.[currentLang] ?? STRINGS[key]?.en ?? key;
  }

  function addStrings(dict: Dict) {
    Object.assign(STRINGS, dict);
  }

  function lang() {
    return currentLang;
  }

  function onLangChange(fn: () => void) {
    langListeners.push(fn);
  }

  function applyLanguage(next: string) {
    currentLang = next === "en" ? "en" : "id";
    localStorage.setItem("ajs-lang", currentLang);
    document.documentElement.dataset.lang = currentLang;
    document.documentElement.lang = currentLang;
    document.querySelectorAll("[data-lang-btn]").forEach((node) => {
      const el = node as HTMLElement;
      const active = el.dataset.langBtn === currentLang;
      el.classList.toggle("bg-card", active);
      el.classList.toggle("text-foreground", active);
      el.classList.toggle("shadow-sm", active);
      el.classList.toggle("text-muted-foreground", !active);
    });
    document.querySelectorAll("[data-i18n]").forEach((node) => {
      const el = node as HTMLElement;
      el.textContent = t(el.dataset.i18n || "");
    });
    document.querySelectorAll("[data-i18n-html]").forEach((node) => {
      const el = node as HTMLElement;
      el.innerHTML = t(el.dataset.i18nHtml || "");
    });
    document.querySelectorAll("[data-i18n-ph]").forEach((node) => {
      const el = node as HTMLInputElement;
      el.placeholder = t(el.dataset.i18nPh || "");
    });
    document.querySelectorAll("[data-i18n-title]").forEach((node) => {
      const el = node as HTMLElement;
      el.title = t(el.dataset.i18nTitle || "");
    });
    langListeners.forEach((fn) => fn());
  }

  function initLangToggle(container: HTMLElement | null) {
    if (!container) return;
    container.innerHTML = `<span class="flex items-center gap-0.5 rounded-lg border bg-muted/50 p-0.5 text-xs font-medium">
    <button type="button" data-lang-btn="en" class="rounded-md px-2 py-1 transition">EN</button>
    <button type="button" data-lang-btn="id" class="rounded-md px-2 py-1 transition">ID</button>
  </span>`;
    container.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
      const button = (event.target as HTMLElement).closest(
        "[data-lang-btn]",
      ) as HTMLElement | null;
      if (button) applyLanguage(button.dataset.langBtn || "id");
    });
    applyLanguage(currentLang);
  }

  function escapeHtml(value: unknown) {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "'": "&#39;",
      '"': "&quot;",
    };
    return String(value ?? "").replace(/[&<>'"]/g, (character) => map[character]);
  }

  function label(value: unknown) {
    const raw = String(value || "");
    const hit = STRINGS[`label.${raw}`];
    if (hit) return hit[currentLang];
    return raw.replaceAll("_", " ");
  }

  function localeTag() {
    return currentLang === "id" ? "id-ID" : "en-US";
  }

  function formatDate(value?: string | null) {
    if (!value) return "—";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleDateString(localeTag(), {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  }

  function formatDateTime(value?: string | null) {
    if (!value) return "—";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    return parsed.toLocaleString(localeTag(), {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  }

  function timeAgo(value?: string | null) {
    if (!value) return "";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "";
    const seconds = Math.max(0, (Date.now() - parsed.getTime()) / 1000);
    const units: [number, string][] = [
      [31536000, "y"],
      [2592000, "mo"],
      [604800, "w"],
      [86400, "d"],
      [3600, "h"],
      [60, "m"],
    ];
    for (const [size, suffix] of units) {
      if (seconds >= size)
        return t(`time.${suffix}`).replace(
          "{n}",
          String(Math.floor(seconds / size)),
        );
    }
    return t("time.now");
  }

  function dueDays(value?: string | null) {
    if (!value) return null;
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return null;
    return Math.ceil((parsed.getTime() - Date.now()) / 86400000);
  }

  function daysUntil(value?: string | null) {
    const days = dueDays(value);
    if (days === null) return null;
    if (days < 0) return t("due.overdue").replace("{n}", String(-days));
    if (days === 0) return t("due.today");
    if (days === 1) return t("due.tomorrow");
    return t("due.in").replace("{n}", String(days));
  }

  async function api(path: string, options: RequestInit = {}) {
    const method = options.method || "GET";
    const headers: Record<string, string> = {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...((options.headers as Record<string, string>) || {}),
    };
    if (method !== "GET") headers["X-CSRF-Token"] = csrfToken;

    const response = await fetch(`${basePath}${path}`, {
      ...options,
      credentials: "same-origin",
      headers,
    });

    if (response.status === 401) {
      window.location.href = `${basePath}/login`;
      throw new Error("Login required");
    }
    if (!response.ok) {
      let detail = `Request failed with ${response.status}`;
      try {
        const body = await response.json();
        detail = body.detail || detail;
      } catch {
        try {
          detail = (await response.text()) || detail;
        } catch { /* keep default */ }
      }
      throw new Error(detail);
    }
    return response.json();
  }

  async function apiUpload(path: string, formData: FormData) {
    const response = await fetch(`${basePath}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "X-CSRF-Token": csrfToken },
      body: formData,
    });
    if (response.status === 401) {
      window.location.href = `${basePath}/login`;
      throw new Error("Login required");
    }
    if (!response.ok) {
      let detail = `Request failed with ${response.status}`;
      try {
        detail = (await response.json()).detail || detail;
      } catch { /* keep default */ }
      throw new Error(detail);
    }
    return response.json();
  }

  async function requireAuth() {
    const me = await api("/api/auth/me");
    csrfToken = me.csrf_token;
    return me;
  }

  async function logout() {
    try {
      await api("/api/auth/logout", { method: "POST", body: "{}" });
    } finally {
      window.location.href = `${basePath}/login`;
    }
  }

  function toast(message: string, type: ToastType = "info") {
    let container = document.getElementById("toasts");
    if (!container) {
      container = document.createElement("div");
      container.id = "toasts";
      container.className =
        "fixed bottom-4 right-4 z-[100] flex flex-col gap-2 w-[min(92vw,360px)]";
      document.body.appendChild(container);
    }
    const colors: Record<ToastType, string> = {
      success: "border-success/40 text-success",
      error: "border-destructive/50 text-destructive",
      info: "border-border text-foreground",
    };
    const icons: Record<ToastType, string> = { success: "check", error: "alert", info: "bell" };
    const el = document.createElement("div");
    el.className = `card flex items-start gap-2.5 px-3.5 py-3 text-sm shadow-lg shadow-black/20 ${colors[type] || colors.info} animate-[toastIn_0.2s_ease]`;
    el.innerHTML = `${icon(icons[type] || "bell", "w-4 h-4 mt-0.5 shrink-0")}<span class="text-foreground">${escapeHtml(message)}</span>`;
    container.appendChild(el);
    setTimeout(() => {
      el.style.transition = "opacity 0.25s, transform 0.25s";
      el.style.opacity = "0";
      el.style.transform = "translateY(4px)";
      setTimeout(() => el.remove(), 260);
    }, 4000);
  }

  const ICONS: Record<string, string> = {
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    dashboard: '<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>',
    kanban: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 7v7"/><path d="M12 7v4"/><path d="M16 7v9"/>',
    table: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M12 9v12"/>',
    chart: '<path d="M3 3v16a2 2 0 0 0 2 2h16"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    external: '<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
    briefcase: '<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/><rect width="20" height="14" x="2" y="6" rx="2"/>',
    bookmark: '<path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z"/>',
    pin: '<path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0"/><circle cx="12" cy="10" r="3"/>',
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
    sparkles: '<path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z"/>',
    mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
    grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
    note: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8.5L15.5 3Z"/><path d="M15 3v6h6"/>',
    inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
    user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" x2="12" y1="3" y2="15"/>',
    gauge: '<path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/>',
    target: '<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    file: '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/>',
    zap: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
    shield: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
    "thumbs-up": '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
    "thumbs-down": '<path d="M17 14V2"/><path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"/>',
    ticket: '<path d="M2 9a3 3 0 0 1 0 6v2a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-2a3 3 0 0 1 0-6V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2Z"/><path d="M13 5v2"/><path d="M13 17v2"/><path d="M13 11v2"/>',
    copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
    "arrow-left": '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    eye: '<path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"/><circle cx="12" cy="12" r="3"/>',
    "eye-off": '<path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"/><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"/><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"/><path d="m2 2 20 20"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
  };

  function icon(name: string, className = "w-4 h-4") {
    const path = ICONS[name] || "";
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${className}">${path}</svg>`;
  }

  const STATUS_ORDER = [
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
  ];

  const STATUS_STYLES: Record<string, string> = {
    saved: "border-slate-400/40 text-slate-500 dark:text-slate-400",
    evaluated: "border-violet-400/40 text-violet-600 dark:text-violet-400",
    applied: "border-sky-400/40 text-sky-600 dark:text-sky-400",
    recruiter_contact: "border-cyan-400/40 text-cyan-600 dark:text-cyan-400",
    hr_interview: "border-amber-400/40 text-amber-600 dark:text-amber-400",
    technical_interview: "border-orange-400/40 text-orange-600 dark:text-orange-400",
    offer: "border-emerald-400/40 text-emerald-600 dark:text-emerald-400",
    rejected: "border-red-400/40 text-red-600 dark:text-red-400",
    withdrawn: "border-zinc-400/40 text-zinc-500 dark:text-zinc-400",
    archived: "border-stone-400/40 text-stone-500 dark:text-stone-400",
  };

  const STATUS_DOTS: Record<string, string> = {
    saved: "bg-slate-400",
    evaluated: "bg-violet-400",
    applied: "bg-sky-400",
    recruiter_contact: "bg-cyan-400",
    hr_interview: "bg-amber-400",
    technical_interview: "bg-orange-400",
    offer: "bg-emerald-400",
    rejected: "bg-red-400",
    withdrawn: "bg-zinc-400",
    archived: "bg-stone-400",
  };

  function statusBadge(status: string) {
    const style = STATUS_STYLES[status] || STATUS_STYLES.saved;
    return `<span class="badge ${style}">${escapeHtml(label(status))}</span>`;
  }

  function statusDot(status: string) {
    return `<span class="inline-block h-2 w-2 rounded-full ${STATUS_DOTS[status] || STATUS_DOTS.saved}"></span>`;
  }

  function matchStyle(score: number) {
    if (score >= 75) return "border-emerald-400/50 text-emerald-600 dark:text-emerald-400";
    if (score >= 55) return "border-sky-400/50 text-sky-600 dark:text-sky-400";
    if (score >= 35) return "border-amber-400/50 text-amber-600 dark:text-amber-400";
    return "border-border text-muted-foreground";
  }

  function matchBadge(score: number | null | undefined, stale = false) {
    if (score === null || score === undefined) return "";
    return `<span class="badge ${matchStyle(score)}" title="${t("match.title")}${stale ? t("match.staleTitle") : ""}">${icon("gauge", "w-3 h-3")}${escapeHtml(score)}${stale ? ` ·${t("match.stale")}` : ""}</span>`;
  }

  function verdictBadge(verdict: string) {
    const styles: Record<string, string> = {
      strong: "border-emerald-400/50 text-emerald-600 dark:text-emerald-400",
      worth_applying: "border-sky-400/50 text-sky-600 dark:text-sky-400",
      stretch: "border-amber-400/50 text-amber-600 dark:text-amber-400",
      skip: "border-red-400/50 text-red-500 dark:text-red-400",
    };
    const text = STRINGS[`verdict.${verdict}`]?.[currentLang] || label(verdict) || t("common.unknown");
    return `<span class="badge ${styles[verdict] || "border-border text-muted-foreground"}">${escapeHtml(text)}</span>`;
  }

  function initTheme() {
    const theme = localStorage.getItem("ajs-theme") || "dark";
    document.documentElement.classList.toggle("dark", theme !== "light");
    return theme;
  }

  function toggleTheme() {
    const isDark = !document.documentElement.classList.contains("dark");
    document.documentElement.classList.toggle("dark", isDark);
    localStorage.setItem("ajs-theme", isDark ? "dark" : "light");
    return isDark;
  }

  function spinner(className = "w-4 h-4") {
    return `<svg class="animate-spin ${className}" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-90" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z"/></svg>`;
  }

  return {
    setBasePath,
    api,
    apiUpload,
    requireAuth,
    logout,
    toast,
    escapeHtml,
    label,
    formatDate,
    formatDateTime,
    timeAgo,
    daysUntil,
    dueDays,
    icon,
    spinner,
    statusBadge,
    statusDot,
    matchBadge,
    matchStyle,
    verdictBadge,
    initTheme,
    toggleTheme,
    t,
    addStrings,
    lang,
    onLangChange,
    applyLanguage,
    initLangToggle,
    STATUS_ORDER,
    STATUS_STYLES,
    STATUS_DOTS,
  };
})();
