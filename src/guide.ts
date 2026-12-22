(() => {
  const basePath = window.location.pathname.replace(/\/user-guide\/?$/, "");
  App.setBasePath(basePath);

  const { icon } = App;

  const el = (id: string) => document.getElementById(id) as HTMLElement;

  el("brandMark").innerHTML =
    `<span class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">${icon("sparkles", "w-[18px] h-[18px]")}</span><span class="hidden sm:inline">Job <span class="font-normal text-muted-foreground">Hunt</span></span>`;

  function paintThemeButton() {
    const dark = document.documentElement.classList.contains("dark");
    el("themeToggle").innerHTML = icon(dark ? "sun" : "moon", "w-4 h-4");
  }
  paintThemeButton();
  el("themeToggle").addEventListener("click", () => {
    App.toggleTheme();
    paintThemeButton();
  });

  /* ---------- language toggle ---------- */

  const { t } = App;
  App.initLangToggle(el("langToggle"));

  // Inline [data-icon] placeholders inside the prose.
  document.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon || "", el.dataset.iconClass || "w-4 h-4");
  });

  /* ---------- nav ---------- */

  function navLink(href: string, label: string, active: boolean) {
    const base = "rounded-md px-3 py-1.5 font-medium transition ";
    return `<a href="${href}" class="${base}${active
      ? "bg-accent text-accent-foreground"
      : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"}">${label}</a>`;
  }

  function renderNav() {
    el("topNav").innerHTML = [
      navLink(`${basePath}/`, t("nav.search"), false),
      navLink(`${basePath}/dashboard`, t("nav.tracker"), false),
      navLink(`${basePath}/user-guide`, t("nav.guide"), true),
    ].join("");
  }

  let anonymous = false;

  function renderIdentity() {
    if (!anonymous) return;
    const identity = el("userIdentity");
    identity.innerHTML = `<a class="text-xs font-medium text-primary hover:underline" href="${basePath}/login">${t("common.signIn")}</a>`;
  }

  App.onLangChange(() => {
    renderNav();
    renderIdentity();
  });

  async function init() {
    const response = await fetch(`${basePath}/api/auth/me`, {
      credentials: "same-origin",
    }).catch(() => null);
    if (response?.ok) {
      const me = await response.json();
      el("userIdentity").textContent = me.display_name || me.email || "";
      el("logoutButton").innerHTML = icon("logout", "w-4 h-4");
      el("logoutButton").addEventListener("click", () => App.logout());
      if (me.role === "admin") {
        const adminLink = document.getElementById(
          "adminLink"
        ) as HTMLAnchorElement;
        adminLink.href = `${basePath}/admin`;
        adminLink.innerHTML = `${icon("shield", "w-3.5 h-3.5")}Admin`;
        adminLink.classList.remove("hidden");
        adminLink.classList.add("inline-flex");
      }
      renderNav();
      return;
    }
    // Anonymous visitor on the public user guide — offer sign-in instead.
    renderNav();
    anonymous = true;
    const identity = el("userIdentity");
    identity.classList.remove("hidden", "md:block");
    renderIdentity();
    el("logoutButton").classList.add("hidden");
  }

  init();
})();
