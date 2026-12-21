"use strict";
{
const $ = id => document.getElementById(id);
// Réglages du produit (GET /api/settings) : nom, composants par défaut, couleur, logo, numérotation, environnements.
// Repli minimal si le serveur ne répond pas ; jamais de nom de produit en dur.
let S = {
  produit: "", composants: [], couleur: "#2563eb", logo: "",
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "" },
  environnements: [{ id: "dev", libelle: "dev", suffixe: "-dev" }, { id: "prod", libelle: "prod", suffixe: "" }],
};
const RETIREE = "retirée"; // statut spécial : ancienne prod, hors environnements configurés
const ENV_REQUIS = ["dev", "prod"];
const envLabel = id => id === RETIREE ? RETIREE : (S.environnements.find(e => e.id === id) || { libelle: id }).libelle;
const promoteLabel = () => "Mettre en " + envLabel("prod");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let rels = [], editing = null, editBase = null /* release telle qu'à l'ouverture du formulaire */, dirty = false, authed = false, loaded = false, forceSame = false;
// Patchnotes existantes, une par composant et version (le contenu est chargé à l'ouverture).
let noteIdx = new Set();
const nk = (c, v) => c + "\n" + v;
const pnUrl = (c, v) => "/api/patchnotes/" + encodeURIComponent(c) + "/" + encodeURIComponent(v);

// ---------- API ----------
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data = null;
  try { data = await res.json(); } catch { /* corps vide */ }
  if (!res.ok) { const e = new Error((data && data.error) || "Erreur " + res.status); e.status = res.status; e.data = data; throw e; }
  return data;
}

// ---------- utilitaires ----------
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const fmtDate = s => { if (!s) return ""; const [y, m, d] = String(s).split("-"); return d + "/" + m + "/" + y; };
const sorted = () => [...rels].sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.release).localeCompare(String(a.release), "fr", { numeric: true }));
// Environnement d'une release : une release « retirée » est une ancienne prod.
const envOf = statut => statut === "retirée" ? "prod" : statut;
// Release précédente du même environnement (liste triée du plus récent au plus ancien).
const prevSameEnv = (all, r) => all.slice(all.indexOf(r) + 1).find(x => envOf(x.statut) === envOf(r.statut));
// Numéro suggéré d'après le gabarit des réglages (jetons {AAAA} {MM} {N} {ENV}, ENV = suffixe de l'environnement).
// Compteur {N} séparé par environnement : le plus grand N des releases qui suivent le même gabarit, plus un.
// Par défaut « {AAAA}.{MM}.{N}{ENV} » : AAAA.MM.N en prod, AAAA.MM.N-dev, AAAA.MM.N-staging.
const reEsc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const envSuffix = id => (S.environnements.find(e => e.id === id) || { suffixe: "" }).suffixe;
function suggest(tpl, suf) {
  const d = new Date(), val = { "{AAAA}": String(d.getFullYear()), "{MM}": String(d.getMonth() + 1).padStart(2, "0"), "{ENV}": suf };
  const parts = String(tpl).split(/(\{(?:AAAA|MM|N|ENV)\})/).filter(Boolean);
  if (!parts.includes("{N}")) return "";
  const re = new RegExp("^" + parts.map(p => p === "{N}" ? "(\\d+)" : reEsc(val[p] ?? p)).join("") + "$");
  let n = 0;
  for (const r of rels) { const m = re.exec(String(r.release)); if (m) n = Math.max(n, +m[1]); }
  return parts.map(p => p === "{N}" ? String(n + 1) : (val[p] ?? p)).join("");
}
const nextNum = statut => suggest(S.numerotation.release, envSuffix(envOf(statut)));
// Forme générique du gabarit pour un environnement, pour l'aide du formulaire : AAAA.MM.N-dev.
const tplShape = (tpl, suf) => String(tpl).replace(/\{(AAAA|MM|N|ENV)\}/g, (_, t) => t === "ENV" ? suf : t);
// Valeurs entre guillemets : sans eux, YAML lit « 1.10 » comme le nombre 1.1 et casse sur « : » ou « # » dans les notes.
const yq = v => JSON.stringify(String(v ?? ""));
const yk = k => /^[\w.-]+$/.test(k) ? k : yq(k);
// Clé YAML de la version : « version_<produit> » sans accents (Nimbus → version_nimbus).
const versionKey = () => "version_" + (S.produit.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "produit");
function yaml(r) {
  const c = r.composants || {};
  const w = Math.max(...Object.keys(c).map(k => yk(k).length), 4);
  return [versionKey() + ": " + yq(r.version), "release: " + yq(r.release), "date: " + yq(r.date), "statut: " + yq(r.statut), "composants:",
    ...Object.entries(c).map(([k, v]) => "  " + (yk(k) + ":").padEnd(w + 2) + yq(v)), "notes: " + yq(r.notes)].join("\n");
}
let toastT;
function toast(msg) { const t = $("toast"); t.textContent = msg; t.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("on"), 2200); }
async function copyText(txt) {
  try { await navigator.clipboard.writeText(txt); return true; } catch { /* http hors localhost : repli */ }
  const ta = document.createElement("textarea"); ta.value = txt; ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  let ok = false; try { ok = document.execCommand("copy"); } catch { ok = false; }
  ta.remove(); return ok;
}

