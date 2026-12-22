(() => {
  const basePath = window.location.pathname.replace(/\/admin\/?$/, "");
  App.setBasePath(basePath);

  const { escapeHtml, label, formatDate, icon, t } = App;

  const el = (id: string) => document.getElementById(id) as HTMLElement;
  App.initLangToggle(el("langToggle"));

  const errorText = (error: unknown) =>
    error instanceof Error ? error.message : String(error);

  interface Invite {
    id: number;
    code: string;
    used_count: number;
    max_uses: number;
    expires_at?: string | null;
    note?: string;
    revoked_at?: string | null;
  }

  interface Member {
    id: number;
    email?: string;
    display_name?: string;
    role: string;
    created_at?: string;
    membership_status?: string;
  }

  const pageTitle = el("pageTitle");
  const statusMessage = el("statusMessage");
  const invitesList = el("invitesList");
  const membersList = el("membersList");
  const inviteForm = document.getElementById("inviteForm") as HTMLFormElement;

  const NAV = [
    { id: "members", icon: "shield", key: "a.members" },
    { id: "guide", icon: "note", key: "a.guide" },
  ];
  let currentSection = "members";

  /* ---------- chrome ---------- */

  function renderNav() {
    el("sideNav").innerHTML = NAV.map((item) => `
    <button data-nav="${item.id}" class="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 transition ${
      item.id === currentSection
        ? "bg-accent font-medium text-accent-foreground"
        : "text-muted-foreground hover:bg-accent/60 hover:text-accent-foreground"
    }">
      ${icon(item.icon, "w-4 h-4 shrink-0")}
      <span class="flex-1 text-left">${t(item.key)}</span>
    </button>
  `).join("");

    el("mobileNav").innerHTML = NAV.map((item) => `
    <button data-nav="${item.id}" class="flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 transition ${
      item.id === currentSection
        ? "border-primary/40 bg-primary/10 font-medium text-primary"
        : "text-muted-foreground"
    }">
      ${icon(item.icon, "w-3.5 h-3.5")}${t(item.key)}
    </button>
  `).join("");

    const active = NAV.find((item) => item.id === currentSection);
    pageTitle.textContent = active ? t(active.key) : "Admin";
  }

  function switchSection(section: string) {
    if (!NAV.some((item) => item.id === section)) section = "members";
    currentSection = section;
    NAV.forEach((item) => {
      document
        .getElementById(`section-${item.id}`)
        ?.classList.toggle("hidden", item.id !== section);
    });
    renderNav();
    if (location.hash !== `#${section}`)
      history.replaceState(null, "", `#${section}`);
    if (section === "members") loadAdmin();
  }

  type StatusType = "error" | "success" | "info";

  function showStatus(message: string, type?: StatusType) {
    if (!message) {
      statusMessage.classList.add("hidden");
      return;
    }
    const styles: Record<StatusType, string> = {
      error: "border-destructive/40 bg-destructive/10 text-destructive",
      success: "border-success/40 bg-success/10 text-success",
      info: "border-border bg-card text-muted-foreground",
    };
    statusMessage.textContent = message;
    statusMessage.className = `mb-4 rounded-lg border px-3 py-2.5 text-sm ${styles[type || "info"]}`;
  }

  el("brandIcon").innerHTML = icon("sparkles", "w-[18px] h-[18px]");
  el("brandIconMobile").innerHTML = icon("sparkles", "w-[18px] h-[18px]");
  (el("trackerLink") as HTMLAnchorElement).href = `${basePath}/dashboard`;
  (el("searchLink") as HTMLAnchorElement).href = `${basePath}/`;
  (el("guideLink") as HTMLAnchorElement).href = `${basePath}/user-guide`;
  el("logoutButton").innerHTML = icon("logout", "w-4 h-4");

  function renderChrome() {
    el("trackerLink").innerHTML = `${icon("kanban", "w-4 h-4")}${t("nav.tracker")}`;
    el("searchLink").innerHTML = `${icon("search", "w-4 h-4")}${t("nav.backToSearch")}`;
    el("guideLink").innerHTML = `${icon("note", "w-4 h-4")}${t("nav.userGuide")}`;
    el("refreshButton").innerHTML = `${icon("refresh", "w-3.5 h-3.5")}<span class="hidden sm:inline">${t("common.refresh")}</span>`;
  }
  renderChrome();

  function paintThemeButton() {
    const dark = document.documentElement.classList.contains("dark");
    el("themeToggle").innerHTML = icon(dark ? "sun" : "moon", "w-4 h-4");
  }
  paintThemeButton();
  el("themeToggle").addEventListener("click", () => {
    App.toggleTheme();
    paintThemeButton();
  });
  el("logoutButton").addEventListener("click", () => App.logout());
  el("refreshButton").addEventListener("click", loadAdmin);

  // Inline [data-icon] placeholders inside the guide prose.
  document.querySelectorAll<HTMLElement>("[data-icon]").forEach((el) => {
    el.innerHTML = icon(el.dataset.icon || "", el.dataset.iconClass || "w-4 h-4");
  });

  /* ---------- members & invites ---------- */

  function memberStatusBadge(status: string) {
    const styles: Record<string, string> = {
      active: "border-success/40 text-success",
      suspended: "border-destructive/40 text-destructive",
    };
    return `<span class="badge ${styles[status] || ""}">${escapeHtml(label(status))}</span>`;
  }

  let lastInvites: Invite[] = [];
  let lastMembers: Member[] = [];

  async function loadAdmin() {
    try {
      const [invitesResponse, membersResponse] = await Promise.all([
        App.api("/api/admin/invites"),
        App.api("/api/admin/members"),
      ]);
      lastInvites = invitesResponse.invites || [];
      lastMembers = membersResponse.members || [];
      renderInvites(lastInvites);
      renderMembers(lastMembers);
      showStatus("");
    } catch (error) {
      if (errorText(error) !== "Login required") {
        showStatus(t("a.err.load"), "error");
      }
    }
  }

  function renderInvites(invites: Invite[]) {
    invitesList.innerHTML = invites.length ? `
    <table class="w-full min-w-[560px] text-sm">
      <thead><tr class="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
        <th class="pb-2 pr-4 font-medium">${t("a.th.code")}</th><th class="pb-2 pr-4 font-medium">${t("a.th.uses")}</th>
        <th class="pb-2 pr-4 font-medium">${t("a.th.expires")}</th><th class="pb-2 pr-4 font-medium">${t("a.th.note")}</th>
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
                ? `<span class="text-xs text-muted-foreground">${t("a.revoked")}</span>`
                : `<button class="btn-ghost btn-sm" data-invite-copy="${escapeHtml(invite.code)}">${icon("link", "w-3.5 h-3.5")}${t("a.copy")}</button>
                   <button class="btn-ghost btn-sm text-destructive" data-invite-revoke="${invite.id}">${t("a.revoke")}</button>`}
            </td>
          </tr>`).join("")}
      </tbody>
    </table>
  ` : `<p class="text-sm text-muted-foreground">${t("a.noInvites")}</p>`;
  }

  function renderMembers(members: Member[]) {
    membersList.innerHTML = `
    <table class="w-full min-w-[560px] text-sm">
      <thead><tr class="border-b text-left text-xs uppercase tracking-wide text-muted-foreground">
        <th class="pb-2 pr-4 font-medium">Email</th><th class="pb-2 pr-4 font-medium">${t("a.th.name")}</th>
        <th class="pb-2 pr-4 font-medium">${t("a.th.role")}</th><th class="pb-2 pr-4 font-medium">${t("a.th.joined")}</th>
        <th class="pb-2 font-medium text-right">${t("a.th.membership")}</th>
      </tr></thead>
      <tbody class="divide-y">
        ${members.map((member) => `
          <tr>
            <td class="py-2.5 pr-4">${escapeHtml(member.email || "—")}</td>
            <td class="py-2.5 pr-4 text-muted-foreground">${escapeHtml(member.display_name || "")}</td>
            <td class="py-2.5 pr-4 text-muted-foreground">${escapeHtml(label(member.role))}</td>
            <td class="py-2.5 pr-4 text-muted-foreground whitespace-nowrap">${escapeHtml(formatDate(member.created_at) || "—")}</td>
            <td class="py-2.5 text-right">
              ${memberStatusBadge(member.membership_status || "active")}
              ${(member.membership_status || "active") !== "active"
                ? `<button class="btn-ghost btn-sm text-success" data-member-status="${member.id}:active">${t("a.activate")}</button>` : ""}
              ${(member.membership_status || "active") === "active" && member.role !== "admin"
                ? `<button class="btn-ghost btn-sm text-destructive" data-member-status="${member.id}:suspended">${t("a.suspend")}</button>` : ""}
            </td>
          </tr>`).join("")}
      </tbody>
    </table>`;
  }

  el("createInviteButton").addEventListener("click", () => {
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
          max_uses: parseInt(String(data.max_uses), 10) || 1,
          expires_in_days: data.expires_in_days
            ? parseInt(String(data.expires_in_days), 10)
            : null,
          note: data.note || "",
        }),
      });
      inviteForm.reset();
      inviteForm.classList.add("hidden");
      inviteForm.classList.remove("flex");
      App.toast(t("a.inviteCreated"), "success");
      await loadAdmin();
    } catch (error) {
      App.toast(errorText(error), "error");
    }
  });

  document.addEventListener("click", async (event) => {
    const target = event.target as HTMLElement;

    const nav = target.closest<HTMLElement>("[data-nav]");
    if (nav) {
      switchSection(nav.dataset.nav || "members");
      return;
    }

    const copyButton = target.closest<HTMLElement>("[data-invite-copy]");
    if (copyButton) {
      try {
        await navigator.clipboard.writeText(
          copyButton.dataset.inviteCopy || ""
        );
        App.toast(t("a.inviteCopied"), "success");
      } catch {
        App.toast(
          t("a.codeIs").replace("{c}", copyButton.dataset.inviteCopy || ""),
          "info"
        );
      }
      return;
    }

    const revokeButton = target.closest<HTMLElement>("[data-invite-revoke]");
    if (revokeButton) {
      try {
        await App.api(
          `/api/admin/invites/${revokeButton.dataset.inviteRevoke}/revoke`,
          {
            method: "POST",
            body: "{}",
          }
        );
        App.toast(t("a.inviteRevoked"), "success");
        await loadAdmin();
      } catch (error) {
        App.toast(errorText(error), "error");
      }
      return;
    }

    const memberButton = target.closest<HTMLElement>("[data-member-status]");
    if (memberButton) {
      const [memberId, status] = (
        memberButton.dataset.memberStatus || ""
      ).split(":");
      try {
        await App.api(`/api/admin/members/${memberId}/status`, {
          method: "POST",
          body: JSON.stringify({ status }),
        });
        App.toast(
          t(status === "active" ? "a.memberActivated" : "a.memberSuspended"),
          "success"
        );
        await loadAdmin();
      } catch (error) {
        App.toast(errorText(error), "error");
      }
    }
  });

  window.addEventListener("hashchange", () => {
    switchSection(location.hash.replace("#", "") || "members");
  });

  App.onLangChange(() => {
    renderChrome();
    renderNav();
    renderInvites(lastInvites);
    renderMembers(lastMembers);
  });

  /* ---------- boot ---------- */

  async function init() {
    try {
      const me = await App.requireAuth();
      if (me.role !== "admin") {
        window.location.href = `${basePath}/dashboard`;
        return;
      }
      const identity = el("userIdentity");
      identity.textContent =
        me.display_name || me.email || t("a.user").replace("{n}", String(me.id));
      identity.title = me.email || "";
      switchSection(location.hash.replace("#", "") || "members");
    } catch {
      /* requireAuth redirects on 401 */
    }
  }

  init();
})();
