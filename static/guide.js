"use strict";
(() => {
  const basePath = window.location.pathname.replace(/\/user-guide\/?$/, "");
  App.setBasePath(basePath);
  const { icon } = App;
  const el = (id) => document.getElementById(id);
  el("brandMark").innerHTML = `<span class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">${icon("sparkles", "w-[18px] h-[18px]")}</span><span class="hidden sm:inline">Job <span class="font-normal text-muted-foreground">Hunt</span></span>`;
  function paintThemeButton() {
    const dark = document.documentElement.classList.contains("dark");
    el("themeToggle").innerHTML = icon(dark ? "sun" : "moon", "w-4 h-4");
  }
  paintThemeButton();
  el("themeToggle").addEventListener("click", () => {
    App.toggleTheme();
    paintThemeButton();
  });
  let currentLang = localStorage.getItem("ajs-lang") || "en";
  function applyLanguage(lang) {
    currentLang = lang === "id" ? "id" : "en";
    localStorage.setItem("ajs-lang", currentLang);
    document.documentElement.lang = currentLang;
    document.querySelectorAll("[data-lang]").forEach((el2) => {
      el2.classList.toggle("hidden", el2.dataset.lang !== currentLang);
    });
    document.querySelectorAll("[data-lang-btn]").forEach((el2) => {
      const active = el2.dataset.langBtn === currentLang;
      el2.classList.toggle("bg-card", active);
      el2.classList.toggle("text-foreground", active);
      el2.classList.toggle("shadow-sm", active);
      el2.classList.toggle("text-muted-foreground", !active);
    });
  }
  const langToggle = el("langToggle");
  langToggle.innerHTML = `
  <div class="flex items-center gap-0.5 rounded-lg border bg-muted/50 p-0.5 text-xs font-medium">
    <button type="button" data-lang-btn="en" class="rounded-md px-2 py-1 transition">EN</button>
    <button type="button" data-lang-btn="id" class="rounded-md px-2 py-1 transition">ID</button>
  </div>`;
  langToggle.addEventListener("click", (event) => {
    const button = event.target.closest(
      "[data-lang-btn]"
    );
    if (button) applyLanguage(button.dataset.langBtn || "en");
  });
  applyLanguage(currentLang);
  document.querySelectorAll("[data-icon]").forEach((el2) => {
    el2.innerHTML = icon(el2.dataset.icon || "", el2.dataset.iconClass || "w-4 h-4");
  });
  function navLink(href, label, active) {
    const base = "rounded-md px-3 py-1.5 font-medium transition ";
    return `<a href="${href}" class="${base}${active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground"}">${label}</a>`;
  }
  function renderNav() {
    el("topNav").innerHTML = [
      navLink(`${basePath}/`, "Search", false),
      navLink(`${basePath}/dashboard`, "Tracker", false),
      navLink(`${basePath}/user-guide`, "Guide", true)
    ].join("");
  }
  async function init() {
    const response = await fetch(`${basePath}/api/auth/me`, {
      credentials: "same-origin"
    }).catch(() => null);
    if (response?.ok) {
      const me = await response.json();
      el("userIdentity").textContent = me.display_name || me.email || "";
      el("logoutButton").innerHTML = icon("logout", "w-4 h-4");
      el("logoutButton").addEventListener("click", () => App.logout());
      if (me.role === "admin") {
        const adminLink = document.getElementById(
          "adminLink"
        );
        adminLink.href = `${basePath}/admin`;
        adminLink.innerHTML = `${icon("shield", "w-3.5 h-3.5")}Admin`;
        adminLink.classList.remove("hidden");
        adminLink.classList.add("inline-flex");
      }
      renderNav();
      return;
    }
    renderNav();
    const identity = el("userIdentity");
    identity.classList.remove("hidden", "md:block");
    identity.innerHTML = `<a class="text-xs font-medium text-primary hover:underline" href="${basePath}/login">Sign in</a>`;
    el("logoutButton").classList.add("hidden");
  }
  init();
})();