// ---------- rendu ----------
function renderProd() {
  const p = sorted().find(r => r.statut === "prod");
  $("prodNum").textContent = p ? (S.produit + " " + (p.version || "?")).trim() : "Aucune";
  $("prodRel").textContent = p ? "Release " + p.release : "";
  $("prodMeta").textContent = p ? "Depuis le " + fmtDate(p.date) : (rels.length ? "Aucune release au statut prod." : "Aucune release saisie pour l'instant.");
  $("prodChips").innerHTML = p ? Object.entries(p.composants || {}).map(([k, v]) => {
    const inner = `${esc(k)} <b class="mono">${esc(v)}</b>`;
    return noteIdx.has(nk(k, v)) || authed ? noteBtn("chip", k, v, inner, "") : `<span class="chip">${inner}</span>`;
  }).join("") : "";
}
// Étiquette de composant cliquable : affiche la patchnote, ou propose d'en importer une si on est connecté.
function noteBtn(cls, k, v, inner, tip) {
  const has = noteIdx.has(nk(k, v));
  const title = [tip, has ? "Cliquer pour lire la patchnote" : "Cliquer pour importer une patchnote"].filter(Boolean).join(" · ");
  return `<button type="button" class="${cls}${has ? " hasnote" : ""}" data-a="note" data-c="${esc(k)}" data-v="${esc(v)}" title="${esc(title)}">${inner}${has ? '<span class="pn" aria-label="patchnote disponible">note</span>' : ""}</button>`;
}
function renderList() {
  const q = $("q").value.trim().toLowerCase(), fs = $("fst").value, all = sorted();
  // Recherche hors champ technique « maj » (sinon « 2026 » ou « 10: » trouvent toutes les releases).
  const vis = all.filter(r => (!fs || r.statut === fs) && (!q || JSON.stringify({ ...r, maj: undefined }).toLowerCase().includes(q)));
  if (!rels.length) { $("list").innerHTML = '<div class="empty">Aucune release pour l\'instant.</div>'; return; }
  if (!vis.length) { $("list").innerHTML = '<div class="empty">Aucune release ne correspond au filtre.</div>'; return; }
  $("list").innerHTML = vis.map(r => {
    const prev = prevSameEnv(all, r), pc = prev ? prev.composants || {} : null;
    const comps = Object.entries(r.composants || {}).map(([k, v]) => {
      const chg = pc && pc[k] !== v, tip = chg ? "Avant : " + (pc[k] ?? "absent") : "";
      const inner = `<span>${esc(k)}</span><span class="v">${esc(v)}</span>`;
      if (noteIdx.has(nk(k, v)) || authed) return noteBtn("comp" + (chg ? " chg" : ""), k, v, inner, tip);
      return `<div class="comp${chg ? " chg" : ""}" title="${esc(tip)}">${inner}</div>`;
    }).join("");
    const id = esc(r.release);
    // « Mettre en prod » depuis tout environnement autre que prod (dev, staging ou environnement personnalisé).
    const promote = authed && r.statut !== "prod" && r.statut !== RETIREE ? `<button class="btn" data-a="promote" data-id="${id}">${esc(promoteLabel())}</button>` : "";
    // « Notifier… » : (re)prévenir les listes pour la release en prod (par exemple après un envoi en échec).
    const notif = authed && r.statut === "prod" ? `<button data-a="notify" data-id="${id}">Notifier…</button>` : "";
    const edit = authed ? `${promote}${notif}<button data-a="edit" data-id="${id}">Modifier</button><button data-a="dup" data-id="${id}">Partir de celle-ci</button><button data-a="journal" data-id="${id}">Journal</button><button data-a="del" data-id="${id}" data-maj="${esc(r.maj)}">Supprimer</button>` : "";
    return `<article class="rel${r.statut === "prod" ? " isprod" : ""}"><div class="rhead"><span class="rnum">${esc((S.produit + " " + (r.version || "?")).trim())}</span>${prev && prev.version !== r.version ? '<span class="st up">nouvelle version</span>' : ""}<span class="mono">${id}</span><span class="st ${esc(r.statut)}">${esc(envLabel(r.statut))}</span><span class="date">${esc(fmtDate(r.date))}</span></div>
      <div class="comps">${comps}</div>${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ""}
      <div class="acts"><button data-a="copy" data-id="${id}">Copier le YAML</button>${edit}</div></article>`;
  }).join("");
}
function render() { renderProd(); renderList(); }
function setAuth(v) { authed = v; if (!v) NT = null; /* listes (adresses, URL secrètes) oubliées à la déconnexion */ $("lf").hidden = v; $("f").hidden = !v; render(); }

// ---------- formulaire ----------
function crow(name = "", ver = "") {
  const d = document.createElement("div"); d.className = "crow";
  d.innerHTML = `<input class="in cn" aria-label="Composant" placeholder="composant" value="${esc(name)}"><input class="in mono cv" aria-label="Version" placeholder="1.0.0" value="${esc(ver)}"><button type="button" aria-label="Retirer ce composant">×</button>`;
  d.querySelector("button").onclick = () => { d.remove(); dirty = true; forceSame = false; };
  $("crows").appendChild(d);
}
function fillForm(r, asNew) {
  editing = asNew ? null : r.release; editBase = asNew ? null : r; $("reload").hidden = true;
  $("ftitle").textContent = editing ? "Modifier " + editing : "Nouvelle release";
  $("fnum").value = asNew ? nextNum("dev") : r.release; $("fnum").disabled = !!editing;
  $("fdate").value = asNew ? today() : r.date; $("fver").value = r.version || "";
  $("fst2").value = asNew ? "dev" : r.statut; $("fnotes").value = asNew ? "" : (r.notes || "");
  $("crows").innerHTML = "";
  const c = r.composants || {}; const names = Object.keys(c).length ? Object.keys(c) : S.composants;
  names.forEach(k => crow(k, c[k] || ""));
  if (!names.length) crow();
  $("ferr").textContent = ""; dirty = !asNew; forceSame = false;
  $("sthint").textContent = "Choisir un statut charge les versions de la dernière release ayant ce statut. " + prodHint();
}
const prodHint = () => "Passer une release en " + envLabel("prod") + " retire la précédente.";
// Historique vide : composants par défaut et version suggérée des réglages.
function blank() { const all = sorted(), last = all.find(r => r.statut === "dev") || all[0]; fillForm(last || { version: S.numerotation.version, composants: Object.fromEntries(S.composants.map(k => [k, ""])) }, true); }

