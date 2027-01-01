// Module « Stockage / RAID » (lecture seule).
import { C, icon, esc, nf, badge, alertBlock , t as tr, LANG, LOCALE } from "./ui.js";
// Rendu dans le DOM de Dokploy avec le balisage et les classes de ses composants shadcn/ui
// (Card, Badge, Button, Table, Progress, AlertBlock) : même apparence que les pages natives.
const REFRESH_MS = 30_000;

// ------------------------------------------------------------------ helpers
function bytes(n) {
  if (n == null) return "—";
  const u = LANG === "fr" ? ["o", "Ko", "Mo", "Go", "To", "Po"] : ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${nf.format(n)} ${u[i]}`;
}
function hours(h) {
  if (h == null) return "—";
  const y = h / 8766;
  return y >= 1 ? `${nf.format(h)} h (${nf.format(y)} ${tr("an", "year")}${y >= 2 ? "s" : ""})` : `${nf.format(h)} h`;
}
const ago = (t) => {
  const s = Math.max(0, Math.round(Date.now() / 1000 - t));
  return new Intl.RelativeTimeFormat(LOCALE, { numeric: "always" }).format(-(s < 60 ? s : Math.round(s / 60)), s < 60 ? "second" : "minute");
};
const progress = (pct) =>
  `<div data-slot="progress" class="${C.progress}"><div data-slot="progress-indicator" class="${C.progressBar}" style="transform: translateX(-${100 - Math.min(100, pct)}%)"></div></div>`;
const HEALTHY = new Set(["clean", "active", "active-idle", "write-pending", "readonly", "read-auto"]);
const LEVEL = { raid0: "RAID 0", raid1: "RAID 1", raid4: "RAID 4", raid5: "RAID 5", raid6: "RAID 6", raid10: "RAID 10", linear: tr("Linéaire","Linear") };
const LVL_TXT = { ok: "OK", warn: tr("À surveiller","Warning"), bad: tr("Erreur","Error"), idle: tr("Veille","Standby") };
const LVL_BADGE = { ok: "green", warn: "orange", bad: "red", idle: "blank" };

// What the collector's SMART counters mean (agent.py, WATCHED_ATTRS).
const ATTR = {
  reallocated: () => tr("secteurs réalloués", "reallocated sectors"),
  uncorrectable: () => tr("erreurs non corrigées", "uncorrectable errors"),
  pending: () => tr("secteurs en attente", "pending sectors"),
  offline_uncorrectable: () => tr("secteurs illisibles", "unreadable sectors"),
  crc: () => tr("erreurs de liaison (souvent le câble SATA)", "link errors, often the SATA cable"),
};

// État d'un disque : ok | warn | bad | idle
function diskLevel(d, st) {
  const th = st.thresholds || { temperature_c: 55 };
  const s = d.smart || {};
  const faulty = st.arrays.some((a) => a.members.some((m) => m.dev.startsWith(d.name) && /faulty|blocked/.test(m.state || "")));
  if (faulty || s.passed === false || s.nvme?.critical_warning) return { lvl: "bad", why: faulty ? tr("exclu du RAID","removed from RAID") : tr("SMART en échec","SMART failed") };
  if (!s.available) return { lvl: "idle", why: d.standby || s.standby ? tr("en veille","in standby") : tr("SMART illisible","SMART unavailable") };
  const why = Object.values(s.attributes || {}).filter((a) => a.raw > 0).map((a) => `${a.raw} ${ATTR[a.key]?.() || a.key}`);
  if (s.nvme?.media_errors > 0) why.push(`${tr("erreurs média : ","media errors: ")}${s.nvme.media_errors}`);
  if (s.temperature_c != null && s.temperature_c >= (d.temperature_alert_c ?? th.temperature_c) - 8) why.push(`${tr("chaud : ","hot: ")}${s.temperature_c} °C`);
  return why.length ? { lvl: "warn", why: why.join(" · ") } : { lvl: "ok", why: tr("aucune erreur","no errors") };
}

// ------------------------------------------------------------------ server drawing
// Left: the server with its disks. Right: what each light means, with the reason when it is not green.
// Everything shown comes from the collector; nothing blinks unless a disk or array has failed.
const NAS_CSS = `
.xn {
  --body:#d9dbde; --body-hi:#eceef0; --body-lo:#c3c6ca; --line:#a7abb1; --well:#8f949b; --hole:#8b9097; --ink:#26292d; --ink-2:#555b63; --ok:#16a34a; --warn:#d97706; --bad:#dc2626; --idle:#71717a;
  display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); overflow:hidden;
  border:1px solid var(--border); border-radius:var(--radius-xl, 12px); background:var(--card); }
