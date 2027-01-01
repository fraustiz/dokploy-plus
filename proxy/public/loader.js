// dokploy-ext loader : ajoute les modules au menu de Dokploy et affiche leur panneau.
// Si l'interface de Dokploy change et que le menu est introuvable, un bouton flottant
// prend le relais. En cas d'erreur, Dokploy continue de fonctionner normalement.
(() => {
  if (window.__dokployExt) return;
  window.__dokployExt = true;

  const tr = (_fr, en) => en;
  // Version of this loader (?v= on its script tag), used to key module URLs and spot updates.
  const LOADED = document.currentScript ? new URL(document.currentScript.src).searchParams.get("v") : null;
  const ALL_MODULES = [
    {
      id: "storage",
      title: tr("Stockage", "Storage"),
      src: "/_ext/static/modules/storage.js",
      requires: "storage",
      icon: '<path d="M22 12H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/><line x1="6" x2="6.01" y1="16" y2="16"/><line x1="10" x2="10.01" y1="16" y2="16"/>',
    },
    {
      id: "cloudflare",
      title: "Cloudflare",
      src: "/_ext/static/modules/cloudflare.js",
      icon: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
      requires: "cloudflare",
    },
  ];
  ALL_MODULES.push({ id: "pihole", title: "Pi-hole", src: "/_ext/static/modules/pihole.js", requires: "pihole", icon: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>' });
  ALL_MODULES.push({ id: "settings", title: "Settings", src: "/_ext/static/modules/settings.js", requires: "settings", icon: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>' });
  ALL_MODULES.unshift({ id: "dashboard", title: "Dashboard", src: "/_ext/static/modules/dashboard.js", icon: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>' });
  ALL_MODULES.push({id:"operations", title:"Operations", src:"/_ext/static/modules/operations.js", icon:'<path d="M3 12h4l3-8 4 16 3-8h4"/>'});
  let MODULES = [];
  const HASH = (id) => `#ext-${id}`;
  const svg = (inner, cls = "") =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${cls}">${inner}</svg>`;

  let current = null; // { id, host, unmount, ro }
  let menuSeen = false;

  // ---------------------------------------------------------------- Dokploy v0.32+ shell
  // Since v0.32 the page is [data-app-shell] > nav[aria-label="Primary"] + main. The desktop sidebar
  // and the phone drawer each have their own nav. React owns these nodes: we only add one group of
  // ours to each nav and hide the rest with CSS, never editing or removing Dokploy's own elements.
  const isV2 = () => !!document.querySelector("[data-app-shell]");
  const V2_ITEM = "flex flex-none items-center rounded-lg font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset h-9 gap-2 px-2 text-sm";
  const V2_ON = "bg-sidebar-accent text-sidebar-accent-foreground";
  const V2_OFF = "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
  const V2_CSS = `
html[data-ext-open] [data-app-shell] main > :not(#dokploy-ext-page), html[data-ext-open] #header-slot { display:none !important; }
html[data-ext-open] nav[aria-label="Primary"] a[aria-current="page"]:not([data-ext-item]) { background:transparent; color:var(--muted-foreground); }
html[data-ext-open] nav[aria-label="Primary"] a[aria-current="page"]:not([data-ext-item]):hover { background:var(--sidebar-accent); color:var(--sidebar-accent-foreground); }
[data-ext-nav] { display:flex; flex:none; flex-direction:column; gap:4px; }
[data-ext-nav] svg { width:16px; height:16px; flex:none; color:var(--sidebar-foreground); }
[data-ext-nav] [data-ext-item] { position:relative; }
[data-ext-nav] [data-ext-badge] { width:8px; height:8px; flex:none; margin-left:auto; border-radius:50%; background:var(--primary); }
[data-ext-nav="collapsed"] [data-ext-badge] { position:absolute; top:4px; right:4px; }
`;
  function ensureMenuV2() {
    ensureDnsLink();
    const navs = [...document.querySelectorAll('nav[aria-label="Primary"]')];
    if (!navs.length) return;
    menuSeen = true;
    document.getElementById("dokploy-ext-fab")?.remove();
    if (!document.getElementById("dokploy-ext-css")) {
      const style = document.createElement("style");
      style.id = "dokploy-ext-css";
      style.textContent = V2_CSS;
      document.head.appendChild(style);
    }
    for (const nav of navs) {
      const native = [...nav.children].filter((e) => e.tagName === "A");
      const last = native[native.length - 1];
      if (!last) continue; // permissions not loaded yet
      const collapsed = !last.querySelector("span");
      let group = nav.querySelector("[data-ext-nav]");
      if (!group) { group = document.createElement("div"); group.setAttribute("role", "group"); group.setAttribute("aria-label", "Dokploy Plus"); }
      if (last.nextElementSibling !== group) last.after(group);
      const key = [collapsed, current?.id, updateAvailable, MODULES.length].join("|");
      if (group.dataset.key === key) continue;
      group.dataset.key = key;
      group.dataset.extNav = collapsed ? "collapsed" : "full";
      group.innerHTML = (collapsed
        ? '<div aria-hidden="true" class="my-2 h-px flex-none bg-sidebar-border"></div>'
        : '<span class="flex-none px-2 pt-4 pb-1 text-xs text-muted-foreground/70">Dokploy Plus</span>')
        + MODULES.map((m) => {
          const on = current?.id === m.id;
          const dot = m.id === "settings" && updateAvailable ? '<span data-ext-badge role="img" title="Update available" aria-label="Update available"></span>' : "";
          return `<a href="${HASH(m.id)}" data-ext-item="${m.id}" aria-label="${m.title}"${collapsed ? ` title="${m.title}"` : ""}${on ? ' aria-current="page"' : ""} class="${V2_ITEM} ${on ? V2_ON : V2_OFF}${collapsed ? " justify-center px-0!" : ""}">${svg(m.icon)}${collapsed ? "" : `<span class="truncate">${m.title}</span>`}${dot}</a>`;
        }).join("");
    }
  }
  // On Dokploy's own DNS page of a Cloudflare zone: a link to that zone's traffic statistics.
  const dnsZone = () => location.pathname.match(/^\/settings\/dns\/[^/]+\/([0-9a-f]{32})\/?$/)?.[1];
  function ensureDnsLink() {
    const old = document.getElementById("dokploy-ext-dns-link");
    if (!dnsZone() || !MODULES.some((m) => m.id === "cloudflare")) return old?.remove();
    if (old) return;
    const heading = document.querySelector("[data-app-shell] main h1")?.parentElement;
    if (!heading || heading.closest("#dokploy-ext-page")) return;
    const link = document.createElement("a");
    link.id = "dokploy-ext-dns-link";
    link.href = HASH("cloudflare");
    link.className = "text-sm text-foreground underline";
    link.style.marginTop = "4px";
    link.textContent = "See traffic statistics for this domain";
    link.onclick = (e) => {
      e.preventDefault();
      try { localStorage.setItem("dokploy-ext:cf-zone", dnsZone()); } catch {}
      open("cloudflare");
    };
    heading.appendChild(link);
  }
  document.addEventListener("click", (e) => {
    const item = e.target.closest?.("[data-ext-nav] [data-ext-item]");
    if (!item || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    const drawer = item.closest('[role="dialog"]'); // phone; read before open() redraws the group
    open(item.dataset.extItem);
    drawer?.querySelector('button[aria-label="Close menu"]')?.click();
  });

  // ---------------------------------------------------------------- menu
  function findMenu() {
    const groups = [...document.querySelectorAll('[data-sidebar="group"]')];
    const home =
      groups.find((g) => g.querySelector('[data-sidebar="group-label"]')?.textContent.trim() === "Home") || groups[0];
    return home?.querySelector('[data-sidebar="menu"]') || null;
  }

  function ensureMenu() {
    if (isV2()) return ensureMenuV2();
    const menu = findMenu();
    if (!menu) return;
    menuSeen = true;
    document.getElementById("dokploy-ext-fab")?.remove();
    for (const m of MODULES) {
      let item = menu.querySelector(`[data-ext-item="${m.id}"]`);
      if (!item) {
        const tpl = menu.querySelector('[data-sidebar="menu-item"]');
        if (!tpl) return;
        item = tpl.cloneNode(true);
        item.dataset.extItem = m.id;
        const link = item.querySelector('[data-sidebar="menu-button"]') || item.querySelector("a");
        if (!link) return;
        // garde les classes de Dokploy, remplace le contenu
        const iconCls = (link.querySelector("svg")?.getAttribute("class") || "").replace(/\btext-primary\b/g, "");
        link.classList.remove("bg-border");
        link.removeAttribute("data-active");
        if (link.tagName === "A") link.setAttribute("href", HASH(m.id));
        link.innerHTML = `${svg(m.icon, iconCls)}<span>${m.title}</span>`;
        link.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          open(m.id);
        });
        menu.appendChild(item);
      }
      let n = item.nextElementSibling;
      while (n && (n.dataset.extItem || n.dataset.extLanguage)) n = n.nextElementSibling;
      if (n) menu.appendChild(item); // une entrée Dokploy est passée après : on redescend
      const link = item.querySelector('[data-sidebar="menu-button"]') || item.querySelector("a");
      if (m.id === "settings" && link && updateAvailable && !link.querySelector("[data-ext-badge]")) {
        const dot = document.createElement("span");
        dot.dataset.extBadge = "1";
        dot.title = "Update available";
        dot.setAttribute("aria-label", "Update available");
        dot.style.cssText = "margin-left:auto;width:8px;height:8px;border-radius:9999px;background:var(--primary);flex:none";
        link.appendChild(dot);
      }
      const on = current?.id === m.id;
      link?.classList.toggle("bg-border", on);
      link?.querySelector("svg")?.classList.toggle("text-primary", on);
    }
    // Entrée active de Dokploy : éteinte tant qu'un module est ouvert, rallumée ensuite.
    const sidebar = menu.closest('[data-sidebar="sidebar"]') || document;
    if (current) {
      sidebar.querySelectorAll('[data-sidebar="menu-button"].bg-border').forEach((b) => {
        if (b.closest("[data-ext-item]")) return;
        b.classList.remove("bg-border");
        b.dataset.extWasActive = "1";
        const svg = b.querySelector("svg.text-primary");
        if (svg) { svg.classList.remove("text-primary"); svg.dataset.extWasPrimary = "1"; }
      });
    } else {
      sidebar.querySelectorAll('[data-ext-was-active]').forEach((b) => { b.classList.add("bg-border"); delete b.dataset.extWasActive; });
      sidebar.querySelectorAll('[data-ext-was-primary]').forEach((v) => { v.classList.add("text-primary"); delete v.dataset.extWasPrimary; });
    }
  }

  function ensureFab() {
    if (menuSeen || document.getElementById("dokploy-ext-fab")) return;
    const b = document.createElement("button");
    b.id = "dokploy-ext-fab";
    b.title = tr("Modules Dokploy Plus", "Dokploy Plus modules");
    b.innerHTML = svg(MODULES[0].icon);
    Object.assign(b.style, {
      position: "fixed", right: "16px", bottom: "16px", zIndex: 60, width: "44px", height: "44px",
      borderRadius: "999px", border: "1px solid var(--x-border)", background: "var(--x-card)",
      color: "var(--x-fg)", display: "grid", placeItems: "center", cursor: "pointer",
    });
    b.querySelector("svg").style.width = "20px";
    applyPalette(b);
    b.setAttribute("aria-label", b.title);
    b.setAttribute("aria-haspopup", "true");
    b.onclick = () => {
      if (current) return close();
      const shown = document.getElementById("dokploy-ext-fab-menu");
      if (shown) return shown.remove();
      const list = document.createElement("div");
      list.id = "dokploy-ext-fab-menu";
      Object.assign(list.style, {
        position: "fixed", right: "16px", bottom: "68px", zIndex: 60, display: "flex", flexDirection: "column", padding: "6px",
        borderRadius: "10px", border: "1px solid var(--x-border)", background: "var(--x-card)", color: "var(--x-fg)",
      });
      applyPalette(list);
      for (const m of MODULES) {
        const item = document.createElement("button");
        item.type = "button";
        item.textContent = m.title;
        Object.assign(item.style, { padding: "8px 12px", textAlign: "left", fontSize: "14px", cursor: "pointer" });
        item.onclick = () => { list.remove(); open(m.id); };
        list.appendChild(item);
      }
      document.body.appendChild(list);
      list.firstElementChild?.focus();
    };
    document.body.appendChild(b);
  }

  // ---------------------------------------------------------------- couleurs
  // On lit les couleurs calculées des classes Tailwind de Dokploy (quel que soit leur format :
  // hsl, oklch…) et on les passe aux modules en variables --x-*.
  const PROBES = {
    bg: ["bg-background", "backgroundColor"], fg: ["text-foreground", "color"],
    card: ["bg-card", "backgroundColor"], "card-fg": ["text-card-foreground", "color"],
    muted: ["bg-muted", "backgroundColor"], "muted-fg": ["text-muted-foreground", "color"],
    border: ["border border-border", "borderTopColor"], primary: ["bg-primary", "backgroundColor"],
    destructive: ["bg-destructive", "backgroundColor"],
  };
  const transparent = (c) => !c || c === "transparent" || /^rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);
  function palette() {
    const probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;pointer-events:none;left:-9999px";
    document.body.appendChild(probe);
    const p = {};
    for (const [k, [cls, prop]] of Object.entries(PROBES)) {
      probe.className = cls;
      const c = getComputedStyle(probe)[prop];
      if (!transparent(c)) p[k] = c;
    }
    probe.remove();
    const dark = document.documentElement.classList.contains("dark");
    p.bg ??= getComputedStyle(document.body).backgroundColor || (dark ? "#000" : "#fff");
    p.fg ??= getComputedStyle(document.body).color || (dark ? "#fafafa" : "#0a0a0a");
    p.card ??= p.bg; p["card-fg"] ??= p.fg; p.muted ??= p.card;
    p["muted-fg"] ??= dark ? "#a1a1aa" : "#71717a"; p.border ??= dark ? "#27272a" : "#e4e4e7";
    p.primary ??= p.fg; p.destructive ??= "#dc2626";
    return p;
  }
  function applyPalette(el) {
    if (!el) return;
    for (const [k, v] of Object.entries(palette())) el.style.setProperty(`--x-${k}`, v);
  }
  // changement de thème clair / sombre
  new MutationObserver(() => {
    applyPalette(document.getElementById("dokploy-ext-fab"));
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });

  // ---------------------------------------------------------------- page du module
  // Le module s'affiche à la place du contenu de la page Dokploy (même conteneur, même
  // en-tête et même défilement) et utilise directement les classes shadcn/Tailwind de Dokploy.
  // Repli : panneau superposé si la structure de la page n'est pas reconnue.
  function mainArea() {
    return document.querySelector('main[data-slot="sidebar-inset"]') || document.querySelector("main");
  }
  function contentArea(main) {
    if (!main || isV2()) return null;
    const kids = [...main.children].filter((e) => e.tagName === "DIV" && e.id !== "dokploy-ext-page");
    return kids.reverse().find((e) => e.classList.contains("flex-col") && e.classList.contains("w-full")) || null;
  }
  function breadcrumb(main) {
    const links = main?.querySelectorAll('header [data-slot="breadcrumb-link"], header nav[aria-label="breadcrumb"] a');
    return links?.length ? links[links.length - 1] : null;
  }

  async function open(id) {
    const m = MODULES.find((x) => x.id === id);
    if (!m) return;
    if (current?.id === id) return;
    close();
    const main = mainArea();
    const content = contentArea(main);
    const host = document.createElement("div");
    host.id = "dokploy-ext-page";
    host.dataset.extModule = id;
    current = { id, host, unmount: null, content, crumb: null, crumbText: null, path: location.pathname };
    if (main && isV2()) {
      // Same page frame as Dokploy's own pages; its content is hidden by CSS (V2_CSS).
      host.className = "mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-4 pt-6 pb-20 sm:px-6";
      document.documentElement.dataset.extOpen = id;
      main.appendChild(host);
      main.scrollTop = 0;
    } else if (content) {
      host.className = content.className; // même marges que le conteneur de Dokploy
      content.style.display = "none";
      content.after(host);
      if (main) main.scrollTop = 0;
      const crumb = breadcrumb(main);
      if (crumb) {
        const textNode = [...crumb.childNodes].reverse().find((n) => n.nodeType === 3 && n.textContent.trim());
        if (textNode) { current.crumb = textNode; current.crumbText = textNode.textContent; textNode.textContent = m.title; }
      }
    } else {
      host.className = "bg-background text-foreground p-4";
      Object.assign(host.style, { position: "fixed", inset: "0", zIndex: 40, overflow: "auto" });
      document.body.appendChild(host);
    }
    history.replaceState(history.state, "", location.pathname + location.search + HASH(id));
    ensureMenu();
    try {
      const mod = await import(`${m.src}?v=${encodeURIComponent(LOADED || Date.now())}`);
      if (current?.host !== host) return;
      current.unmount = mod.mount(host, { api: (p, options = {}) => fetch(`/_ext/api${p}`, { ...options, credentials: "same-origin" }) });
    } catch (e) {
      // A tab opened before an update still runs the previous loader: its modules may be gone.
      let live = null;
      try { live = (await (await fetch("/_ext/health", { cache: "no-store" })).json()).version; } catch {}
      if (current?.host !== host) return;
      if (live && LOADED && live !== LOADED) {
        host.textContent = `Dokploy Plus was updated to ${live}. Reload the page to continue. `;
        const reload = document.createElement("button");
        reload.type = "button";
        reload.textContent = "Reload";
        reload.className = "underline font-medium";
        reload.onclick = () => location.reload();
        host.appendChild(reload);
      } else host.textContent = `${tr("Module indisponible", "Module unavailable")} (${m.title}): ${String(e.message || e)}`;
    }
  }

  function close() {
    if (!current) return;
    const c = current;
    current = null;
    try { c.unmount?.(); } catch {}
    c.host.remove();
    delete document.documentElement.dataset.extOpen;
    if (c.content) c.content.style.display = "";
    if (c.crumb && c.crumb.isConnected && c.crumb.textContent !== c.crumbText) c.crumb.textContent = c.crumbText;
    if (location.hash.startsWith("#ext-")) history.replaceState(history.state, "", location.pathname + location.search);
    ensureMenu();
  }

  // Changement de page dans Dokploy -> on ferme le panneau.
  for (const fn of ["pushState", "replaceState"]) {
    const orig = history[fn];
    history[fn] = function (state, title, url) {
      const before = location.pathname;
      const r = orig.apply(this, arguments);
      if (location.pathname !== before) {
        if (current) close();
        if (!started) start(); // ex. : connexion faite sans recharger la page
      }
      return r;
    };
  }
  window.addEventListener("popstate", () => current && !location.hash.startsWith("#ext-") && close());
  document.addEventListener("click", (e) => {
    const a = e.target.closest?.('[data-sidebar="sidebar"] a[href], nav[aria-label="Primary"] a[href]');
    if (current && a && !a.closest("[data-ext-item]")) close();
  }, true);

  // ---------------------------------------------------------------- démarrage
  let started = false;
  let checking = false;
  let updateAvailable = false;
  async function start() {
    if (started || checking) return;
    checking = true;
    let me;
    try {
      me = await (await fetch("/_ext/api/me", { credentials: "same-origin" })).json();
    } catch { checking = false; return; }
    checking = false;
    if (!me?.allowed) return;
    started = true;
    MODULES = ALL_MODULES.filter((m) => !m.requires || me.modules?.[m.requires]).sort((a, b) => (a.id === "settings") - (b.id === "settings"));
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        // Dokploy's router may keep its own reference to pushState: compare the page too.
        if (current && (location.pathname !== current.path || !current.host.isConnected)) close();
        ensureMenu();
      });
    }).observe(document.body, { childList: true, subtree: true });
    ensureMenu();
    setTimeout(ensureFab, 8000);
    // Owner only: a dot on Settings when a newer release exists (checked server-side, cached 6 h).
    if (me.owner) fetch("/_ext/api/update", { credentials: "same-origin" }).then((r) => r.json()).then((u) => { if (u.available) { updateAvailable = true; ensureMenu(); } }).catch(() => {});
    const fromHash = MODULES.find((m) => location.hash === HASH(m.id));
    if (fromHash) {
      // The page frame is rendered after the session check: wait for it instead of covering the page.
      for (let i = 0; i < 50 && !mainArea(); i++) await new Promise((done) => setTimeout(done, 100));
      if (!current && location.hash === HASH(fromHash.id)) open(fromHash.id);
    }
    // In-page links such as <a href="#ext-settings"> open the module.
    window.addEventListener("hashchange", () => {
      const m = MODULES.find((x) => location.hash === HASH(x.id));
      if (m && current?.id !== m.id) open(m.id);
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