async function save(e) {
  e.preventDefault();
  const err = m => { $("ferr").textContent = m; };
  const num = $("fnum").value.trim();
  if (!num) return err("Indique un numéro de release.");
  if (!editing && rels.some(r => r.release === num)) return err("La release " + num + " existe déjà : modifie-la ou crée " + nextNum($("fst2").value) + ".");
  const ver = $("fver").value.trim(); if (!ver) return err("Indique la version " + S.produit + ".");
  if (!$("fdate").value) return err("Indique une date.");
  const comp = {};
  for (const row of $("crows").children) {
    const n = row.querySelector(".cn").value.trim(), v = row.querySelector(".cv").value.trim();
    if (!n && !v) continue;
    if (!n) return err("Un composant sans nom a la version " + v + ".");
    if (!v) return err("Indique la version de " + n + ".");
    if (comp[n]) return err(n + " apparaît deux fois.");
    comp[n] = v;
  }
  if (!Object.keys(comp).length) return err("Ajoute au moins un composant.");
  const r = { release: num, version: ver, date: $("fdate").value, statut: $("fst2").value, composants: comp, notes: $("fnotes").value.trim() };
  // Release identique à la précédente du même environnement : rien ne change, on demande confirmation (second clic).
  const ref = !editing && sorted().find(x => envOf(x.statut) === envOf(r.statut));
  if (ref && sameContent(ref, r) && !forceSame) {
    forceSame = true;
    return err("Identique à la release " + ref.release + " (même version " + S.produit + ", mêmes composants) : rien ne change. Clique à nouveau sur Enregistrer pour la créer quand même.");
  }
  forceSame = false;
  // Passage en prod (création, ou modification d'une release qui n'était pas en prod) : on proposera de notifier.
  const wasProd = !!editing && (rels.find(x => x.release === editing) || {}).statut === "prod";
  $("save").disabled = true; err("");
  try {
    await api("PUT", "/api/releases/" + encodeURIComponent(num), { ...r, create: !editing, base: editBase ? editBase.maj : undefined });
    dirty = false; await load(); blank(); toast("Release " + num + " enregistrée");
    if (r.statut === "prod" && !wasProd) offerNotify(num);
  } catch (x) {
    if (x.status === 401) { setAuth(false); $("lerr").textContent = "Session expirée : reconnecte-toi."; }
    else if (x.data && x.data.conflit) err(conflictText(x));
    else err(x.message);
  } finally { $("save").disabled = false; }
}

// Quelqu'un a modifié ou supprimé la release pendant la saisie : la saisie est gardée, et enregistrer à nouveau
// remplace la version actuelle, dont les différences viennent d'être affichées.
function conflictText(x) {
  const now = x.data.actuelle, diff = now ? changes(editBase, now).map(changeText).join(" ; ") : "";
  editBase = now; $("reload").hidden = !now; load();
  return x.message + (diff ? " Changements : " + diff + "." : "") + " Ta saisie est conservée. Clique à nouveau sur Enregistrer pour " + (now ? "remplacer cette version, ou recharge-la." : "recréer la release.");
}

// Confirmation en deux clics : le premier arme le bouton pendant 3 s.
let pending = null;
function armed(b, label, initial) {
  if (pending === b) { pending = null; return true; }
  pending = b; b.textContent = label;
  setTimeout(() => { if (pending === b) { pending = null; b.textContent = initial; } }, 3000);
  return false;
}
// Crée une release prod identique (version du produit et composants) à la release donnée (dev, staging ou autre).
const sameContent = (a, b) => a.version === b.version && JSON.stringify(Object.entries(a.composants || {}).sort()) === JSON.stringify(Object.entries(b.composants || {}).sort());
async function promote(r, b) {
  const cur = rels.find(x => x.statut === "prod");
  if (cur && sameContent(cur, r)) { b.textContent = promoteLabel(); return toast("Déjà en " + envLabel("prod") + " : la release " + cur.release + " a le même contenu."); }
  const num = nextNum("prod");
  b.disabled = true; // évite une double création pendant la requête
  const p = { release: num, version: r.version, date: today(), statut: "prod", composants: { ...r.composants }, notes: "Mise en prod de la release " + r.release + "." };
  try { await api("PUT", "/api/releases/" + encodeURIComponent(num), { ...p, create: true }); await load(); toast("Release " + num + " créée en " + envLabel("prod") + " depuis " + r.release); offerNotify(num); }
  catch (x) { if (x.status === 401) setAuth(false); toast(x.message); b.disabled = false; b.textContent = promoteLabel(); }
}
async function act(e) {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  if (b.dataset.a === "note") return openNote(b.dataset.c, b.dataset.v);
  const r = rels.find(x => x.release === b.dataset.id); if (!r) return;
  const a = b.dataset.a;
  if (a === "notify") return openSend(r.release, false);
  if (a === "promote") { if (armed(b, "Confirmer : " + promoteLabel().toLowerCase(), promoteLabel())) await promote(r, b); return; }
  if (a === "journal") return openJournal(r.release);
  if (a === "copy") { toast(await copyText(yaml(r)) ? "YAML copié" : "Copie impossible depuis ce navigateur"); }
  if (a === "edit") { fillForm(r, false); $("f").scrollIntoView({ behavior: "smooth", block: "start" }); }
  if (a === "dup") { fillForm(r, true); dirty = true; $("crows").innerHTML = ""; Object.entries(r.composants || {}).forEach(([k, v]) => crow(k, v)); $("f").scrollIntoView({ behavior: "smooth", block: "start" }); }
  if (a === "del") {
    if (!armed(b, "Confirmer la suppression", "Supprimer")) return;
    try { await api("DELETE", "/api/releases/" + encodeURIComponent(r.release) + "?base=" + encodeURIComponent(b.dataset.maj)); await load(); toast("Release " + r.release + " supprimée"); }
    catch (x) { if (x.status === 401) setAuth(false); else if (x.status === 409) await load(); toast(x.message); }
  }
}

// ---------- chargement ----------
async function load() {
  try {
    const [r, n, st] = await Promise.all([api("GET", "/api/releases"), api("GET", "/api/patchnotes").catch(() => null), api("GET", "/api/settings").catch(() => null)]);
    rels = r;
    // Réglages modifiés par quelqu'un d'autre : appliqués au prochain rafraîchissement.
    if (st && JSON.stringify(st) !== JSON.stringify(S)) applySettings(st);
    if (n) noteIdx = new Set(n.map(x => nk(x.composant, x.version)));
    // Pendant une confirmation en deux clics, on ne redessine pas la liste (le bouton armé serait remplacé).
    loaded = true; if (!pending) render();
    if (!editing && !dirty) blank();
  } catch {
    if (!loaded) { $("prodMeta").textContent = "Serveur injoignable."; $("list").innerHTML = '<div class="empty">Impossible de charger les releases.</div>'; }
  }
}

