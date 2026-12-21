"use strict";
(() => {
  const basePath = window.location.pathname.replace(/\/login\/?$/, "");
  App.setBasePath(basePath);
  const el = (id) => document.getElementById(id);
  const field = (id) => document.getElementById(id);
  const form = (id) => document.getElementById(id);
  const loginTab = el("loginTab");
  const registerTab = el("registerTab");
  const loginForm = form("loginForm");
  const registerForm = form("registerForm");
  const verifyForm = form("verifyForm");
  const verifyEmail = field("verifyEmail");
  const verifyEmailLabel = el("verifyEmailLabel");
  const errorMessage = el("errorMessage");
  const successMessage = el("successMessage");
  const errorText = (error) => error instanceof Error ? error.message : String(error);
  document.querySelectorAll("[data-toggle-password]").forEach(
    (button) => {
      button.innerHTML = App.icon("eye", "w-4 h-4");
      button.addEventListener("click", () => {
        const input = field(button.dataset.togglePassword || "");
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        button.innerHTML = App.icon(show ? "eye-off" : "eye", "w-4 h-4");
        button.setAttribute(
          "aria-label",
          show ? "Hide password" : "Show password"
        );
      });
    }
  );
  const features = [
    ["search", "AI-powered job search across LinkedIn, Jobstreet, Glints and more"],
    ["kanban", "Kanban pipeline from saved to offer \u2014 no more spreadsheets"],
    ["bell", "Follow-up reminders so no application goes silent"],
    ["send", "Telegram bot integration for search, saves and alerts"]
  ];
  const brand = `<span class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">${App.icon("sparkles", "w-[18px] h-[18px]")}</span><span>Job <span class="text-muted-foreground font-normal">Hunt</span></span>`;
  el("brandMark").innerHTML = brand;
  el("brandMarkMobile").innerHTML = brand;
  el("featureList").innerHTML = features.map(
    ([icon, text]) => `<li class="flex items-start gap-3"><span class="mt-0.5 text-primary">${App.icon(icon, "w-4 h-4")}</span>${text}</li>`
  ).join("");
  function showError(message) {
    successMessage.classList.add("hidden");
    errorMessage.textContent = message;
    errorMessage.classList.remove("hidden");
  }
  function showSuccess(message) {
    errorMessage.classList.add("hidden");
    successMessage.textContent = message;
    successMessage.classList.remove("hidden");
  }
  function setMode(mode) {
    const registering = mode === "register";
    loginTab.classList.toggle("bg-card", !registering);
    loginTab.classList.toggle("shadow-sm", !registering);
    loginTab.classList.toggle("text-foreground", !registering);
    loginTab.classList.toggle("text-muted-foreground", registering);
    registerTab.classList.toggle("bg-card", registering);
    registerTab.classList.toggle("shadow-sm", registering);
    registerTab.classList.toggle("text-foreground", registering);
    registerTab.classList.toggle("text-muted-foreground", !registering);
    loginForm.classList.toggle("hidden", registering);
    registerForm.classList.toggle("hidden", !registering);
    verifyForm.classList.add("hidden");
    errorMessage.classList.add("hidden");
    successMessage.classList.add("hidden");
  }
  async function postAuth(path, payload) {
    const response = await fetch(`${basePath}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "fetch"
      },
      body: JSON.stringify(payload)
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.detail || `Request failed with ${response.status}`);
    }
    return body;
  }
  function showVerification(result) {
    verifyEmail.value = result.email;
    verifyEmailLabel.textContent = result.email;
    loginForm.classList.add("hidden");
    registerForm.classList.add("hidden");
    verifyForm.classList.remove("hidden");
    const developmentCode = result.dev_verification_code ? ` Development code: ${result.dev_verification_code}` : "";
    showSuccess(`Verification code sent.${developmentCode}`);
  }
  loginTab.addEventListener("click", () => setMode("login"));
  registerTab.addEventListener("click", () => setMode("register"));
  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = loginForm.querySelector(
      "button[type=submit]"
    );
    button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(loginForm).entries());
      const result = await postAuth("/api/auth/login", data);
      window.location.href = result.redirect || basePath || "/";
    } catch (error) {
      showError(errorText(error));
    } finally {
      button.disabled = false;
    }
  });
  registerForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (field("registerPassword").value !== field("registerPasswordConfirm").value) {
      showError("Passwords do not match.");
      return;
    }
    const button = registerForm.querySelector(
      "button[type=submit]"
    );
    button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(registerForm).entries());
      showVerification(await postAuth("/api/auth/register", data));
    } catch (error) {
      showError(errorText(error));
    } finally {
      button.disabled = false;
    }
  });
  verifyForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = verifyForm.querySelector(
      "button[type=submit]"
    );
    button.disabled = true;
    try {
      const data = Object.fromEntries(new FormData(verifyForm).entries());
      const result = await postAuth("/api/auth/verify-email", data);
      window.location.href = result.redirect || basePath || "/";
    } catch (error) {
      showError(errorText(error));
    } finally {
      button.disabled = false;
    }
  });
  el("resendCode").addEventListener("click", async () => {
    try {
      const result = await postAuth("/api/auth/resend-verification", {
        email: verifyEmail.value
      });
      showVerification(result);
    } catch (error) {
      showError(errorText(error));
    }
  });
  fetch(`${basePath}/api/auth/providers`, { credentials: "same-origin" }).then((response) => response.ok ? response.json() : {}).then((providers) => {
    const mode = providers.registration_mode;
    const registerHint = el("registerHint");
    if (mode === "open") {
      registerHint.textContent = "Minimum 12 characters. Registration is open.";
    }
  }).catch(() => {
  });
  fetch(`${basePath}/api/auth/me`, { credentials: "same-origin" }).then((response) => {
    if (response.ok) window.location.replace(basePath || "/");
  }).catch(() => {
  });
  let guideLang = localStorage.getItem("ajs-lang") || "en";
  function applyGuideLang(lang) {
    guideLang = lang === "id" ? "id" : "en";
    localStorage.setItem("ajs-lang", guideLang);
    document.querySelectorAll("#howToJoin [data-lang]").forEach((el2) => {
      el2.classList.toggle("hidden", el2.dataset.lang !== guideLang);
    });
    document.querySelectorAll("#langToggle [data-lang-btn]").forEach((el2) => {
      const active = el2.dataset.langBtn === guideLang;
      el2.classList.toggle("bg-card", active);
      el2.classList.toggle("text-foreground", active);
      el2.classList.toggle("shadow-sm", active);
      el2.classList.toggle("text-muted-foreground", !active);
    });
  }
  el("langToggle").innerHTML = `
  <span class="flex items-center gap-0.5 rounded-lg border bg-muted/50 p-0.5 text-xs font-medium">
    <button type="button" data-lang-btn="en" class="rounded-md px-2 py-1 transition">EN</button>
    <button type="button" data-lang-btn="id" class="rounded-md px-2 py-1 transition">ID</button>
  </span>`;
  el("langToggle").addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const button = event.target.closest(
      "[data-lang-btn]"
    );
    if (button) applyGuideLang(button.dataset.langBtn || "en");
  });
  applyGuideLang(guideLang);
})();
