const basePath = window.location.pathname.replace(/\/admin\/?$/, "");
App.setBasePath(basePath);

const { escapeHtml, label, formatDate, icon } = App;

const pageTitle = document.getElementById("pageTitle");
const statusMessage = document.getElementById("statusMessage");
const invitesList = document.getElementById("invitesList");
const membersList = document.getElementById("membersList");
const inviteForm = document.getElementById("inviteForm");

const NAV = [
  { id: "members", icon: "shield", label: "Members" },
  { id: "guide", icon: "note", label: "Guide" },
];
let currentSection = "members";

/* ---------- chrome ---------- */

function renderNav() {
  document.getElementById("sideNav").innerHTML = NAV.map((item) => `
    <button data-nav="${item.id}" class="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 transition ${
      item.id === currentSection
        ? "bg-accent font-medium text-accent-foreground"
        : "text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground"
    }">
      ${icon(item.icon, "w-4 h-4 shrink-0")}
      <span class="flex-1 text-left">${item.label}</span>
    </button>
  `).join("");

  document.getElementById("mobileNav").innerHTML = NAV.map((item) => `
    <button data-nav="${item.id}" class="flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 transition ${
      item.id === currentSection
        ? "border-primary/40 bg-primary/10 font-medium text-primary"
        : "text-muted-foreground"
    }">
      ${icon(item.icon, "w-3.5 h-3.5")}${item.label}
    </button>
  `).join("");

  const active = NAV.find((item) => item.id === currentSection);
  pageTitle.textContent = active ? active.label : "Admin";
}

function switchSection(section) {
  if (!NAV.some((item) => item.id === section)) section = "members";
  currentSection = section;
  NAV.forEach((item) => {
    document.getElementById(`section-${item.id}`)?.classList.toggle("hidden", item.id !== section);
  });
  renderNav();
  if (location.hash !== `#${section}`) history.replaceState(null, "", `#${section}`);
  if (section === "members") loadAdmin();
}

function showStatus(message, type) {
  if (!message) {
    statusMessage.classList.add("hidden");
    return;
  }
  const styles = {
    error: "border-destructive/40 bg-destructive/10 text-destructive",
    success: "border-success/40 bg-success/10 text-success",
    info: "border-border bg-card text-muted-foreground",
  };
  statusMessage.textContent = message;
  statusMessage.className = `mb-4 rounded-lg border px-3 py-2.5 text-sm ${styles[type] || styles.info}`;
}

document.getElementById("brandIcon").innerHTML = icon("sparkles", "w-[18px] h-[18px]");
document.getElementById("brandIconMobile").innerHTML = icon("sparkles", "w-[18px] h-[18px]");
document.getElementById("trackerLink").innerHTML = `${icon("kanban", "w-4 h-4")}Tracker`;
document.getElementById("trackerLink").href = `${basePath}/dashboard`;
document.getElementById("searchLink").innerHTML = `${icon("search", "w-4 h-4")}Back to search`;
document.getElementById("searchLink").href = `${basePath}/`;
document.getElementById("guideLink").innerHTML = `${icon("note", "w-4 h-4")}User guide`;
document.getElementById("guideLink").href = `${basePath}/user-guide`;
document.getElementById("refreshButton").innerHTML = `${icon("refresh", "w-3.5 h-3.5")}<span class="hidden sm:inline">Refresh</span>`;
document.getElementById("logoutButton").innerHTML = icon("logout", "w-4 h-4");

function paintThemeButton() {
  const dark = document.documentElement.classList.contains("dark");
  document.getElementById("themeToggle").innerHTML = icon(dark ? "sun" : "moon", "w-4 h-4");
}
paintThemeButton();
document.getElementById("themeToggle").addEventListener("click", () => {
  App.toggleTheme();
  paintThemeButton();
});
document.getElementById("logoutButton").addEventListener("click", () => App.logout());
document.getElementById("refreshButton").addEventListener("click", loadAdmin);

/* ---------- language toggle ---------- */

let currentLang = localStorage.getItem("ajs-lang") || "en";