$("fst2").addEventListener("change", () => {
  if (editing) return;
  const s = $("fst2").value, src = sorted().find(r => r.statut === s);
  $("fnum").value = nextNum(s);
  if (!src) { $("sthint").textContent = "Aucune release au statut " + envLabel(s) + " dans l'historique : valeurs inchangées."; return; }
  $("fver").value = src.version || ""; $("crows").innerHTML = "";
  Object.entries(src.composants || {}).forEach(([k, v]) => crow(k, v));
  $("sthint").textContent = "Versions chargées depuis la release " + src.release + " (" + envLabel(s) + "). " + prodHint();
});
$("f").addEventListener("input", () => { dirty = true; forceSame = false; });
$("f").addEventListener("submit", save);
$("addc").onclick = () => crow();
$("reset").onclick = () => { dirty = false; blank(); };
$("reload").onclick = () => { if (editBase) fillForm(editBase, false); };
$("list").addEventListener("click", act);

// ---------- journal des modifications ----------
const ACTIONS = { creation: "Création", modification: "Modification", retrait: "Retrait", suppression: "Suppression" };
// Différences entre deux états d'une release : [{ champ, de, a }], null si absent.
function changes(avant, apres) {
  const flat = r => r ? [["version " + S.produit, r.version], ["date", fmtDate(r.date)], ["statut", envLabel(r.statut)], ...Object.entries(r.composants || {}).map(([k, v]) => ["composant " + k, v]), ["notes", r.notes]] : [];
  const de = new Map(flat(avant)), a = new Map(flat(apres));
  return [...new Set([...de.keys(), ...a.keys()])].map(champ => ({ champ, de: de.get(champ) || null, a: a.get(champ) || null })).filter(c => c.de !== c.a);
}
const changeText = c => c.champ + " : " + (c.de && c.a ? c.de + " → " + c.a : c.a ? "ajout de « " + c.a + " »" : "retrait de « " + c.de + " »");
// Création et suppression : contenu complet (utile pour ressaisir une release supprimée) ; sinon, les différences.
function journalDetail(e) {
  if (!e.avant || !e.apres) return changes(null, e.avant || e.apres).map(c => c.champ.replace(/^composant /, "") + " : " + c.a).join("\n");
  return changes(e.avant, e.apres).map(changeText).join("\n") || "Aucun changement de contenu";
}
let jrnRel = null;
async function openJournal(release) {
  jrnRel = release;
  $("jrntitle").textContent = release ? "Journal de " + release : "Journal des modifications";
  $("jrnbody").innerHTML = '<p class="hint">Chargement…</p>'; $("jrnerr").textContent = "";
  if (!$("jrn").open) $("jrn").showModal();
  try {
    const j = await api("GET", "/api/journal" + (release ? "?release=" + encodeURIComponent(release) : ""));
    if (jrnRel !== release) return; // un autre journal a été ouvert entre-temps
    $("jrnbody").innerHTML = j.entrees.length ? `<table class="tbl"><thead><tr><th>Date</th><th>Action</th>${release ? "" : "<th>Release</th>"}<th>Détail</th></tr></thead><tbody>${j.entrees.map(e =>
      `<tr><td>${esc(new Date(e.date).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }))}</td><td>${esc(ACTIONS[e.action] || e.action)}${e.cause ? "<br>remplacée par " + esc(e.cause) : ""}</td>${release ? "" : '<td class="mono">' + esc(e.release) + "</td>"}<td class="jd">${esc(journalDetail(e))}</td></tr>`).join("")}</tbody></table>${j.total > j.entrees.length ? '<p class="hint">' + j.entrees.length + " entrées les plus récentes sur " + j.total + ".</p>" : ""}`
      : '<p class="hint">Aucune modification enregistrée.</p>';
  } catch (x) {
    $("jrnbody").innerHTML = "";
    if (x.status === 401) { $("jrn").close(); setAuth(false); $("lerr").textContent = "Session expirée : reconnecte-toi."; } else $("jrnerr").textContent = x.message;
  }
}
$("openjrn").onclick = () => openJournal(null);
$("jrnclose").onclick = () => $("jrn").close();
$("jrn").addEventListener("click", e => { if (e.target === $("jrn")) $("jrn").close(); });

// ---------- patchnotes ----------
let noteCur = null;
async function openNote(c, v) {
  noteCur = { c, v };
  const has = noteIdx.has(nk(c, v));
  $("pntitle").textContent = c + " " + v;
  $("pnmeta").textContent = ""; $("pnerr").textContent = "";
  $("pnacts").hidden = !authed; $("pndel").hidden = !has; $("pndel").textContent = "Supprimer la patchnote";
  $("pnup").textContent = has ? "Remplacer par un fichier .md" : "Importer un fichier .md";
  $("pnbody").innerHTML = has ? '<p class="hint">Chargement…</p>'
    : '<p class="hint">Aucune patchnote pour cette version.' + (authed ? " Importe un fichier Markdown (.md) : elle s'affichera dans toutes les releases qui contiennent " + esc(c + " " + v) + "." : "") + "</p>";
  if (!$("pn").open) $("pn").showModal();
  if (!has) return;
  try {
    const n = await api("GET", pnUrl(c, v));
    if (!noteCur || noteCur.c !== c || noteCur.v !== v) return; // une autre patchnote a été ouverte entre-temps
    $("pnbody").innerHTML = md(n.markdown); // md() échappe tout le texte saisi
    $("pnmeta").textContent = "Mise à jour le " + fmtDate(String(n.maj).slice(0, 10));
  } catch (x) { $("pnbody").innerHTML = '<p class="err">' + esc(x.message) + "</p>"; }
}
async function noteChanged(msg) { const { c, v } = noteCur; await load(); await openNote(c, v); toast(msg); }
function noteFail(x) { if (x.status === 401) { setAuth(false); $("pnacts").hidden = true; } $("pnerr").textContent = x.message; }
$("pnup").onclick = () => $("pnfile").click();
$("pnfile").onchange = async () => {
  const f = $("pnfile").files[0]; $("pnfile").value = "";
  if (!f || !noteCur) return;
  if (!/\.(md|markdown|txt)$/i.test(f.name)) { $("pnerr").textContent = "Fichier Markdown attendu (.md)."; return; }
  if (f.size > 200 * 1024) { $("pnerr").textContent = "Fichier trop volumineux (200 Ko max)."; return; }
  $("pnup").disabled = true;
  try { await api("PUT", pnUrl(noteCur.c, noteCur.v), { markdown: await f.text() }); await noteChanged("Patchnote enregistrée"); }
  catch (x) { noteFail(x); }
  finally { $("pnup").disabled = false; }
};
$("pndel").onclick = async () => {
  const b = $("pndel");
  if (!noteCur || !armed(b, "Confirmer la suppression", "Supprimer la patchnote")) return;
  try { await api("DELETE", pnUrl(noteCur.c, noteCur.v)); await noteChanged("Patchnote supprimée"); }
  catch (x) { noteFail(x); }
};
$("pnclose").onclick = () => $("pn").close();
$("pn").addEventListener("click", e => { if (e.target === $("pn")) $("pn").close(); }); // clic sur le fond
// URL absolue de l'API publique de la prod (voir docs/prod-api.md), à coller dans un dashboard.
$("apiCopy").onclick = async () => toast(await copyText(location.origin + "/api/prod") ? "URL de l'API copiée" : "Copie impossible depuis ce navigateur");
$("prodChips").addEventListener("click", e => { const b = e.target.closest('button[data-a="note"]'); if (b) openNote(b.dataset.c, b.dataset.v); });
$("q").addEventListener("input", renderList);
$("fst").addEventListener("change", renderList);
$("lf").addEventListener("submit", async e => {
  e.preventDefault(); $("lerr").textContent = ""; $("lbtn").disabled = true;
  try { await api("POST", "/api/login", { password: $("pwd").value }); $("pwd").value = ""; setAuth(true); blank(); }
  catch (x) { $("lerr").textContent = x.message; }
  finally { $("lbtn").disabled = false; }
});
$("logout").onclick = async () => { try { await api("POST", "/api/logout"); } catch { /* ignore */ } setAuth(false); };

