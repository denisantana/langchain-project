(() => {
  const basePath = window.location.pathname.replace(/\/login\/?$/, "");
  App.setBasePath(basePath);

  const el = (id: string) => document.getElementById(id) as HTMLElement;
  const field = (id: string) =>
    document.getElementById(id) as HTMLInputElement;
  const form = (id: string) =>
    document.getElementById(id) as HTMLFormElement;

  const loginTab = el("loginTab");
  const registerTab = el("registerTab");
  const loginForm = form("loginForm");
  const registerForm = form("registerForm");
  const verifyForm = form("verifyForm");
  const verifyEmail = field("verifyEmail");
  const verifyEmailLabel = el("verifyEmailLabel");
  const errorMessage = el("errorMessage");
  const successMessage = el("successMessage");

  const { t } = App;
  App.initLangToggle(el("langToggle"));

  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  document.querySelectorAll<HTMLElement>("[data-toggle-password]").forEach(
    (button) => {
      button.innerHTML = App.icon("eye", "w-4 h-4");
      button.addEventListener("click", () => {
        const input = field(button.dataset.togglePassword || "");
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        button.innerHTML = App.icon(show ? "eye-off" : "eye", "w-4 h-4");
        button.setAttribute(
          "aria-label",
          show ? t("l.hidePassword") : t("l.showPassword")
        );
      });
    }
  );

  const features: [string, string][] = [
    ["search", "l.feat1"],
    ["kanban", "l.feat2"],
    ["bell", "l.feat3"],
    ["send", "l.feat4"],
  ];

  const brand = `<span class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">${App.icon("sparkles", "w-[18px] h-[18px]")}</span><span>Job <span class="text-muted-foreground font-normal">Hunt</span></span>`;
  el("brandMark").innerHTML = brand;
  el("brandMarkMobile").innerHTML = brand;

  function renderFeatures() {
    el("featureList").innerHTML = features
      .map(
        ([icon, key]) =>
          `<li class="flex items-start gap-3"><span class="mt-0.5 text-primary">${App.icon(icon, "w-4 h-4")}</span>${t(key)}</li>`
      )
      .join("");
  }
  renderFeatures();
  App.onLangChange(() => {
    document.title = t("l.docTitle");
    renderFeatures();
  });
  document.title = t("l.docTitle");

  function showError(message: string) {
    successMessage.classList.add("hidden");
    errorMessage.textContent = message;
    errorMessage.classList.remove("hidden");
  }

  function showSuccess(message: string) {
    errorMessage.classList.add("hidden");
    successMessage.textContent = message;
    successMessage.classList.remove("hidden");
  }

  function setMode(mode: string) {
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

  async function postAuth(
    path: string,
    payload: Record<string, unknown>
  ) {
    const response = await fetch(`${basePath}${path}`, {
      method: "POST",
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        "X-Requested-With": "fetch",
      },
      body: JSON.stringify(payload),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body.detail || `Request failed with ${response.status}`);
    }
    return body;
  }

  function showVerification(result: { email: string; dev_verification_code?: string }) {
    verifyEmail.value = result.email;
    verifyEmailLabel.textContent = result.email;
    loginForm.classList.add("hidden");
    registerForm.classList.add("hidden");
    verifyForm.classList.remove("hidden");
    const developmentCode = result.dev_verification_code
      ? t("l.devCode").replace("{c}", result.dev_verification_code)
      : "";
    showSuccess(`${t("l.sentOk")}${developmentCode}`);
  }

  loginTab.addEventListener("click", () => setMode("login"));
  registerTab.addEventListener("click", () => setMode("register"));

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = loginForm.querySelector(
      "button[type=submit]"
    ) as HTMLButtonElement;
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
      showError(t("l.mismatch"));
      return;
    }
    const button = registerForm.querySelector(
      "button[type=submit]"
    ) as HTMLButtonElement;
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
    ) as HTMLButtonElement;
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
        email: verifyEmail.value,
      });
      showVerification(result);
    } catch (error) {
      showError(errorText(error));
    }
  });

  fetch(`${basePath}/api/auth/providers`, { credentials: "same-origin" })
    .then((response) => (response.ok ? response.json() : {}))
    .then((providers: { registration_mode?: string }) => {
      const mode = providers.registration_mode;
      const registerHint = el("registerHint");
      if (mode === "open") {
        registerHint.textContent = t("l.hintOpen");
      }
    })
    .catch(() => {});

  fetch(`${basePath}/api/auth/me`, { credentials: "same-origin" })
    .then((response) => {
      if (response.ok) window.location.replace(basePath || "/");
    })
    .catch(() => {});
})();