function applyLanguage(lang) {
  currentLang = lang === "id" ? "id" : "en";
  localStorage.setItem("ajs-lang", currentLang);
  document.documentElement.lang = currentLang;
  document.querySelectorAll("[data-lang]").forEach((el) => {
    el.classList.toggle("hidden", el.dataset.lang !== currentLang);
  });
  document.querySelectorAll("[data-lang-btn]").forEach((el) => {
    const active = el.dataset.langBtn === currentLang;
    el.classList.toggle("bg-card", active);
    el.classList.toggle("text-foreground", active);
    el.classList.toggle("shadow-sm", active);
    el.classList.toggle("text-muted-foreground", !active);
  });
}

const langToggle = document.getElementById("langToggle");
langToggle.innerHTML = `
  <div class="flex items-center gap-0.5 rounded-lg border bg-muted/50 p-0.5 text-xs font-medium">
    <button type="button" data-lang-btn="en" class="rounded-md px-2 py-1 transition">EN</button>
    <button type="button" data-lang-btn="id" class="rounded-md px-2 py-1 transition">ID</button>
  </div>`;
langToggle.addEventListener("click", (event) => {
  const button = event.target.closest("[data-lang-btn]");
  if (button) applyLanguage(button.dataset.langBtn);
});
applyLanguage(currentLang);

// Inline [data-icon] placeholders inside the guide prose.
document.querySelectorAll("[data-icon]").forEach((el) => {
  el.innerHTML = icon(el.dataset.icon, el.dataset.iconClass || "w-4 h-4");
});

/* ---------- members & invites ---------- */

function memberStatusBadge(status) {
  const styles = {
    active: "border-success/40 text-success",
    suspended: "border-destructive/40 text-destructive",
  };
  return `<span class="badge ${styles[status] || ""}">${escapeHtml(label(status))}</span>`;
}

async function loadAdmin() {
  try {
    const [invitesResponse, membersResponse] = await Promise.all([
      App.api("/api/admin/invites"),
      App.api("/api/admin/members"),
    ]);
    renderInvites(invitesResponse.invites || []);
    renderMembers(membersResponse.members || []);
    showStatus("");
  } catch (error) {
    if (error.message !== "Login required") {
      showStatus("Unable to load admin data. Please sign in again.", "error");
    }
  }
}

function renderInvites(invites) {
  invitesList.innerHTML = invites.length ? `
    <table class="w-full min-w-[560px] text-sm">
      <thead><tr class="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
        <th class="pb-2 pr-4 font-medium">Code</th><th class="pb-2 pr-4 font-medium">Uses</th>
        <th class="pb-2 pr-4 font-medium">Expires</th><th class="pb-2 pr-4 font-medium">Note</th>
        <th class="pb-2 font-medium text-right"></th>
      </tr></thead>
      <tbody class="divide-y">
        ${invites.map((invite) => `
          <tr class="${invite.revoked_at ? "opacity-50" : ""}">
            <td class="py-2.5 pr-4 font-mono text-xs">${escapeHtml(invite.code)}</td>
            <td class="py-2.5 pr-4">${invite.used_count}/${invite.max_uses}</td>
            <td class="py-2.5 pr-4 text-muted-foreground">${invite.expires_at ? escapeHtml(formatDate(invite.expires_at)) : "—"}</td>
            <td class="py-2.5 pr-4 text-muted-foreground">${escapeHtml(invite.note || "")}</td>
            <td class="py-2.5 text-right">
              ${invite.revoked_at
                ? '<span class="text-xs text-muted-foreground">revoked</span>'
                : `<button class="btn-ghost btn-sm" data-invite-copy="${escapeHtml(invite.code)}">${icon("link", "w-3.5 h-3.5")}Copy</button>
                   <button class="btn-ghost btn-sm text-destructive" data-invite-revoke="${invite.id}">Revoke</button>`}
            </td>
          </tr>`).join("")}
      </tbody>
    </table>
  ` : '<p class="text-sm text-muted-foreground">No invite codes yet.</p>';
}