// ---------- réglages : application à l'interface ----------
// Couleur du texte posé sur la couleur principale (même calcul que onColor côté serveur).
function onColor(hex) {
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0737 ? "#ffffff" : "#1d2b3a";
}
// Options d'une liste de statuts : environnements configurés (dans l'ordre) puis « retirée ».
const statusOptions = () => [...S.environnements.map(e => [e.id, e.libelle]), [RETIREE, RETIREE]]
  .map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
function applySettings(st) {
  S = st;
  // Couleur validée par le serveur (#rrggbb) ; setProperty n'interprète de toute façon pas de CSS arbitraire.
  if (/^#[0-9a-f]{6}$/i.test(S.couleur)) {
    document.documentElement.style.setProperty("--blue", S.couleur);
    document.documentElement.style.setProperty("--on", onColor(S.couleur));
  }
  const nom = S.produit;
  document.title = ("Releases " + nom).trim();
  $("htitle").textContent = ("Releases " + nom).trim();
  $("hsub").textContent = "La version " + nom + " suit les apports ; la release fige la version exacte de chaque composant.";
  $("fverlab").textContent = "Version " + nom;
  $("fver").placeholder = S.numerotation.version || "1.0.0";
  const logo = $("logo");
  if (S.logo) { logo.src = S.logo; logo.alt = "Logo " + nom; logo.hidden = false; } else { logo.removeAttribute("src"); logo.hidden = true; }
  const f1 = $("fst").value, f2 = $("fst2").value;
  $("fst").innerHTML = '<option value="">Tous statuts</option>' + statusOptions();
  $("fst2").innerHTML = statusOptions();
  $("fst").value = [...$("fst").options].some(o => o.value === f1) ? f1 : "";
  $("fst2").value = [...$("fst2").options].some(o => o.value === f2) ? f2 : "dev";
  $("numhint").textContent = "Suggestion : " + S.environnements.map(e => tplShape(S.numerotation.release, e.suffixe) + " (" + e.libelle + ")").join(", ")
    + ". Compteur séparé par environnement. Une nouvelle release à chaque changement de composant.";
  $("fnum").placeholder = nextNum("dev");
  if (loaded && !pending) render();
}
$("logo").addEventListener("error", () => { $("logo").hidden = true; }); // URL injoignable ou bloquée : pas d'image cassée