.dark .xn { --body:#33363a; --body-hi:#44484d; --body-lo:#27292c; --line:#54585e; --well:#111214; --hole:#131416; --ink:#f4f4f5; --ink-2:#b0b4ba; --ok:#22c55e; --warn:#f59e0b; --bad:#ef4444; }
.xn-stage { display:grid; grid-template-columns:minmax(0,1fr); place-items:center; padding:32px 24px; border-right:1px solid var(--border);
  background:color-mix(in oklab, var(--foreground) 2%, var(--card)); }
.xn-nas { display:flex; flex-direction:column; align-items:center; gap:26px; width:100%; }
.xn-case { position:relative; display:flex; max-width:100%; border:1px solid var(--line); border-radius:14px; color:var(--ink);
  background:linear-gradient(180deg, var(--body-hi), var(--body) 9%, var(--body-lo)); box-shadow:inset 0 1px 0 rgb(255 255 255 / .14), 0 14px 22px -16px rgb(0 0 0 / .7); }
.xn-case::before, .xn-case::after { content:""; position:absolute; bottom:-7px; width:44px; height:6px; border-radius:0 0 5px 5px; background:var(--well); }
.xn-case::before { left:26px; } .xn-case::after { right:26px; }
.xn-panel { display:flex; flex:none; flex-direction:column; align-items:center; justify-content:space-between; width:78px; padding:18px 0 16px; }
.xn-host { max-height:120px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; writing-mode:vertical-rl; transform:rotate(180deg); font-size:14px; line-height:18px; font-weight:600; }
.xn-leds { display:grid; gap:8px; font-size:12px; line-height:16px; color:var(--ink-2); }
.xn-leds span { display:flex; align-items:center; gap:7px; }
.xn-led { width:8px; height:8px; flex:none; border-radius:50%; background:var(--lv); box-shadow:0 0 0 2px var(--well); }
.xn-power { display:grid; place-items:center; width:30px; height:30px; border:1px solid var(--line); border-radius:50%; background:linear-gradient(180deg, var(--body-lo), var(--body-hi)); color:var(--ink-2); }
.xn-power svg { width:14px; height:14px; }
.xn-bays { display:grid; grid-template-columns:repeat(var(--cols), 92px); gap:5px; margin:12px 12px 12px 0; padding:6px; border-radius:8px; background:var(--well); box-shadow:inset 0 2px 5px rgb(0 0 0 / .4); }
.xn-bay, .xn-m2, .xn-row { all:unset; box-sizing:border-box; cursor:pointer; }
.xn-bay { display:flex; flex-direction:column; align-items:center; height:216px; padding:11px 8px 10px; border:1px solid var(--line); border-radius:5px;
  background:linear-gradient(90deg, var(--body-lo), var(--body) 12% 88%, var(--body-lo)); box-shadow:inset 0 1px 0 rgb(255 255 255 / .14); transition:border-color .15s; }
.xn-grille { flex:1; align-self:stretch; margin:12px 2px 10px; background:radial-gradient(circle, var(--hole) 1.7px, transparent 2.1px) center top / 8px 8px round; }
.xn-latch { width:100%; height:16px; margin-bottom:10px; border:1px solid var(--line); border-radius:4px; background:linear-gradient(180deg, var(--body-lo), var(--body-hi)); }
.xn-name { font-size:14px; line-height:18px; font-weight:600; }
.xn-sub { font-size:12px; line-height:16px; text-align:center; color:var(--ink-2); font-variant-numeric:tabular-nums; }
.xn-m2 { width:100%; max-width:300px; line-height:0; border-radius:7px; }
.xn-m2 svg { display:block; width:100%; height:auto; }
.xn-bay:hover { border-color:var(--ink-2); } .xn-m2:hover svg { filter:brightness(1.12); }
.xn-bay:focus-visible, .xn-m2:focus-visible { outline:2px solid var(--ring); outline-offset:2px; }
.xn-row:focus-visible { outline:2px solid var(--ring); outline-offset:-2px; }
.xn-bay.sel, .xn-m2.sel { outline:2px solid var(--foreground); outline-offset:1px; }
.xn-list { display:flex; flex-direction:column; justify-content:center; }
.xn-row { display:grid; grid-template-columns:minmax(0,1fr) auto; align-items:center; gap:2px 16px; padding:13px 18px; font-size:13px; line-height:18px; color:var(--muted-foreground); font-variant-numeric:tabular-nums; }
.xn-row + .xn-row { border-top:1px solid var(--border); }
button.xn-row:hover, .xn-row.sel { background:var(--muted); }
.xn-row b { font-size:14px; line-height:20px; font-weight:600; color:var(--foreground); }
.xn-row > :nth-child(n+3) { grid-column:1 / -1; }
.xn-why { color:var(--foreground); }
.xn [data-lvl=ok] { --lv:var(--ok) } .xn [data-lvl=warn] { --lv:var(--warn) } .xn [data-lvl=bad] { --lv:var(--bad) } .xn [data-lvl=idle] { --lv:var(--idle) }
.xn-bay[data-lvl=bad] .xn-led { animation:xn-blink 1s steps(2, start) infinite; }
@keyframes xn-blink { to { opacity:.25 } }
@media (prefers-reduced-motion: reduce) { .xn-bay[data-lvl=bad] .xn-led { animation:none } }
@media (width < 60rem) { .xn { grid-template-columns:minmax(0,1fr); } .xn-stage { padding:24px 12px; border-right:0; border-bottom:1px solid var(--border); } }
@media (width < 30rem) { .xn-panel { width:66px; } .xn-bays { grid-template-columns:repeat(min(var(--cols), 2), minmax(0,92px)); margin-right:8px; } .xn-row { padding:12px 14px; } }
tr.xn-sel { background: var(--muted); }
`;

// M.2 2280 module, to scale (80 × 22 mm), with the drive's own name and size on its label.
function m2Svg(d, lvl) {
  const pins = Array.from({ length: 19 }, (_, i) => (i > 13 && i < 16 ? "" : `<rect x="1" y="${(5 + i * 4.1).toFixed(1)}" width="8" height="2.5" fill="#c9a24a"/>`)).join("");
  return `<svg viewBox="0 0 320 88" aria-hidden="true" font-family="inherit">
    <path d="M6 .5H315a4.5 4.5 0 0 1 4.500 4.500V34a10 10 0 0 0 0 20V83a4.500 4.500 0 0 1-4.500 4.500H6A5.500 5.500 0 0 1 .5 82V70h7v-7h-7V6A5.500 5.500 0 0 1 6 .5z" fill="#20252b" stroke="var(--line)"/>
    ${pins}
    <path d="M319 31a13 13 0 0 0 0 26" fill="none" stroke="#c9a24a" stroke-width="3"/>
    <rect x="22" y="12" width="270" height="64" rx="2" fill="#343b43"/>
    <rect x="22" y="12" width="5" height="64" fill="var(--lv)"/>
    <text x="40" y="40" font-size="17" font-weight="600" fill="#f4f4f5">${esc(d.name)}</text>
    <text x="40" y="61" font-size="14" fill="#b6bcc4">${bytes(d.size_bytes)}${d.smart?.temperature_c != null ? ` · ${d.smart.temperature_c} °C` : ""}</text>
    <text x="278" y="61" font-size="14" fill="#b6bcc4" text-anchor="end">NVMe</text>
  </svg>`;
}

function raidLevel(a) {
  if (!HEALTHY.has(a.state) || a.degraded) return { lvl: "bad", why: a.degraded ? `${a.degraded} ${tr("disque(s) manquant(s)", "missing disk(s)")}` : a.state };
  return a.redundant ? { lvl: "ok", why: "" } : { lvl: "warn", why: tr("Aucune redondance : si un disque lâche, tout le volume est perdu.", "No redundancy: if one disk fails, the whole volume is lost.") };
}

function nas(st) {
  const all = st.disks.map((d) => ({ d, ...diskLevel(d, st) })).sort((a, b) => a.d.name.localeCompare(b.d.name, "en", { numeric: true }));
  if (!all.length) return "";
  const sata = all.filter((x) => !x.d.name.startsWith("nvme")), nvme = all.filter((x) => x.d.name.startsWith("nvme"));
  const n = sata.length, cols = n <= 4 ? n : Math.ceil(n / 2);
  const arrays = st.arrays.map((a) => ({ a, ...raidLevel(a) }));
  const worst = (list) => ["bad", "warn", "ok"].find((l) => list.some((x) => x.lvl === l)) || "idle";
  const temp = (d) => (d.smart?.temperature_c != null ? `${d.smart.temperature_c} °C` : "");
  const open = (x, cls) => `<button type="button" class="${cls}" data-disk="${esc(x.d.name)}" data-lvl="${x.lvl}"`;
  const label = (x) => ` aria-label="${esc(`${x.d.name}, ${bytes(x.d.size_bytes)}, ${LVL_TXT[x.lvl]}: ${x.why}`)}"`;
  const bays = sata.map((x) => `${open(x, "xn-bay")}${label(x)}>
      <span class="xn-led"></span><span class="xn-grille"></span><span class="xn-latch"></span>
      <span class="xn-name">${esc(x.d.name)}</span><span class="xn-sub">${bytes(x.d.size_bytes)}<br>${temp(x.d) || LVL_TXT[x.lvl]}</span></button>`).join("");
  const raidRows = arrays.map(({ a, lvl, why }) => `<div class="xn-row"><b>${esc(a.name)} · ${esc(LEVEL[a.level] || a.level)}</b>${badge(LVL_BADGE[lvl], LVL_TXT[lvl])}
      <span>${bytes(a.size_bytes)} · ${esc(a.members.map((m) => m.dev).sort().join(" + "))}</span>${why ? `<span class="xn-why">${esc(why)}</span>` : ""}</div>`).join("");
  const diskRows = [...sata, ...nvme].map((x) => {
    const w = x.d.smart?.nvme;
    const facts = [x.d.smart?.model || x.d.model, bytes(x.d.size_bytes), temp(x.d), w && `${tr("usure", "wear")} ${w.percentage_used} %`, w && `${tr("réserve", "spare")} ${w.available_spare} %`].filter(Boolean);
    return `${open(x, "xn-row")}><b>${esc(x.d.name)}</b>${badge(LVL_BADGE[x.lvl], LVL_TXT[x.lvl])}<span>${esc(facts.join(" · "))}</span>${x.lvl === "ok" ? "" : `<span class="xn-why">${esc(x.why)}</span>`}</button>`;
  }).join("");
  return `<div class="xn">
    <div class="xn-stage"><div class="xn-nas">
      ${bays ? `<div class="xn-case" style="--cols:${cols}">
        <div class="xn-panel"><span class="xn-host">${esc(st.host)}</span>
          <div class="xn-leds"><span data-lvl="${worst(sata)}"><i class="xn-led"></i>${tr("Disques", "Disks")}</span>${arrays.length ? `<span data-lvl="${worst(arrays)}"><i class="xn-led"></i>RAID</span>` : ""}</div>
          <span class="xn-power" aria-hidden="true">${icon("power")}</span></div>
        <div class="xn-bays">${bays}</div>
      </div>` : ""}
      ${nvme.map((x) => `${open(x, "xn-m2")}${label(x)}>${m2Svg(x.d, x.lvl)}</button>`).join("")}
    </div></div>
    <div class="xn-list">${raidRows}${diskRows}</div>
  </div>`;
}

// ------------------------------------------------------------------ sections
function attr(d, id) {
  const a = d.smart?.attributes?.[id];
  if (!a || a.raw == null) return `<span class="${C.muted}">—</span>`;
  return a.raw > 0 ? badge(id === "199" ? "orange" : "red", nf.format(a.raw)) : "0";
}

function arrayCard(a, st) {
  const th = st.thresholds || { usage_pct: 90 };
  const healthy = HEALTHY.has(a.state) && !a.degraded;
  const syncing = a.sync?.action && a.sync.action !== "idle";
  const vols = st.volumes.filter((v) => v.device === a.name);
  const stat = (k, v) => `<div class="flex flex-col gap-1"><span class="${C.small}">${k}</span><span class="font-medium">${v}</span></div>`;
  return `<div data-slot="card" class="${C.card}">
    <div data-slot="card-header" class="${C.cardHeader}">
      <div data-slot="card-title" class="${C.cardTitle} flex flex-row flex-wrap items-center gap-2">
        <span class="font-mono">/dev/${esc(a.name)}</span>
        ${badge("blank", esc(LEVEL[a.level] || a.level))}
        ${healthy ? (syncing ? badge("yellow", esc(a.sync.action)) : badge("green", `${tr("sain (","healthy (")}${esc(a.state)})`)) : badge("red", esc(a.degraded ? tr("dégradé","degraded") : a.state))}
        ${a.redundant ? badge("green", tr("redondant","redundant")) : badge("orange", tr("sans redondance","no redundancy"))}
      </div>
    </div>
    <div data-slot="card-content" class="${C.cardContent} flex flex-col gap-6">
      <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
        ${stat(tr("Capacité","Capacity"), bytes(a.size_bytes))}
        ${stat(tr("Disques","Disks"), `${a.members.length} / ${a.raid_disks}`)}
        ${stat(tr("Taille de bande","Chunk size"), a.chunk_bytes ? bytes(a.chunk_bytes) : "—")}
        ${a.redundant ? stat(tr("Incohérences","Mismatches"), a.mismatch_cnt ?? "—") : ""}
      </div>
      ${vols.map((v) => volume(v, th.usage_pct)).join("")}
      ${syncing && a.sync.progress != null ? `<div class="flex flex-col gap-2"><span class="${C.small}">${esc(a.sync.action)} : ${nf.format(a.sync.progress)} %</span>${progress(a.sync.progress)}</div>` : ""}
      <div class="flex flex-col gap-2"><span class="${C.small}">${tr("Membres","Members")}</span>
        <div class="flex flex-wrap gap-2">${a.members.map((m) => {
          const bad = /faulty|blocked/.test(m.state || "");
          return badge(bad ? "red" : m.errors ? "orange" : "outline", `${esc(m.dev)} · ${esc(m.state)} · slot ${esc(m.slot)}${m.errors ? ` · ${m.errors}${tr(" erreurs"," errors")}` : ""}`);
        }).join("")}</div></div>
      <details class="text-sm"><summary class="cursor-pointer ${C.muted}">${tr("Détail mdadm","mdadm details")}</summary>
        <pre class="mt-2 overflow-auto rounded-md border bg-muted/50 p-4 font-mono text-xs">${esc(a.detail)}</pre></details>
    </div></div>`;
}

function volume(v, threshold) {
  if (v.error) return `<span class="${C.small}">${esc(v.mount)} : ${esc(v.error)}</span>`;
  return `<div class="flex flex-col gap-2">
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span class="font-medium font-mono">${esc(v.mount)}</span>
      <span class="${C.muted}">${bytes(v.used_bytes)} / ${bytes(v.size_bytes)} · ${bytes(v.avail_bytes)}${tr(" libres"," free")}
        ${v.used_pct >= threshold ? badge("red", `${nf.format(v.used_pct)} %`) : v.used_pct >= threshold - 10 ? badge("orange", `${nf.format(v.used_pct)} %`) : badge("blank", `${nf.format(v.used_pct)} %`)}</span>
    </div>${progress(v.used_pct)}</div>`;
}

function disksTable(st) {
  const th = st.thresholds || { temperature_c: 55 };
  const head = [tr("Disque","Disk"), tr("Modèle","Model"), tr("Taille","Size"), "RAID", tr("Santé","Health"), "Temp.", tr("Utilisation","Power-on time"), tr("Réalloués","Reallocated"), tr("En attente","Pending"), tr("Irrécup.","Uncorrectable"), "CRC", tr("Dernier autotest","Last self-test")];
  const rows = st.disks.map((d) => {
    const s = d.smart || {};
    const { lvl, why } = diskLevel(d, st);
    const type = d.name.startsWith("nvme") ? "NVMe" : d.rotational ? "HDD" : "SSD";
    const nv = s.nvme;
    const t = s.temperature_c;
    const lim = d.temperature_alert_c ?? th.temperature_c;
    const tBadge = t == null ? "—" : `<span title="Alert at ${lim} °C">${badge(t >= lim ? "red" : t >= lim - 8 ? "orange" : "blank", `${t} °C`)}</span>`;
    const na = `<span class="${C.muted}">n/a</span>`;
    const test = s.self_test
      ? `<div class="flex flex-col"><span>${esc(s.self_test.type)} · ${s.self_test.passed === false ? `<span class="text-destructive">${esc(s.self_test.status)}</span>` : esc(s.self_test.status)}</span>${
          s.power_on_hours != null && s.self_test.lifetime_hours != null ? `<span class="${C.small}">${tr("il y a", "ago:")} ${hours(s.power_on_hours - s.self_test.lifetime_hours)}</span>` : ""}</div>`
      : `<span class="${C.muted}">${tr("aucun","none")}</span>`;
    return `<tr data-slot="table-row" class="${C.tr}" data-disk="${esc(d.name)}">
      <td class="${C.td}"><div class="flex flex-col"><span class="font-medium font-mono">${esc(d.name)}</span><span class="${C.small}">${type}</span></div></td>
      <td class="${C.td}"><div class="flex flex-col"><span>${esc(s.model || d.model || "—")}</span><span class="${C.small}">${esc(s.serial || "")}</span></div></td>
      <td class="${C.td}">${bytes(d.size_bytes)}</td>
      <td class="${C.td}">${d.arrays.length ? d.arrays.map(esc).join(", ") : `<span class="${C.muted}">—</span>`}</td>
      <td class="${C.td}"><div class="flex flex-col gap-1">${badge(LVL_BADGE[lvl], LVL_TXT[lvl])}${lvl !== "ok" ? `<span class="${C.small}">${esc(why)}</span>` : nv ? `<span class="${C.small}">${tr("usure ","wear ")}${nv.percentage_used} %</span>` : ""}</div></td>
      <td class="${C.td}">${tBadge}</td>
      <td class="${C.td}">${hours(s.power_on_hours)}</td>
      <td class="${C.td}">${nv ? na : attr(d, "5")}</td>
      <td class="${C.td}">${nv ? na : attr(d, "197")}</td>
      <td class="${C.td}">${nv ? (nv.media_errors ? badge("red", nv.media_errors) : "0") : attr(d, "198")}</td>
      <td class="${C.td}">${nv ? na : attr(d, "199")}</td>
      <td class="${C.td}">${test}</td></tr>`;
  }).join("");
  return `<div class="${C.tableWrap}"><div data-slot="table-container" class="${C.tableContainer}"><table data-slot="table" class="${C.table}">
    <thead data-slot="table-header" class="${C.thead}"><tr data-slot="table-row" class="${C.tr}">${head.map((h) => `<th data-slot="table-head" class="${C.th}">${h}</th>`).join("")}</tr></thead>
    <tbody data-slot="table-body" class="${C.tbody}">${rows}</tbody></table></div></div>`;
}

const section = (title, desc, body) => `<div class="flex flex-col gap-4">
  <div class="flex flex-col gap-1"><h3 class="text-base font-medium">${title}</h3>${desc ? `<p class="text-sm text-muted-foreground">${desc}</p>` : ""}</div>${body}</div>`;

function resources(st) {
  const m = st.memory;
  const memory = m ? section(tr("Mémoire et swap","Memory and swap"), "", `<p class="${C.muted}">RAM : ${bytes(m.used_bytes)} / ${bytes(m.total_bytes)} — Swap : ${bytes(m.swap_used_bytes)} / ${bytes(m.swap_total_bytes)}</p>`) : "";
  const docker = st.docker ? section("Docker", tr("Lecture seule : aucun nettoyage automatique.","Read-only: no automatic cleanup."), `<div class="flex flex-col gap-2">${Object.entries(st.docker).filter(([, v]) => v && typeof v === "object").map(([k, v]) => `<p>${esc(({ images: tr("Images", "Images"), containers: tr("Conteneurs", "Containers"), volumes: "Volumes", build_cache: tr("Cache de compilation", "Build cache") })[k] || k)} : ${bytes(v.size_bytes)} (${bytes(v.reclaimable_bytes)}${tr(" récupérables"," reclaimable")})</p>`).join("")}</div>`) : "";
  return memory + docker;
}

function render(st) {
  const th = st.thresholds || { usage_pct: 90, temperature_c: 55 };
  const alerts = [];
  for (const a of st.arrays) {
    if (!HEALTHY.has(a.state) || a.degraded)
      alerts.push(alertBlock("error", `<b>${esc(a.name)}${tr(" : état « "," : state “")}${esc(a.state)}${tr(" »"," ”")}${a.degraded ? `, ${a.degraded}${tr(" disque(s) manquant(s)"," missing disk(s)")}` : ""}.</b> ${tr("Ne redémarre pas et n'écris plus sur le volume avant d'avoir identifié le disque en cause.","Do not reboot or write to this volume before identifying the affected disk.")}`));
    else if (!a.redundant)
      alerts.push(alertBlock("warning", `<b>${esc(a.name)}${tr(" est en "," uses ")}${esc(LEVEL[a.level] || a.level)}${tr(" : aucune redondance.",": no redundancy.")}</b> ${tr("Si un seul des ","If any one of the ")}${a.raid_disks}${tr(" disques lâche, tout le volume est perdu. Garde une sauvegarde ailleurs. Toute migration demande une sauvegarde et une procédure adaptée."," disks fails, the entire volume is lost. Keep an external backup. Any migration requires a backup and an appropriate procedure.")}`));
  }
  for (const d of st.disks)
    if (d.smart?.passed === false) alerts.push(alertBlock("error", `<b>${tr("Disque", "Disk")} ${esc(d.name)}${tr(" : test SMART échoué.",": SMART test failed.")}</b> ${tr("Le disque annonce sa propre panne. Sauvegarde les données maintenant.","The disk reports a failure. Back up the data now.")}`));

  const others = st.volumes.filter((v) => !st.arrays.some((a) => a.name === v.device));
  return `<div class="flex flex-col gap-8">
    ${st.mode === "hardware" ? nas(st) : ""}
    ${alerts.length ? `<div class="flex flex-col gap-2">${alerts.join("")}</div>` : ""}
    ${section("RAID", tr("Grappes mdadm détectées sur le serveur.","mdadm arrays detected on this server."), st.arrays.map((a) => arrayCard(a, st)).join("") || `<p class="${C.muted}">${tr("Aucun RAID mdadm détecté.","No mdadm RAID detected.")}</p>`)}
    ${resources(st)}
    ${st.mode === "hardware" ? section(tr("Disques","Disks"), tr("Santé SMART lue toutes les 5 minutes, sans réveiller un disque en veille.","SMART health checked every 5 minutes without waking sleeping disks."), disksTable(st)) : ""}
    ${others.length ? section(tr("Autres volumes","Other volumes"), "", `<div class="flex flex-col gap-4">${others.map((v) => volume(v, th.usage_pct)).join("")}</div>`) : ""}
    ${alertBlock("info", `${tr("Lecture seule. Alertes Discord ","Read-only. Discord alerts ")}${st.alerts?.discord ? `${tr("activées (intervalle ","enabled (interval ")}${st.alerts.intervalMin} min)` : tr("désactivées", "disabled")}${tr(" : RAID dégradé, disque en échec, compteurs SMART en hausse, température ≥ ",": degraded RAID, failed disks, rising SMART counters, hard disk temperature ≥ ")}${th.temperature_c} °C (SSD/NVMe: their own limit)${tr(", volume ≥ ",", volume ≥ ")}${th.usage_pct} %.`)}
  </div>`;
}

// ------------------------------------------------------------------ montage
export function mount(root, { api }) {
  root.innerHTML = `<style>${NAS_CSS}</style>
  <div class="${C.page}"><div data-slot="card" class="${C.outer}"><div class="${C.inner}">
    <div data-slot="card-header" class="${C.header}">
      <div data-slot="card-title" class="${C.title}">${icon("hardDrive", C.titleIcon)}${tr("Stockage / RAID","Storage / RAID")}</div>
      <div data-slot="card-description" class="${C.desc}" data-x="sub">${tr("Chargement…","Loading…")}</div>
      <div data-slot="card-action" class="${C.action}">
        <button type="button" data-slot="button" class="${C.btnOutlineSm}" data-x="refresh">${icon("refresh", "size-4")}${tr("Actualiser","Refresh")}</button></div>
    </div>
    <div data-slot="card-content" class="${C.content}" data-x="body"></div>
  </div></div></div>`;
  const $ = (k) => root.querySelector(`[data-x="${k}"]`);
  let last = null;
  let alive = true;
  let sel = null;

  function highlight() {
    root.querySelectorAll("[data-disk]").forEach((e) => {
      const on = e.dataset.disk === sel;
      e.classList.toggle(e.tagName === "TR" ? "xn-sel" : "sel", on);
    });
  }
  root.addEventListener("click", (e) => {
    const b = e.target.closest?.(".xn-bay[data-disk], .xn-m2[data-disk], .xn-row[data-disk]");
    if (!b) return;
    sel = sel === b.dataset.disk ? null : b.dataset.disk;
    highlight();
    if (sel) root.querySelector(`tr[data-disk="${CSS.escape(sel)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  async function load() {
    const btn = $("refresh");
    btn.querySelector("svg")?.classList.add("animate-spin");
    try {
      const r = await api("/storage/status");
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      if (!alive) return;
      j.mode ??= j.arrays?.length || j.disks?.some(d => d.smart?.available) ? "hardware" : "virtual";
      last = j;
      $("body").innerHTML = render(j);
      highlight();
    } catch (e) {
      if (alive) $("body").innerHTML = alertBlock("error", `${tr("Impossible de lire l'état du stockage : ","Unable to read storage status: ")}${esc(e.message)}`);
    }
    btn.querySelector("svg")?.classList.remove("animate-spin");
    tick();
  }
  function tick() {
    if (alive) $("sub").textContent = last ? `${last.host}${tr(" · mis à jour "," · updated ")}${ago(last.collected_at)}` : "—";
  }
  $("refresh").onclick = load;
  load();
  const t1 = setInterval(load, REFRESH_MS);
  const t2 = setInterval(tick, 5000);
  return () => { alive = false; clearInterval(t1); clearInterval(t2); };
}