function renderMembers(members) {
  membersList.innerHTML = `
    <table class="w-full min-w-[560px] text-sm">
      <thead><tr class="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
        <th class="pb-2 pr-4 font-medium">Email</th><th class="pb-2 pr-4 font-medium">Name</th>
        <th class="pb-2 pr-4 font-medium">Role</th><th class="pb-2 pr-4 font-medium">Joined</th>
        <th class="pb-2 font-medium text-right">Membership</th>
      </tr></thead>
      <tbody class="divide-y">
        ${members.map((member) => `
          <tr>
            <td class="py-2.5 pr-4">${escapeHtml(member.email || "—")}</td>
            <td class="py-2.5 pr-4 text-muted-foreground">${escapeHtml(member.display_name || "")}</td>
            <td class="py-2.5 pr-4 text-muted-foreground">${escapeHtml(member.role)}</td>
            <td class="py-2.5 pr-4 text-muted-foreground whitespace-nowrap">${escapeHtml(formatDate(member.created_at) || "—")}</td>
            <td class="py-2.5 text-right">
              ${memberStatusBadge(member.membership_status || "active")}
              ${(member.membership_status || "active") !== "active"
                ? `<button class="btn-ghost btn-sm text-success" data-member-status="${member.id}:active">Activate</button>` : ""}
              ${(member.membership_status || "active") === "active" && member.role !== "admin"
                ? `<button class="btn-ghost btn-sm text-destructive" data-member-status="${member.id}:suspended">Suspend</button>` : ""}
            </td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

document.getElementById("createInviteButton").addEventListener("click", () => {
  inviteForm.classList.toggle("hidden");
  inviteForm.classList.toggle("flex");
});

inviteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = Object.fromEntries(new FormData(inviteForm).entries());
  try {
    await App.api("/api/admin/invites", {
      method: "POST",
      body: JSON.stringify({
        max_uses: parseInt(data.max_uses, 10) || 1,
        expires_in_days: data.expires_in_days ? parseInt(data.expires_in_days, 10) : null,
        note: data.note || "",
      }),
    });
    inviteForm.reset();
    inviteForm.classList.add("hidden");
    inviteForm.classList.remove("flex");
    App.toast("Invite code created", "success");
    await loadAdmin();
  } catch (error) {
    App.toast(error.message, "error");
  }
});

document.addEventListener("click", async (event) => {
  const nav = event.target.closest("[data-nav]");
  if (nav) {
    switchSection(nav.dataset.nav);
    return;
  }

  const copyButton = event.target.closest("[data-invite-copy]");
  if (copyButton) {
    try {
      await navigator.clipboard.writeText(copyButton.dataset.inviteCopy);
      App.toast("Invite code copied", "success");
    } catch {
      App.toast(`Code: ${copyButton.dataset.inviteCopy}`, "info");
    }
    return;
  }

  const revokeButton = event.target.closest("[data-invite-revoke]");
  if (revokeButton) {
    try {
      await App.api(`/api/admin/invites/${revokeButton.dataset.inviteRevoke}/revoke`, {
        method: "POST",
        body: "{}",
      });
      App.toast("Invite revoked", "success");
      await loadAdmin();
    } catch (error) {
      App.toast(error.message, "error");
    }
    return;
  }

  const memberButton = event.target.closest("[data-member-status]");
  if (memberButton) {
    const [memberId, status] = memberButton.dataset.memberStatus.split(":");
    try {
      await App.api(`/api/admin/members/${memberId}/status`, {
        method: "POST",
        body: JSON.stringify({ status }),
      });
      App.toast(`Member ${status === "active" ? "activated" : "suspended"}`, "success");
      await loadAdmin();
    } catch (error) {
      App.toast(error.message, "error");
    }
  }
});

window.addEventListener("hashchange", () => {
  switchSection(location.hash.replace("#", "") || "members");
});

/* ---------- boot ---------- */

async function init() {
  try {
    const me = await App.requireAuth();
    if (me.role !== "admin") {
      window.location.href = `${basePath}/dashboard`;
      return;
    }
    const identity = document.getElementById("userIdentity");
    identity.textContent = me.display_name || me.email || `User ${me.id}`;
    identity.title = me.email || "";
    switchSection(location.hash.replace("#", "") || "members");
  } catch {
    /* requireAuth redirects on 401 */
  }
}

init();