// ---------- fenêtre Paramètres ----------
let setEnvs = []; // copie de travail : [{ id, libelle, suffixe, existing }]
function renderEnvs() {
  const last = setEnvs.length - 1;
  $("senvs").innerHTML = setEnvs.map((e, i) => {
    const req = e.existing && ENV_REQUIS.includes(e.id);
    return `<div class="erow" data-i="${i}">
      <input class="in mono eid" aria-label="Identifiant" value="${esc(e.id)}" maxlength="30" placeholder="recette"${e.existing ? " readonly title=\"Identifiant stable : il ne change pas\"" : ""}>
      <input class="in elib" aria-label="Libellé" value="${esc(e.libelle)}" maxlength="40" placeholder="Recette">
      <input class="in mono esuf" aria-label="Suffixe" value="${esc(e.suffixe)}" maxlength="20" placeholder="(aucun)">
      <button type="button" data-e="up" aria-label="Monter"${i === 0 ? " disabled" : ""}>↑</button>
      <button type="button" data-e="down" aria-label="Descendre"${i === last ? " disabled" : ""}>↓</button>
      <button type="button" data-e="del" aria-label="Supprimer"${req ? ' disabled title="Environnement obligatoire"' : ""}>×</button></div>`;
  }).join("");
  tplPreview();
}
function tplPreview() {
  const tpl = $("stpl").value;
  if (tpl.split("{N}").length !== 2) { $("stplprev").textContent = "Le gabarit doit contenir {N} exactement une fois."; return; }
  $("stplprev").textContent = "Prochains numéros suggérés : " + setEnvs.map(e => suggest(tpl, e.suffixe) + " (" + (e.libelle || e.id) + ")").join(", ") + ".";
}
function logoPreview() {
  const v = $("slogo").value.trim(), img = $("slogoprev");
  if (/^(https:\/\/|\/(?!\/))/.test(v)) { img.src = v; img.hidden = false; } else { img.removeAttribute("src"); img.hidden = true; }
}
function openSettings() {
  $("sprod").value = S.produit; $("scomp").value = S.composants.join("\n");
  $("scol").value = S.couleur; $("scoltxt").textContent = S.couleur;
  $("slogo").value = S.logo; logoPreview();
  $("stpl").value = S.numerotation.release; $("sver").value = S.numerotation.version;
  setEnvs = S.environnements.map(e => ({ ...e, existing: true }));
  renderEnvs(); $("serr").textContent = "";
  $("set").showModal();
}
function settingsFail(x) {
  if (x.status === 401) { setAuth(false); $("set").close(); $("lerr").textContent = "Session expirée : reconnecte-toi."; return; }
  $("serr").textContent = x.message;
}
$("openset").onclick = openSettings;
$("setclose").onclick = $("scancel").onclick = () => $("set").close();
$("scol").addEventListener("input", () => { $("scoltxt").textContent = $("scol").value; });
$("slogo").addEventListener("input", logoPreview);
$("slogoprev").addEventListener("error", () => { $("slogoprev").hidden = true; });
$("stpl").addEventListener("input", tplPreview);
$("senvs").addEventListener("input", e => {
  const row = e.target.closest(".erow"); if (!row) return;
  const x = setEnvs[+row.dataset.i];
  x.id = row.querySelector(".eid").value.trim(); x.libelle = row.querySelector(".elib").value; x.suffixe = row.querySelector(".esuf").value.trim();
  tplPreview();
});
$("senvs").addEventListener("click", e => {
  const b = e.target.closest("button[data-e]"); if (!b) return;
  const i = +b.closest(".erow").dataset.i, x = setEnvs[i];
  if (b.dataset.e === "up" && i > 0) [setEnvs[i - 1], setEnvs[i]] = [setEnvs[i], setEnvs[i - 1]];
  if (b.dataset.e === "down" && i < setEnvs.length - 1) [setEnvs[i + 1], setEnvs[i]] = [setEnvs[i], setEnvs[i + 1]];
  if (b.dataset.e === "del") {
    // Vérification anticipée (le serveur refuse de toute façon) : un environnement utilisé ne peut pas disparaître.
    const n = x.existing ? rels.filter(r => r.statut === x.id).length : 0;
    if (n) { $("serr").textContent = "Impossible de supprimer « " + x.libelle + " » : " + n + " release" + (n > 1 ? "s l'utilisent" : " l'utilise") + " encore."; return; }
    setEnvs.splice(i, 1);
  }
  renderEnvs();
});
$("saddenv").onclick = () => { setEnvs.push({ id: "", libelle: "", suffixe: "", existing: false }); renderEnvs(); $("senvs").lastElementChild.querySelector(".eid").focus(); };
$("sf").addEventListener("submit", async e => {
  e.preventDefault();
  const body = {
    produit: $("sprod").value.trim(),
    composants: $("scomp").value.split(/\r?\n/).map(x => x.trim()).filter(Boolean),
    couleur: $("scol").value, logo: $("slogo").value.trim(),
    numerotation: { release: $("stpl").value.trim(), version: $("sver").value.trim() },
    environnements: setEnvs.map(({ id, libelle, suffixe }) => ({ id, libelle, suffixe })),
  };
  if (!body.produit) { $("serr").textContent = "Indique le nom du produit."; return; }
  $("ssave").disabled = true; $("serr").textContent = "";
  try {
    applySettings(await api("PUT", "/api/settings", body));
    $("set").close();
    if (!editing && !dirty) blank();
    toast("Paramètres enregistrés");
  } catch (x) { settingsFail(x); }
  finally { $("ssave").disabled = false; }
});
// Logo importé : enregistré tout de suite (PUT /api/logo), indépendamment du bouton Enregistrer.
$("slogoup").onclick = () => $("slogofile").click();
$("slogofile").onchange = async () => {
  const f = $("slogofile").files[0]; $("slogofile").value = "";
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { $("serr").textContent = "Image PNG, JPEG ou WebP attendue (SVG refusé)."; return; }
  if (f.size > 200 * 1024) { $("serr").textContent = "Image trop volumineuse (200 Ko max)."; return; }
  $("slogoup").disabled = true; $("serr").textContent = "";
  try {
    const data = await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = ko; fr.readAsDataURL(f); });
    const st = await api("PUT", "/api/logo", { data });
    applySettings(st); $("slogo").value = st.logo; logoPreview(); toast("Logo importé");
  } catch (x) { settingsFail(x); }
  finally { $("slogoup").disabled = false; }
};
$("slogodel").onclick = async () => {
  // Image importée : supprimée sur le serveur ; URL : simplement effacée (prise en compte à l'enregistrement).
  if (S.logo.startsWith("/api/logo") && $("slogo").value.trim() === S.logo) {
    try { applySettings(await api("DELETE", "/api/logo")); toast("Logo retiré"); } catch (x) { return settingsFail(x); }
  }
  $("slogo").value = ""; logoPreview();
};

// ---------- notifications (listes de destinataires, envoi confirmé) ----------
// Réservé aux personnes connectées : les listes contiennent des adresses de clients et des URL de webhook (secrets).
const TYPES = [["email", "E-mail"], ["webhook", "Webhook"], ["teams", "Teams"], ["slack", "Slack"]];
const typeLabel = t => (TYPES.find(x => x[0] === t) || [t, t])[1];
// URL de webhook masquée à l'affichage (même règle que le serveur) : origine, début du chemin, 4 derniers caractères.
function maskUrl(v) {
  try { const u = new URL(v), rest = u.pathname + u.search; return u.origin + (rest.length > 14 ? rest.slice(0, 8) + "…" + rest.slice(-4) : "/…"); } catch { return "…"; }
}
const maskDest = d => d.type === "email" ? d.valeur : maskUrl(d.valeur);
let NT = null; // { listes, historique, email, lienPublic }
async function loadNotif() { NT = await api("GET", "/api/notifications"); return NT; }
function notifFail(x, errId) {
  if (x.status === 401) { setAuth(false); $("ntf").close(); $("snd").close(); $("lerr").textContent = "Session expirée : reconnecte-toi."; return; }
  $(errId).textContent = x.message;
}
const fmtStamp = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }); };
const summary = l => {
  const n = {}; for (const d of l.destinataires) n[d.type] = (n[d.type] || 0) + 1;
  return TYPES.filter(([t]) => n[t]).map(([t, lab]) => n[t] + " " + (t === "email" ? "e-mail" + (n[t] > 1 ? "s" : "") : lab)).join(", ") || "aucun destinataire";
};
// Tableau des résultats d'envoi (un par destinataire).
const resultsTable = rs => `<table class="tbl"><thead><tr><th>Résultat</th><th>Canal</th><th>Destinataire</th><th>Détail</th></tr></thead><tbody>${rs.map(r =>
  `<tr><td class="${r.ok ? "ok" : "ko"}">${r.ok ? "Envoyé" : "Échec"}</td><td>${esc(typeLabel(r.type))}</td><td>${esc(r.libelle ? r.libelle + " · " : "")}<span class="mono">${esc(r.destinataire)}</span>${r.listes && r.listes.length ? '<br><span class="hint">' + esc(r.listes.join(", ")) + "</span>" : ""}</td><td>${esc(r.message)}</td></tr>`).join("")}</tbody></table>`;

