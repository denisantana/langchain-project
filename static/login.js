const basePath = window.location.pathname.replace(/\/login\/?$/, "");
App.setBasePath(basePath);

const loginTab = document.getElementById("loginTab");
const registerTab = document.getElementById("registerTab");
const loginForm = document.getElementById("loginForm");
const registerForm = document.getElementById("registerForm");
const verifyForm = document.getElementById("verifyForm");
const verifyEmail = document.getElementById("verifyEmail");
const verifyEmailLabel = document.getElementById("verifyEmailLabel");
const errorMessage = document.getElementById("errorMessage");
const successMessage = document.getElementById("successMessage");
const googleSection = document.getElementById("googleSection");
const googleLogin = document.getElementById("googleLogin");

const oauthErrors = {
  access_denied: "This Google account is not allowed to access the application.",
  google_denied: "Google sign-in was cancelled or denied.",
  oauth_exchange: "Google sign-in could not be completed. Please try again.",
  oauth_invalid: "The sign-in request was invalid. Please try again.",
  oauth_state: "The sign-in session expired. Please try again.",
};

const features = [
  ["search", "AI-powered job search across LinkedIn, Jobstreet, Glints and more"],
  ["kanban", "Kanban pipeline from saved to offer — no more spreadsheets"],
  ["bell", "Follow-up reminders so no application goes silent"],
  ["send", "Telegram bot integration for search, saves and alerts"],
];

const brand = `<span class="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/15 text-primary">${App.icon("sparkles", "w-[18px] h-[18px]")}</span><span>Job <span class="text-muted-foreground font-normal">Hunt</span></span>`;
document.getElementById("brandMark").innerHTML = brand;
document.getElementById("brandMarkMobile").innerHTML = brand;
document.getElementById("featureList").innerHTML = features
  .map(
    ([icon, text]) =>
      `<li class="flex items-start gap-3"><span class="mt-0.5 text-primary">${App.icon(icon, "w-4 h-4")}</span>${text}</li>`
  )
  .join("");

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

function showVerification(result) {
  verifyEmail.value = result.email;
  verifyEmailLabel.textContent = result.email;
  loginForm.classList.add("hidden");
  registerForm.classList.add("hidden");
  verifyForm.classList.remove("hidden");
  const developmentCode = result.dev_verification_code
    ? ` Development code: ${result.dev_verification_code}`
    : "";
  showSuccess(`Verification code sent.${developmentCode}`);
}

loginTab.addEventListener("click", () => setMode("login"));
registerTab.addEventListener("click", () => setMode("register"));

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = loginForm.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(loginForm).entries());
    const result = await postAuth("/api/auth/login", data);
    window.location.href = result.redirect || basePath || "/";
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
});

registerForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = registerForm.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(registerForm).entries());
    showVerification(await postAuth("/api/auth/register", data));
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
});

verifyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = verifyForm.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const data = Object.fromEntries(new FormData(verifyForm).entries());
    const result = await postAuth("/api/auth/verify-email", data);
    window.location.href = result.redirect || basePath || "/";
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
});

document.getElementById("resendCode").addEventListener("click", async () => {
  try {
    const result = await postAuth("/api/auth/resend-verification", {
      email: verifyEmail.value,
    });
    showVerification(result);
  } catch (error) {
    showError(error.message);
  }
});

const oauthError = new URLSearchParams(window.location.search).get("error");
if (oauthError) {
  showError(oauthErrors[oauthError] || "Sign-in failed. Please try again.");
}

googleLogin.href = `${basePath}/api/auth/google`;
fetch(`${basePath}/api/auth/providers`, { credentials: "same-origin" })
  .then((response) => (response.ok ? response.json() : {}))
  .then((providers) => {
    googleSection.classList.toggle("hidden", !providers.google);
    const mode = providers.registration_mode;
    const registerHint = document.getElementById("registerHint");
    if (mode === "open") {
      registerHint.textContent =
        "Minimum 12 characters. Registration is open.";
    }
  })
  .catch(() => {});

fetch(`${basePath}/api/auth/me`, { credentials: "same-origin" })
  .then((response) => {
    if (response.ok) window.location.replace(basePath || "/");
  })
  .catch(() => {});

// EN/ID language toggle for the "How to join" block (shares ajs-lang with the guides)
let guideLang = localStorage.getItem("ajs-lang") || "en";

function applyGuideLang(lang) {
  guideLang = lang === "id" ? "id" : "en";
  localStorage.setItem("ajs-lang", guideLang);
  document.querySelectorAll("#howToJoin [data-lang]").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.lang !== guideLang);
  });
  document.querySelectorAll("#langToggle [data-lang-btn]").forEach((el) => {
    const active = el.dataset.langBtn === guideLang;
    el.classList.toggle("bg-card", active);
    el.classList.toggle("text-foreground", active);
    el.classList.toggle("shadow-sm", active);
    el.classList.toggle("text-muted-foreground", !active);
  });
}

document.getElementById("langToggle").innerHTML = `
  <span class="flex items-center gap-0.5 rounded-lg border bg-muted/50 p-0.5 text-xs font-medium">
    <button type="button" data-lang-btn="en" class="rounded-md px-2 py-1 transition">EN</button>
    <button type="button" data-lang-btn="id" class="rounded-md px-2 py-1 transition">ID</button>
  </span>`;
document.getElementById("langToggle").addEventListener("click", (event) => {
  event.preventDefault();
  event.stopPropagation();
  const button = event.target.closest("[data-lang-btn]");
  if (button) applyGuideLang(button.dataset.langBtn);
});
applyGuideLang(guideLang);