// --- fenêtre Notifications : gestion des listes ---
let ntfEdit = null; // { id|null, rows: [{ type, valeur, libelle, saved }] }
function renderNtf() {
  $("ntfsmtp").textContent = NT.email ? "Envoi d'e-mails : configuré sur le serveur." : "Envoi d'e-mails : non configuré (variables SMTP_* du serveur). Webhooks, Teams et Slack fonctionnent sans.";
  $("ntflists").innerHTML = NT.listes.length ? NT.listes.map(l => `<div class="ncard"><b>${esc(l.nom)}</b><p class="hint">${esc(summary(l))}</p>
    <div class="acts"><button type="button" data-l="edit" data-id="${esc(l.id)}">Modifier</button><button type="button" data-l="del" data-id="${esc(l.id)}">Supprimer</button></div></div>`).join("")
    : '<div class="empty" style="margin-bottom:10px">Aucune liste pour l\'instant.</div>';
  $("ntfhist").innerHTML = NT.historique.length ? `<table class="tbl"><thead><tr><th>Date</th><th>Release</th><th>Listes</th><th>Envoyés</th><th>Échecs</th></tr></thead><tbody>${NT.historique.slice(0, 15).map(h =>
    `<tr><td>${esc(fmtStamp(h.date))}</td><td class="mono">${esc(h.release)}</td><td>${esc((h.listes || []).join(", "))}</td><td>${esc(h.succes)}</td><td class="${h.echecs ? "ko" : ""}">${esc(h.echecs)}</td></tr>`).join("")}</tbody></table>`
    : '<p class="hint">Aucun envoi pour l\'instant.</p>';
}
function renderRows() {
  $("ntfrows").innerHTML = ntfEdit.rows.map((d, i) => {
    const locked = d.saved && d.type !== "email"; // URL secrète : affichée masquée, non modifiable
    return `<div class="drow" data-i="${i}">
      <select class="in dt" aria-label="Type"${locked ? " disabled" : ""}>${TYPES.map(([t, lab]) => `<option value="${t}"${t === d.type ? " selected" : ""}>${esc(lab)}</option>`).join("")}</select>
      <input class="in mono dv" aria-label="Adresse ou URL" maxlength="2048" value="${esc(locked ? maskUrl(d.valeur) : d.valeur)}" placeholder="${d.type === "email" ? "prenom.nom@example.com" : "https://…"}"${locked ? " readonly" : ""}>
      <input class="in dl" aria-label="Libellé" maxlength="60" value="${esc(d.libelle)}" placeholder="Libellé (facultatif)">
      <button type="button" data-r="test" title="Envoyer un message de test à ce destinataire">Tester</button>
      <button type="button" data-r="del" aria-label="Retirer ce destinataire">×</button></div>`;
  }).join("") || '<p class="hint">Aucun destinataire.</p>';
}
function editList(l) {
  ntfEdit = { id: l ? l.id : null, rows: l ? l.destinataires.map(d => ({ ...d, saved: true })) : [{ type: "email", valeur: "", libelle: "", saved: false }] };
  $("ntfedtitle").textContent = l ? "Modifier « " + l.nom + " »" : "Nouvelle liste";
  $("ntfname").value = l ? l.nom : ""; $("ntferr").textContent = "";
  $("ntfedit").hidden = false; $("ntfadd").hidden = true;
  renderRows(); $("ntfname").focus();
}
function closeEdit() { ntfEdit = null; $("ntfedit").hidden = true; $("ntfadd").hidden = false; }
async function openNtf() {
  closeEdit();
  try { await loadNotif(); } catch (x) { return notifFail(x, "lerr"); }
  renderNtf(); $("ntf").showModal();
}
$("openntf").onclick = openNtf;
$("ntfclose").onclick = () => $("ntf").close();
$("ntfadd").onclick = () => editList(null);
$("ntfcancel").onclick = closeEdit;
$("ntfaddrow").onclick = () => { ntfEdit.rows.push({ type: "email", valeur: "", libelle: "", saved: false }); renderRows(); $("ntfrows").lastElementChild.querySelector(".dv").focus(); };
$("ntfrows").addEventListener("input", e => {
  const row = e.target.closest(".drow"); if (!row) return;
  const d = ntfEdit.rows[+row.dataset.i];
  if (e.target.classList.contains("dl")) d.libelle = e.target.value;
  if (e.target.classList.contains("dv") && !e.target.readOnly) d.valeur = e.target.value;
});
$("ntfrows").addEventListener("change", e => {
  if (!e.target.classList.contains("dt")) return;
  const d = ntfEdit.rows[+e.target.closest(".drow").dataset.i];
  d.type = e.target.value; renderRows();
});
$("ntfrows").addEventListener("click", async e => {
  const b = e.target.closest("button[data-r]"); if (!b) return;
  const i = +b.closest(".drow").dataset.i, d = ntfEdit.rows[i];
  if (b.dataset.r === "del") { ntfEdit.rows.splice(i, 1); renderRows(); return; }
  if (!d.valeur.trim()) { $("ntferr").textContent = "Indique d'abord l'adresse ou l'URL."; return; }
  b.disabled = true; b.textContent = "Envoi…"; $("ntferr").textContent = "";
  try {
    const r = await api("POST", "/api/notifications/tester", { type: d.type, valeur: d.valeur.trim(), libelle: d.libelle.trim() });
    $("ntferr").textContent = (r.ok ? "Test envoyé à " : "Échec du test pour ") + maskDest({ type: d.type, valeur: d.valeur.trim() }) + " : " + r.message;
    if (r.ok) toast("Message de test envoyé");
  } catch (x) { notifFail(x, "ntferr"); }
  finally { b.disabled = false; b.textContent = "Tester"; }
});
$("ntfedit").addEventListener("submit", async e => {
  e.preventDefault();
  const nom = $("ntfname").value.trim();
  if (!nom) { $("ntferr").textContent = "Indique le nom de la liste."; return; }
  const destinataires = ntfEdit.rows.filter(d => d.valeur.trim()).map(d => ({ type: d.type, valeur: d.valeur.trim(), libelle: d.libelle.trim() }));
  $("ntfsave").disabled = true; $("ntferr").textContent = "";
  try {
    if (ntfEdit.id) await api("PUT", "/api/notifications/listes/" + encodeURIComponent(ntfEdit.id), { nom, destinataires });
    else await api("POST", "/api/notifications/listes", { nom, destinataires });
    closeEdit(); await loadNotif(); renderNtf(); toast("Liste « " + nom + " » enregistrée");
  } catch (x) { notifFail(x, "ntferr"); }
  finally { $("ntfsave").disabled = false; }
});
$("ntflists").addEventListener("click", async e => {
  const b = e.target.closest("button[data-l]"); if (!b) return;
  const l = NT.listes.find(x => x.id === b.dataset.id); if (!l) return;
  if (b.dataset.l === "edit") return editList(l);
  if (!armed(b, "Confirmer la suppression", "Supprimer")) return;
  try { await api("DELETE", "/api/notifications/listes/" + encodeURIComponent(l.id)); if (ntfEdit && ntfEdit.id === l.id) closeEdit(); await loadNotif(); renderNtf(); toast("Liste « " + l.nom + " » supprimée"); }
  catch (x) { notifFail(x, "ntferr"); }
});

// --- fenêtre Notifier : choix des listes, aperçu, envoi confirmé ---
let sndRel = null, sndHtml = "";
// Après un passage en prod : la fenêtre ne s'ouvre que s'il existe au moins une liste.
async function offerNotify(release) {
  try { await loadNotif(); } catch { return; }
  if (NT.listes.length) openSend(release, true);
}
async function openSend(release, afterPromote) {
  const r = rels.find(x => x.release === release); if (!r) return;
  try { if (!afterPromote || !NT) await loadNotif(); } catch (x) { return notifFail(x, "lerr"); }
  sndRel = release; sndHtml = "";
  $("sndintro").textContent = (afterPromote ? "La release " + release + " est maintenant en " + envLabel("prod") + ". " : "Release " + release + " (" + (S.produit + " " + r.version).trim() + "). ")
    + "Choisis les listes à prévenir, vérifie le message, puis confirme l'envoi. Rien ne part sans confirmation.";
  $("sndchoose").hidden = false; $("sndres").hidden = true; $("sndres").innerHTML = ""; $("snderr").textContent = "";
  $("sndlists").innerHTML = NT.listes.length ? NT.listes.map(l => `<label class="chk"><input type="checkbox" value="${esc(l.id)}"${l.destinataires.length ? "" : " disabled"}> <span><b>${esc(l.nom)}</b> <span class="hint">${esc(summary(l))}</span></span></label>`).join("")
    : '<p class="hint">Aucune liste de destinataires : crée-en dans la fenêtre Notifications.</p>';
  $("sndwarn").textContent = NT.email ? "" : "L'envoi d'e-mails n'est pas configuré sur le serveur : les adresses e-mail seront en échec.";
  $("sndgo").hidden = false; $("sndgo").disabled = true; $("sndgo").textContent = "Envoyer";
  $("sndnone").textContent = "Ne notifier personne";
  $("sndsubj").textContent = ""; $("sndpre").textContent = "Chargement de l'aperçu…"; previewTab(false);
  if (!$("snd").open) $("snd").showModal();
  try {
    const p = await api("POST", "/api/notifications/apercu", { release });
    if (sndRel !== release) return;
    $("sndsubj").textContent = p.sujet; $("sndpre").textContent = p.texte; sndHtml = p.html;
  } catch (x) { notifFail(x, "snderr"); $("sndpre").textContent = ""; }
}
function previewTab(html) {
  $("sndtabtxt").setAttribute("aria-pressed", String(!html)); $("sndtabhtml").setAttribute("aria-pressed", String(html));
  $("sndpre").hidden = html; $("sndframe").hidden = !html;
  // iframe sandbox="" sans allow-scripts : le HTML (déjà échappé par le serveur) ne peut rien exécuter.
  if (html) $("sndframe").srcdoc = sndHtml;
}
const checkedLists = () => [...$("sndlists").querySelectorAll("input:checked")].map(i => i.value);
$("sndlists").addEventListener("change", () => { $("sndgo").disabled = !checkedLists().length; if (pending === $("sndgo")) pending = null; $("sndgo").textContent = "Envoyer"; });
$("sndtabtxt").onclick = () => previewTab(false);
$("sndtabhtml").onclick = () => previewTab(true);
$("sndclose").onclick = $("sndnone").onclick = () => $("snd").close();
$("sndgo").onclick = async () => {
  const ids = checkedLists(); if (!ids.length) return;
  const n = NT.listes.filter(l => ids.includes(l.id)).reduce((a, l) => a + l.destinataires.length, 0);
  // Confirmation en deux clics, comme les autres actions irréversibles.
  if (!armed($("sndgo"), "Confirmer l'envoi (" + n + " destinataire" + (n > 1 ? "s" : "") + ")", "Envoyer")) return;
  $("sndgo").disabled = true; $("sndgo").textContent = "Envoi en cours…"; $("snderr").textContent = "";
  try {
    const r = await api("POST", "/api/notifications/envoyer", { release: sndRel, listes: ids });
    $("sndchoose").hidden = true; $("sndres").hidden = false;
    $("sndres").innerHTML = `<p><b>${esc(r.succes)}</b> envoi${r.succes > 1 ? "s" : ""} réussi${r.succes > 1 ? "s" : ""}, <b class="${r.echecs ? "ko" : ""}">${esc(r.echecs)}</b> échec${r.echecs > 1 ? "s" : ""}.${r.echecs ? " Corrige le destinataire puis renvoie avec le bouton « Notifier… » de la release." : ""}</p>` + resultsTable(r.resultats);
    $("sndgo").hidden = true; $("sndnone").textContent = "Fermer";
    toast(r.echecs ? "Envoi terminé avec " + r.echecs + " échec" + (r.echecs > 1 ? "s" : "") : "Notifications envoyées");
  } catch (x) { notifFail(x, "snderr"); $("sndgo").disabled = false; $("sndgo").textContent = "Envoyer"; }
};

(async () => {
  try { applySettings(await api("GET", "/api/settings")); } catch { applySettings(S); }
  try { const me = await api("GET", "/api/me"); setAuth(!!me.authenticated); } catch { setAuth(false); }
  await load();
  setInterval(load, 30000);
})();
}
