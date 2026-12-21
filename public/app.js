"use strict";
{
const $ = id => document.getElementById(id);
// Langue de l'interface : choix mémorisé dans ce navigateur, sinon langue du navigateur (voir i18n.js).
let lang = I18N.pickLang((navigator.languages || [navigator.language]).join(","));
try { const l = localStorage.getItem("shiplog_lang"); if (I18N.LANGS.includes(l)) lang = l; } catch { /* stockage bloqué */ }
const tr = (key, ...args) => I18N.trIn(lang, key, ...args);
const trn = (n, un, plusieurs, ...args) => I18N.trnIn(lang, n, un, plusieurs, ...args);
// Réglages du produit (GET /api/settings) : nom, composants par défaut, couleur, logo, numérotation, environnements.
// Repli minimal si le serveur ne répond pas ; jamais de nom de produit en dur.
let S = {
  produit: "", composants: [], couleur: "#2563eb", logo: "", langue: "fr",
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "" },
  environnements: [{ id: "dev", libelle: "dev", suffixe: "-dev" }, { id: "prod", libelle: "prod", suffixe: "" }],
};
const RETIREE = "retirée"; // statut spécial : ancienne prod, hors environnements configurés
const ENV_REQUIS = ["dev", "prod"];
const envLabel = id => id === RETIREE ? tr("retirée") : (S.environnements.find(e => e.id === id) || { libelle: id }).libelle;
const promoteLabel = () => tr("Mettre en {0}", envLabel("prod"));
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
let rels = [], editing = null, editBase = null /* release telle qu'à l'ouverture du formulaire */, dirty = false, me = null /* compte connecté : { identifiant, nom, role } */, authed = false, loaded = false, forceSame = false;
// Patchnotes existantes, une par composant et version (le contenu est chargé à l'ouverture).
let noteIdx = new Set();
const nk = (c, v) => c + "\n" + v;
const pnUrl = (c, v) => "/api/patchnotes/" + encodeURIComponent(c) + "/" + encodeURIComponent(v);

// ---------- API ----------
async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: { "Accept-Language": lang, ...(body ? { "Content-Type": "application/json" } : {}) }, // erreurs du serveur dans la même langue
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data = null;
  try { data = await res.json(); } catch { /* corps vide */ }
  if (!res.ok) { const e = new Error((data && data.error) || tr("Erreur {0}", res.status)); e.status = res.status; e.data = data; throw e; }
  return data;
}

// ---------- utilitaires ----------
const today = () => { const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const fmtDate = s => I18N.fmtDate(lang, s);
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
  $("prodNum").textContent = p ? (S.produit + " " + (p.version || "?")).trim() : tr("Aucune");
  $("prodRel").textContent = p ? tr("Release {0}", p.release) : "";
  $("prodMeta").textContent = p ? tr("Depuis le {0}", fmtDate(p.date)) : rels.length ? tr("Aucune release au statut prod.") : tr("Aucune release saisie pour l'instant.");
  $("prodChips").innerHTML = p ? Object.entries(p.composants || {}).map(([k, v]) => {
    const inner = `${esc(k)} <b class="mono">${esc(v)}</b>`;
    return noteIdx.has(nk(k, v)) || authed ? noteBtn("chip", k, v, inner, "") : `<span class="chip">${inner}</span>`;
  }).join("") : "";
}
// Étiquette de composant cliquable : affiche la patchnote, ou propose d'en importer une si on est connecté.
function noteBtn(cls, k, v, inner, tip) {
  const has = noteIdx.has(nk(k, v));
  const title = [tip, has ? tr("Cliquer pour lire la patchnote") : tr("Cliquer pour importer une patchnote")].filter(Boolean).join(" · ");
  return `<button type="button" class="${cls}${has ? " hasnote" : ""}" data-a="note" data-c="${esc(k)}" data-v="${esc(v)}" title="${esc(title)}">${inner}${has ? `<span class="pn" aria-label="${esc(tr("patchnote disponible"))}">note</span>` : ""}</button>`;
}
function renderList() {
  const q = $("q").value.trim().toLowerCase(), fs = $("fst").value, all = sorted();
  // Recherche hors champ technique « maj » (sinon « 2026 » ou « 10: » trouvent toutes les releases).
  const vis = all.filter(r => (!fs || r.statut === fs) && (!q || JSON.stringify({ ...r, maj: undefined }).toLowerCase().includes(q)));
  if (!rels.length) { $("list").innerHTML = `<div class="empty">${esc(tr("Aucune release pour l'instant."))}</div>`; return; }
  if (!vis.length) { $("list").innerHTML = `<div class="empty">${esc(tr("Aucune release ne correspond au filtre."))}</div>`; return; }
  $("list").innerHTML = vis.map(r => {
    const prev = prevSameEnv(all, r), pc = prev ? prev.composants || {} : null;
    const comps = Object.entries(r.composants || {}).map(([k, v]) => {
      const chg = pc && pc[k] !== v, tip = chg ? tr("Avant : {0}", pc[k] ?? tr("absent")) : "";
      const inner = `<span>${esc(k)}</span><span class="v">${esc(v)}</span>`;
      if (noteIdx.has(nk(k, v)) || authed) return noteBtn("comp" + (chg ? " chg" : ""), k, v, inner, tip);
      return `<div class="comp${chg ? " chg" : ""}" title="${esc(tip)}">${inner}</div>`;
    }).join("");
    const id = esc(r.release);
    // « Mettre en prod » depuis tout environnement autre que prod (dev, staging ou environnement personnalisé).
    const promote = authed && r.statut !== "prod" && r.statut !== RETIREE ? `<button class="btn" data-a="promote" data-id="${id}">${esc(promoteLabel())}</button>` : "";
    // « Notifier… » : (re)prévenir les listes pour la release en prod (par exemple après un envoi en échec).
    const notif = authed && r.statut === "prod" ? `<button data-a="notify" data-id="${id}">${esc(tr("Notifier…"))}</button>` : "";
    const edit = authed ? `${promote}${notif}<button data-a="edit" data-id="${id}">${esc(tr("Modifier"))}</button><button data-a="dup" data-id="${id}">${esc(tr("Partir de celle-ci"))}</button><button data-a="journal" data-id="${id}">${esc(tr("Journal"))}</button><button data-a="del" data-id="${id}" data-maj="${esc(r.maj)}">${esc(tr("Supprimer"))}</button>` : "";
    return `<article class="rel${r.statut === "prod" ? " isprod" : ""}"><div class="rhead"><span class="rnum">${esc((S.produit + " " + (r.version || "?")).trim())}</span>${prev && prev.version !== r.version ? `<span class="st up">${esc(tr("nouvelle version"))}</span>` : ""}<span class="mono">${id}</span><span class="st ${esc(r.statut)}">${esc(envLabel(r.statut))}</span><span class="date">${esc(fmtDate(r.date))}</span></div>
      <div class="comps">${comps}</div>${r.notes ? `<p class="notes">${esc(r.notes)}</p>` : ""}
      <div class="acts"><button data-a="copy" data-id="${id}">${esc(tr("Copier le YAML"))}</button>${edit}</div></article>`;
  }).join("");
}
function render() { renderProd(); renderList(); }
const isAdmin = () => !!me && me.role === "admin";
const roleLabel = r => r === "admin" ? tr("Administrateur") : tr("Éditeur");
const whoText = () => { $("who").textContent = me ? tr("Connecté : {0} ({1})", me.nom, roleLabel(me.role)) : ""; };
function setAuth(compte) {
  me = compte || null; authed = !!me;
  if (!me) { NT = null; /* listes (adresses, URL secrètes) oubliées à la déconnexion */ for (const d of ["cpt", "mdp"]) $(d).close(); }
  $("lf").hidden = authed; $("f").hidden = !authed;
  $("openset").hidden = $("opencpt").hidden = !isAdmin();
  whoText(); render();
}

// ---------- formulaire ----------
function crow(name = "", ver = "") {
  const d = document.createElement("div"); d.className = "crow";
  d.innerHTML = `<input class="in cn" aria-label="${esc(tr("Composant"))}" placeholder="${esc(tr("composant"))}" value="${esc(name)}"><input class="in mono cv" aria-label="${esc(tr("Version"))}" placeholder="1.0.0" value="${esc(ver)}"><button type="button" aria-label="${esc(tr("Retirer ce composant"))}">×</button>`;
  d.querySelector("button").onclick = () => { d.remove(); dirty = true; forceSame = false; };
  $("crows").appendChild(d);
}
const formTitle = () => { $("ftitle").textContent = editing ? tr("Modifier {0}", editing) : tr("Nouvelle release"); };
const statusHint = () => { $("sthint").textContent = tr("Choisir un statut charge les versions de la dernière release ayant ce statut.") + " " + prodHint(); };
function fillForm(r, asNew) {
  editing = asNew ? null : r.release; editBase = asNew ? null : r; $("reload").hidden = true;
  formTitle();
  $("fnum").value = asNew ? nextNum("dev") : r.release; $("fnum").disabled = !!editing;
  $("fdate").value = asNew ? today() : r.date; $("fver").value = r.version || "";
  $("fst2").value = asNew ? "dev" : r.statut; $("fnotes").value = asNew ? "" : (r.notes || "");
  $("crows").innerHTML = "";
  const c = r.composants || {}; const names = Object.keys(c).length ? Object.keys(c) : S.composants;
  names.forEach(k => crow(k, c[k] || ""));
  if (!names.length) crow();
  $("ferr").textContent = ""; dirty = !asNew; forceSame = false;
  statusHint();
}
const prodHint = () => tr("Passer une release en {0} retire la précédente.", envLabel("prod"));
// Historique vide : composants par défaut et version suggérée des réglages.
function blank() { const all = sorted(), last = all.find(r => r.statut === "dev") || all[0]; fillForm(last || { version: S.numerotation.version, composants: Object.fromEntries(S.composants.map(k => [k, ""])) }, true); }

async function save(e) {
  e.preventDefault();
  const err = m => { $("ferr").textContent = m; };
  const num = $("fnum").value.trim();
  if (!num) return err(tr("Indique un numéro de release."));
  if (!editing && rels.some(r => r.release === num)) return err(tr("La release {0} existe déjà : modifie-la ou crée {1}.", num, nextNum($("fst2").value)));
  const ver = $("fver").value.trim(); if (!ver) return err(tr("Indique la version {0}.", S.produit));
  if (!$("fdate").value) return err(tr("Indique une date."));
  const comp = {};
  for (const row of $("crows").children) {
    const n = row.querySelector(".cn").value.trim(), v = row.querySelector(".cv").value.trim();
    if (!n && !v) continue;
    if (!n) return err(tr("Un composant sans nom a la version {0}.", v));
    if (!v) return err(tr("Indique la version de {0}.", n));
    if (comp[n]) return err(tr("{0} apparaît deux fois.", n));
    comp[n] = v;
  }
  if (!Object.keys(comp).length) return err(tr("Ajoute au moins un composant."));
  const r = { release: num, version: ver, date: $("fdate").value, statut: $("fst2").value, composants: comp, notes: $("fnotes").value.trim() };
  // Release identique à la précédente du même environnement : rien ne change, on demande confirmation (second clic).
  const ref = !editing && sorted().find(x => envOf(x.statut) === envOf(r.statut));
  if (ref && sameContent(ref, r) && !forceSame) {
    forceSame = true;
    return err(tr("Identique à la release {0} (même version {1}, mêmes composants) : rien ne change. Clique à nouveau sur Enregistrer pour la créer quand même.", ref.release, S.produit));
  }
  forceSame = false;
  // Passage en prod (création, ou modification d'une release qui n'était pas en prod) : on proposera de notifier.
  const wasProd = !!editing && (rels.find(x => x.release === editing) || {}).statut === "prod";
  $("save").disabled = true; err("");
  try {
    await api("PUT", "/api/releases/" + encodeURIComponent(num), { ...r, create: !editing, base: editBase ? editBase.maj : undefined });
    dirty = false; await load(); blank(); toast(tr("Release {0} enregistrée", num));
    if (r.statut === "prod" && !wasProd) offerNotify(num);
  } catch (x) {
    if (x.status === 401) { setAuth(null); $("lerr").textContent = tr("Session expirée : reconnecte-toi."); }
    else if (x.data && x.data.conflit) err(conflictText(x));
    else err(x.message);
  } finally { $("save").disabled = false; }
}

// Quelqu'un a modifié ou supprimé la release pendant la saisie : la saisie est gardée, et enregistrer à nouveau
// remplace la version actuelle, dont les différences viennent d'être affichées.
function conflictText(x) {
  const now = x.data.actuelle, diff = now ? changes(editBase, now).map(changeText).join(" ; ") : "";
  editBase = now; $("reload").hidden = !now; load();
  return x.message + (diff ? " " + tr("Changements : {0}.", diff) : "") + " " + (now ? tr("Ta saisie est conservée. Clique à nouveau sur Enregistrer pour remplacer cette version, ou recharge-la.") : tr("Ta saisie est conservée. Clique à nouveau sur Enregistrer pour recréer la release."));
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
  if (cur && sameContent(cur, r)) { b.textContent = promoteLabel(); return toast(tr("Déjà en {0} : la release {1} a le même contenu.", envLabel("prod"), cur.release)); }
  const num = nextNum("prod");
  b.disabled = true; // évite une double création pendant la requête
  const p = { release: num, version: r.version, date: today(), statut: "prod", composants: { ...r.composants }, notes: I18N.trIn(S.langue, "Mise en prod de la release {0}.", r.release) };
  try { await api("PUT", "/api/releases/" + encodeURIComponent(num), { ...p, create: true }); await load(); toast(tr("Release {0} créée en {1} depuis {2}", num, envLabel("prod"), r.release)); offerNotify(num); }
  catch (x) { if (x.status === 401) setAuth(null); toast(x.message); b.disabled = false; b.textContent = promoteLabel(); }
}
async function act(e) {
  const b = e.target.closest("button[data-a]"); if (!b) return;
  if (b.dataset.a === "note") return openNote(b.dataset.c, b.dataset.v);
  const r = rels.find(x => x.release === b.dataset.id); if (!r) return;
  const a = b.dataset.a;
  if (a === "notify") return openSend(r.release, false);
  if (a === "promote") { if (armed(b, tr("Confirmer : {0}", promoteLabel().toLowerCase()), promoteLabel())) await promote(r, b); return; }
  if (a === "journal") return openJournal(r.release);
  if (a === "copy") { toast(await copyText(yaml(r)) ? tr("YAML copié") : tr("Copie impossible depuis ce navigateur")); }
  if (a === "edit") { fillForm(r, false); $("f").scrollIntoView({ behavior: "smooth", block: "start" }); }
  if (a === "dup") { fillForm(r, true); dirty = true; $("crows").innerHTML = ""; Object.entries(r.composants || {}).forEach(([k, v]) => crow(k, v)); $("f").scrollIntoView({ behavior: "smooth", block: "start" }); }
  if (a === "del") {
    if (!armed(b, tr("Confirmer la suppression"), tr("Supprimer"))) return;
    try { await api("DELETE", "/api/releases/" + encodeURIComponent(r.release) + "?base=" + encodeURIComponent(b.dataset.maj)); await load(); toast(tr("Release {0} supprimée", r.release)); }
    catch (x) { if (x.status === 401) setAuth(null); else if (x.status === 409) await load(); toast(x.message); }
  }
}

// ---------- chargement ----------
async function load() {
  try {
    const [r, n, st, moi] = await Promise.all([api("GET", "/api/releases"), api("GET", "/api/patchnotes").catch(() => null), api("GET", "/api/settings").catch(() => null), authed ? api("GET", "/api/me").catch(() => null) : null]);
    rels = r;
    // Rôle ou nom changé par un administrateur. Une session coupée n'est signalée qu'à la prochaine action, pour garder la saisie à l'écran.
    if (authed && moi && moi.compte && JSON.stringify(moi.compte) !== JSON.stringify(me)) setAuth(moi.compte);
    // Réglages modifiés par quelqu'un d'autre : appliqués au prochain rafraîchissement.
    if (st && JSON.stringify(st) !== JSON.stringify(S)) applySettings(st);
    if (n) noteIdx = new Set(n.map(x => nk(x.composant, x.version)));
    // Pendant une confirmation en deux clics, on ne redessine pas la liste (le bouton armé serait remplacé).
    loaded = true; if (!pending) render();
    if (!editing && !dirty) blank();
  } catch {
    if (!loaded) { $("prodMeta").textContent = tr("Serveur injoignable."); $("list").innerHTML = `<div class="empty">${esc(tr("Impossible de charger les releases."))}</div>`; }
  }
}

$("fst2").addEventListener("change", () => {
  if (editing) return;
  const s = $("fst2").value, src = sorted().find(r => r.statut === s);
  $("fnum").value = nextNum(s);
  if (!src) { $("sthint").textContent = tr("Aucune release au statut {0} dans l'historique : valeurs inchangées.", envLabel(s)); return; }
  $("fver").value = src.version || ""; $("crows").innerHTML = "";
  Object.entries(src.composants || {}).forEach(([k, v]) => crow(k, v));
  $("sthint").textContent = tr("Versions chargées depuis la release {0} ({1}).", src.release, envLabel(s)) + " " + prodHint();
});
$("f").addEventListener("input", () => { dirty = true; forceSame = false; });
$("f").addEventListener("submit", save);
$("addc").onclick = () => crow();
$("reset").onclick = () => { dirty = false; blank(); };
$("reload").onclick = () => { if (editBase) fillForm(editBase, false); };
$("list").addEventListener("click", act);

// ---------- journal des modifications ----------
const actionLabel = a => ({ creation: tr("Création"), modification: tr("Modification"), retrait: tr("Retrait"), suppression: tr("Suppression") }[a] || a);
// Différences entre deux états d'une release : [{ champ, de, a }], null si absent ; champ « c:<nom> » pour un composant.
function changes(avant, apres) {
  const flat = r => r ? [["version", r.version], ["date", fmtDate(r.date)], ["statut", envLabel(r.statut)], ...Object.entries(r.composants || {}).map(([k, v]) => ["c:" + k, v]), ["notes", r.notes]] : [];
  const de = new Map(flat(avant)), a = new Map(flat(apres));
  return [...new Set([...de.keys(), ...a.keys()])].map(champ => ({ champ, de: de.get(champ) || null, a: a.get(champ) || null })).filter(c => c.de !== c.a);
}
const fieldLabel = c => c.startsWith("c:") ? tr("composant {0}", c.slice(2)) : ({ version: tr("version {0}", S.produit), date: tr("date"), statut: tr("statut"), notes: tr("notes") })[c];
const changeText = c => c.de && c.a ? tr("{0} : {1}", fieldLabel(c.champ), c.de + " → " + c.a) : c.a ? tr("{0} : ajout de « {1} »", fieldLabel(c.champ), c.a) : tr("{0} : retrait de « {1} »", fieldLabel(c.champ), c.de);
// Création et suppression : contenu complet (utile pour ressaisir une release supprimée) ; sinon, les différences.
function journalDetail(e) {
  if (!e.avant || !e.apres) return changes(null, e.avant || e.apres).map(c => tr("{0} : {1}", c.champ.startsWith("c:") ? c.champ.slice(2) : fieldLabel(c.champ), c.a)).join("\n");
  return changes(e.avant, e.apres).map(changeText).join("\n") || tr("Aucun changement de contenu");
}
const authorCell = a => a ? `<span title="${esc(a.identifiant)}">${esc(a.nom)}</span>` : "—"; // absent des entrées d'avant les comptes
// Objets du journal autres que les releases. La valeur d'un champ est mise en texte ; null si elle est vide.
const objetLabel = o => ({ release: tr("Releases"), patchnote: tr("Patchnotes"), reglages: tr("Paramètres"), liste: tr("Listes de destinataires"), compte: tr("Comptes") })[o];
const cibleLabel = e => !e.objet ? e.release : e.objet === "patchnote" ? tr("Patchnote {0}", e.nom) : e.objet === "reglages" ? tr("Paramètres") : e.objet === "liste" ? tr("Liste « {0} »", e.nom) : tr("Compte {0}", e.nom);
const canaux = n => TYPES.filter(t => n[t]).map(t => t === "email" ? trn(n[t], "{0} e-mail", "{0} e-mails") : n[t] + " " + typeLabel(t)).join(", ") || tr("aucun destinataire");
const etat = actif => actif ? tr("actif") : tr("désactivé");
// Champs d'un objet : [libellé, texte].
function objetFields(objet, o) {
  if (!o) return [];
  if (objet === "patchnote") return [[tr("taille"), trn(o.caracteres, "{0} caractère", "{0} caractères")]];
  if (objet === "liste") return [[tr("nom"), o.nom], [tr("destinataires"), canaux(o.canaux)]];
  if (objet === "compte") return [[tr("nom"), o.nom], [tr("rôle"), roleLabel(o.role)], [tr("état"), etat(o.actif)]];
  const f = { produit: [tr("nom du produit"), x => x], composants: [tr("composants par défaut"), x => x.join(", ")], couleur: [tr("couleur"), x => x], logo: [tr("logo"), x => x],
    langue: [tr("langue des messages"), x => x], numerotation: [tr("numérotation"), x => x.release + (x.version ? " · " + x.version : "")],
    environnements: [tr("environnements"), x => x.map(e => e.id + " (" + e.libelle + (e.suffixe ? ", " + e.suffixe : "") + ")").join(", ")] };
  return Object.keys(f).filter(k => o[k] !== undefined).map(k => [f[k][0], f[k][1](o[k]) || tr("vide")]);
}
function objetDetail(objet, avant, apres) {
  const de = new Map(objetFields(objet, avant)), a = objetFields(objet, apres || avant);
  const out = !avant || !apres ? a.map(([k, v]) => tr("{0} : {1}", k, v)) : a.filter(([k, v]) => de.get(k) !== v).map(([k, v]) => tr("{0} : {1}", k, de.get(k) + " → " + v));
  if (avant && apres) {
    if (apres.ajoutes) out.push(trn(apres.ajoutes, "{0} destinataire ajouté", "{0} destinataires ajoutés"));
    if (apres.retires) out.push(trn(apres.retires, "{0} destinataire retiré", "{0} destinataires retirés"));
    if (apres.libelles) out.push(trn(apres.libelles, "{0} libellé modifié", "{0} libellés modifiés"));
    if (apres.motDePasse) out.push(tr("mot de passe changé"));
    if (!out.length) out.push(objet === "patchnote" ? tr("texte modifié, même taille") : tr("Aucun changement de contenu"));
  }
  return out;
}
// Conflit sur un objet autre qu'une release : le message du serveur, l'état actuel, et la suite possible. La saisie est gardée.
const conflictHelp = (x, actuel) => x.message + (actuel ? " " + tr("Version actuelle : {0}.", actuel) : "") + " " + tr("Ta saisie est conservée. Clique à nouveau sur Enregistrer pour remplacer cette version.");
let jrnReq = null;
async function openJournal(release, objet = "") {
  const demande = jrnReq = {}; // réponse d'un filtre ou d'un journal ouvert avant celui-ci : ignorée
  $("jrntools").hidden = !!release;
  $("jrnobj").innerHTML = `<option value="">${esc(tr("Tous les changements"))}</option>` + ["release", "patchnote", "reglages", "liste", ...(isAdmin() ? ["compte"] : [])].map(o => `<option value="${o}"${o === objet ? " selected" : ""}>${esc(objetLabel(o))}</option>`).join("");
  $("jrntitle").textContent = release ? tr("Journal de {0}", release) : tr("Journal des modifications");
  $("jrnbody").innerHTML = `<p class="hint">${esc(tr("Chargement…"))}</p>`; $("jrnerr").textContent = "";
  if (!$("jrn").open) $("jrn").showModal();
  try {
    const j = await api("GET", "/api/journal" + (release ? "?release=" + encodeURIComponent(release) : objet ? "?objet=" + objet : ""));
    if (jrnReq !== demande) return;
    $("jrnbody").innerHTML = j.entrees.length ? `<table class="tbl"><thead><tr><th>${esc(tr("Date"))}</th><th>${esc(tr("Auteur"))}</th><th>${esc(tr("Action"))}</th>${release ? "" : `<th>${esc(tr("Objet"))}</th>`}<th>${esc(tr("Détail"))}</th></tr></thead><tbody>${j.entrees.map(e =>
      `<tr><td>${esc(fmtStamp(e.date))}</td><td>${authorCell(e.auteur)}</td><td>${esc(actionLabel(e.action))}${e.cause ? "<br>" + esc(tr("remplacée par {0}", e.cause)) : ""}</td>${release ? "" : `<td${e.objet ? "" : ' class="mono"'}>` + esc(cibleLabel(e)) + "</td>"}<td class="jd">${esc(e.objet ? objetDetail(e.objet, e.avant, e.apres).join("\n") : journalDetail(e))}</td></tr>`).join("")}</tbody></table>${j.total > j.entrees.length ? `<p class="hint">${esc(tr("{0} entrées les plus récentes sur {1}.", j.entrees.length, j.total))}</p>` : ""}`
      : `<p class="hint">${esc(tr("Aucune modification enregistrée."))}</p>`;
  } catch (x) {
    $("jrnbody").innerHTML = "";
    if (x.status === 401) { $("jrn").close(); setAuth(null); $("lerr").textContent = tr("Session expirée : reconnecte-toi."); } else $("jrnerr").textContent = x.message;
  }
}
$("openjrn").onclick = () => openJournal(null);
$("jrnobj").addEventListener("change", () => openJournal(null, $("jrnobj").value));
$("jrnclose").onclick = () => $("jrn").close();
$("jrn").addEventListener("click", e => { if (e.target === $("jrn")) $("jrn").close(); });

// ---------- patchnotes ----------
let noteCur = null;
async function openNote(c, v) {
  noteCur = { c, v };
  const has = noteIdx.has(nk(c, v));
  $("pntitle").textContent = c + " " + v;
  $("pnmeta").textContent = ""; $("pnerr").textContent = "";
  $("pnacts").hidden = !authed; $("pndel").hidden = !has; $("pndel").textContent = tr("Supprimer la patchnote");
  $("pnup").textContent = has ? tr("Remplacer par un fichier .md") : tr("Importer un fichier .md");
  $("pnbody").innerHTML = has ? `<p class="hint">${esc(tr("Chargement…"))}</p>`
    : `<p class="hint">${esc(tr("Aucune patchnote pour cette version."))}${authed ? " " + esc(tr("Importe un fichier Markdown (.md) : elle s'affichera dans toutes les releases qui contiennent {0}.", c + " " + v)) : ""}</p>`;
  if (!$("pn").open) $("pn").showModal();
  if (!has) return;
  try {
    const n = await api("GET", pnUrl(c, v));
    if (!noteCur || noteCur.c !== c || noteCur.v !== v) return; // une autre patchnote a été ouverte entre-temps
    $("pnbody").innerHTML = md(n.markdown); // md() échappe tout le texte saisi
    noteCur.maj = n.maj;
    $("pnmeta").textContent = tr("Mise à jour le {0}", fmtDate(String(n.maj).slice(0, 10)));
  } catch (x) { $("pnbody").innerHTML = '<p class="err">' + esc(x.message) + "</p>"; }
}
async function noteChanged(msg) { const { c, v } = noteCur; await load(); await openNote(c, v); toast(msg); }
async function noteFail(x) {
  if (x.data && x.data.conflit) { // la version actuelle est affichée avant tout nouvel essai
    const { c, v } = noteCur; await load(); await openNote(c, v);
    $("pnerr").textContent = x.message + " " + tr("La version actuelle est affichée. Recommence si tu veux quand même la changer."); return;
  }
  if (x.status === 401) { setAuth(null); $("pnacts").hidden = true; } $("pnerr").textContent = x.message; }
$("pnup").onclick = () => $("pnfile").click();
$("pnfile").onchange = async () => {
  const f = $("pnfile").files[0]; $("pnfile").value = "";
  if (!f || !noteCur) return;
  if (!/\.(md|markdown|txt)$/i.test(f.name)) { $("pnerr").textContent = tr("Fichier Markdown attendu (.md)."); return; }
  if (f.size > 200 * 1024) { $("pnerr").textContent = tr("Fichier trop volumineux (200 Ko max)."); return; }
  $("pnup").disabled = true;
  try { await api("PUT", pnUrl(noteCur.c, noteCur.v), { markdown: await f.text(), base: noteCur.maj }); await noteChanged(tr("Patchnote enregistrée")); }
  catch (x) { await noteFail(x); }
  finally { $("pnup").disabled = false; }
};
$("pndel").onclick = async () => {
  const b = $("pndel");
  if (!noteCur || !armed(b, tr("Confirmer la suppression"), tr("Supprimer la patchnote"))) return;
  try { await api("DELETE", pnUrl(noteCur.c, noteCur.v) + "?base=" + encodeURIComponent(noteCur.maj || "")); await noteChanged(tr("Patchnote supprimée")); }
  catch (x) { await noteFail(x); }
};
$("pnclose").onclick = () => $("pn").close();
$("pn").addEventListener("click", e => { if (e.target === $("pn")) $("pn").close(); }); // clic sur le fond
// URL absolue de l'API publique de la prod (voir docs/prod-api.md), à coller dans un dashboard.
$("apiCopy").onclick = async () => toast(await copyText(location.origin + "/api/prod") ? tr("URL de l'API copiée") : tr("Copie impossible depuis ce navigateur"));
$("prodChips").addEventListener("click", e => { const b = e.target.closest('button[data-a="note"]'); if (b) openNote(b.dataset.c, b.dataset.v); });
$("q").addEventListener("input", renderList);
$("fst").addEventListener("change", renderList);
$("lf").addEventListener("submit", async e => {
  e.preventDefault(); $("lerr").textContent = ""; $("lbtn").disabled = true;
  try {
    const r = await api("POST", "/api/login", { identifiant: $("usr").value, password: $("pwd").value });
    $("pwd").value = ""; setAuth(r.compte);
    if (!dirty) blank(); // session expirée pendant une saisie : elle est retrouvée après reconnexion
  }
  catch (x) { $("lerr").textContent = x.message; }
  finally { $("lbtn").disabled = false; }
});
$("logout").onclick = async () => { try { await api("POST", "/api/logout"); } catch { /* ignore */ } dirty = false; editing = null; setAuth(null); };

// ---------- réglages : application à l'interface ----------
// Couleur du texte posé sur la couleur principale (même calcul que onColor côté serveur).
function onColor(hex) {
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0737 ? "#ffffff" : "#1d2b3a";
}
// Options d'une liste de statuts : environnements configurés (dans l'ordre) puis « retirée ».
const statusOptions = () => [...S.environnements.map(e => [e.id, e.libelle]), [RETIREE, envLabel(RETIREE)]]
  .map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join("");
function applySettings(st) {
  S = st;
  // Couleur validée par le serveur (#rrggbb) ; setProperty n'interprète de toute façon pas de CSS arbitraire.
  if (/^#[0-9a-f]{6}$/i.test(S.couleur)) {
    document.documentElement.style.setProperty("--blue", S.couleur);
    document.documentElement.style.setProperty("--on", onColor(S.couleur));
  }
  const nom = S.produit;
  document.title = tr("Releases {0}", nom).trim();
  $("htitle").textContent = document.title;
  $("hsub").textContent = tr("La version {0} suit les apports ; la release fige la version exacte de chaque composant.", nom);
  $("fverlab").textContent = tr("Version {0}", nom);
  $("fver").placeholder = S.numerotation.version || "1.0.0";
  const logo = $("logo");
  if (S.logo) { logo.src = S.logo; logo.alt = tr("Logo {0}", nom); logo.hidden = false; } else { logo.removeAttribute("src"); logo.hidden = true; }
  const f1 = $("fst").value, f2 = $("fst2").value;
  $("fst").innerHTML = `<option value="">${esc(tr("Tous statuts"))}</option>` + statusOptions();
  $("fst2").innerHTML = statusOptions();
  $("fst").value = [...$("fst").options].some(o => o.value === f1) ? f1 : "";
  $("fst2").value = [...$("fst2").options].some(o => o.value === f2) ? f2 : "dev";
  $("numhint").textContent = tr("Suggestion : {0}. Compteur séparé par environnement. Une nouvelle release à chaque changement de composant.",
    S.environnements.map(e => tplShape(S.numerotation.release, e.suffixe) + " (" + e.libelle + ")").join(", "));
  $("fnum").placeholder = nextNum("dev");
  if (loaded && !pending) render();
}
$("logo").addEventListener("error", () => { $("logo").hidden = true; }); // URL injoignable ou bloquée : pas d'image cassée

// ---------- fenêtre Paramètres ----------
let setBase = null; // réglages tels qu'à l'ouverture de la fenêtre
let setEnvs = []; // copie de travail : [{ id, libelle, suffixe, existing }]
function renderEnvs() {
  const last = setEnvs.length - 1;
  $("senvs").innerHTML = setEnvs.map((e, i) => {
    const req = e.existing && ENV_REQUIS.includes(e.id);
    return `<div class="erow" data-i="${i}">
      <input class="in mono eid" aria-label="${esc(tr("Identifiant"))}" value="${esc(e.id)}" maxlength="30" placeholder="${esc(tr("recette"))}"${e.existing ? ` readonly title="${esc(tr("Identifiant stable : il ne change pas"))}"` : ""}>
      <input class="in elib" aria-label="${esc(tr("Libellé"))}" value="${esc(e.libelle)}" maxlength="40" placeholder="${esc(tr("Recette"))}">
      <input class="in mono esuf" aria-label="${esc(tr("Suffixe"))}" value="${esc(e.suffixe)}" maxlength="20" placeholder="${esc(tr("(aucun)"))}">
      <button type="button" data-e="up" aria-label="${esc(tr("Monter"))}"${i === 0 ? " disabled" : ""}>↑</button>
      <button type="button" data-e="down" aria-label="${esc(tr("Descendre"))}"${i === last ? " disabled" : ""}>↓</button>
      <button type="button" data-e="del" aria-label="${esc(tr("Supprimer"))}"${req ? ` disabled title="${esc(tr("Environnement obligatoire"))}"` : ""}>×</button></div>`;
  }).join("");
  tplPreview();
}
function tplPreview() {
  const tpl = $("stpl").value;
  if (tpl.split("{N}").length !== 2) { $("stplprev").textContent = tr("Le gabarit doit contenir {N} exactement une fois."); return; }
  $("stplprev").textContent = tr("Prochains numéros suggérés : {0}.", setEnvs.map(e => suggest(tpl, e.suffixe) + " (" + (e.libelle || e.id) + ")").join(", "));
}
function logoPreview() {
  const v = $("slogo").value.trim(), img = $("slogoprev");
  if (/^(https:\/\/|\/(?!\/))/.test(v)) { img.src = v; img.hidden = false; } else { img.removeAttribute("src"); img.hidden = true; }
}
function openSettings() {
  setBase = S;
  $("sprod").value = S.produit; $("slang").value = S.langue; $("scomp").value = S.composants.join("\n");
  $("scol").value = S.couleur; $("scoltxt").textContent = S.couleur;
  $("slogo").value = S.logo; logoPreview();
  $("stpl").value = S.numerotation.release; $("sver").value = S.numerotation.version;
  setEnvs = S.environnements.map(e => ({ ...e, existing: true }));
  renderEnvs(); $("serr").textContent = "";
  $("set").showModal();
}
function settingsFail(x) {
  if (x.status === 401) { setAuth(null); $("set").close(); $("lerr").textContent = tr("Session expirée : reconnecte-toi."); return; }
  if (x.data && x.data.conflit) {
    const now = x.data.actuelle, diff = objetDetail("reglages", setBase, now).join(" ; ");
    setBase = now; applySettings(now);
    $("serr").textContent = x.message + " " + tr("Changements : {0}.", diff) + " " + tr("Ta saisie est conservée. Clique à nouveau pour remplacer cette version, ou ferme puis rouvre la fenêtre pour en repartir.");
    return;
  }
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
    if (n) { $("serr").textContent = trn(n, "Impossible de supprimer « {0} » : {1} release l'utilise encore.", "Impossible de supprimer « {0} » : {1} releases l'utilisent encore.", x.libelle, n); return; }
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
    couleur: $("scol").value, logo: $("slogo").value.trim(), langue: $("slang").value,
    numerotation: { release: $("stpl").value.trim(), version: $("sver").value.trim() },
    environnements: setEnvs.map(({ id, libelle, suffixe }) => ({ id, libelle, suffixe })),
    base: setBase.maj,
  };
  if (!body.produit) { $("serr").textContent = tr("Indique le nom du produit."); return; }
  $("ssave").disabled = true; $("serr").textContent = "";
  try {
    applySettings(await api("PUT", "/api/settings", body));
    $("set").close();
    if (!editing && !dirty) blank();
    toast(tr("Paramètres enregistrés"));
  } catch (x) { settingsFail(x); }
  finally { $("ssave").disabled = false; }
});
// Logo importé : enregistré tout de suite (PUT /api/logo), indépendamment du bouton Enregistrer.
$("slogoup").onclick = () => $("slogofile").click();
$("slogofile").onchange = async () => {
  const f = $("slogofile").files[0]; $("slogofile").value = "";
  if (!f) return;
  if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { $("serr").textContent = tr("Image PNG, JPEG ou WebP attendue (SVG refusé)."); return; }
  if (f.size > 200 * 1024) { $("serr").textContent = tr("Image trop volumineuse (200 Ko max)."); return; }
  $("slogoup").disabled = true; $("serr").textContent = "";
  try {
    const data = await new Promise((ok, ko) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(",")[1] || ""); fr.onerror = ko; fr.readAsDataURL(f); });
    const st = await api("PUT", "/api/logo", { data, base: setBase.maj });
    applySettings(st); setBase = st; $("slogo").value = st.logo; logoPreview(); toast(tr("Logo importé"));
  } catch (x) { settingsFail(x); }
  finally { $("slogoup").disabled = false; }
};
$("slogodel").onclick = async () => {
  // Image importée : supprimée sur le serveur ; URL : simplement effacée (prise en compte à l'enregistrement).
  if (S.logo.startsWith("/api/logo") && $("slogo").value.trim() === S.logo) {
    try { applySettings(await api("DELETE", "/api/logo?base=" + encodeURIComponent(setBase.maj || ""))); setBase = S; toast(tr("Logo retiré")); } catch (x) { return settingsFail(x); }
  }
  $("slogo").value = ""; logoPreview();
};

// ---------- notifications (listes de destinataires, envoi confirmé) ----------
// Réservé aux personnes connectées : les listes contiennent des adresses de clients et des URL de webhook (secrets).
const TYPES = ["email", "webhook", "teams", "slack"];
const typeLabel = t => ({ email: tr("E-mail"), webhook: "Webhook", teams: "Teams", slack: "Slack" }[t] || t);
// URL de webhook masquée à l'affichage (même règle que le serveur) : origine, début du chemin, 4 derniers caractères.
function maskUrl(v) {
  try { const u = new URL(v), rest = u.pathname + u.search; return u.origin + (rest.length > 14 ? rest.slice(0, 8) + "…" + rest.slice(-4) : "/…"); } catch { return "…"; }
}
const maskDest = d => d.type === "email" ? d.valeur : maskUrl(d.valeur);
let NT = null; // { listes, historique, email, lienPublic }
async function loadNotif() { NT = await api("GET", "/api/notifications"); return NT; }
function notifFail(x, errId) {
  if (x.status === 401) { setAuth(null); $("ntf").close(); $("snd").close(); $("lerr").textContent = tr("Session expirée : reconnecte-toi."); return; }
  $(errId).textContent = x.message;
}
const fmtStamp = iso => { const d = new Date(iso); return isNaN(d) ? "" : lang === "en" ? d.toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : d.toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }); };
const summary = l => {
  const n = {}; for (const d of l.destinataires) n[d.type] = (n[d.type] || 0) + 1;
  return canaux(n);
};
// Tableau des résultats d'envoi (un par destinataire).
const resultsTable = rs => `<table class="tbl"><thead><tr>${[tr("Résultat"), tr("Canal"), tr("Destinataire"), tr("Détail")].map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rs.map(r =>
  `<tr><td class="${r.ok ? "ok" : "ko"}">${esc(r.ok ? tr("Envoyé") : tr("Échec"))}</td><td>${esc(typeLabel(r.type))}</td><td>${esc(r.libelle ? r.libelle + " · " : "")}<span class="mono">${esc(r.destinataire)}</span>${r.listes && r.listes.length ? '<br><span class="hint">' + esc(r.listes.join(", ")) + "</span>" : ""}</td><td>${esc(r.message)}</td></tr>`).join("")}</tbody></table>`;

// --- fenêtre Notifications : gestion des listes ---
let ntfEdit = null; // { id|null, rows: [{ type, valeur, libelle, saved }] }
function renderNtf() {
  $("ntfsmtp").textContent = NT.email ? tr("Envoi d'e-mails : configuré sur le serveur.") : tr("Envoi d'e-mails : non configuré (variables SMTP_* du serveur). Webhooks, Teams et Slack fonctionnent sans.");
  $("ntflists").innerHTML = NT.listes.length ? NT.listes.map(l => `<div class="ncard"><b>${esc(l.nom)}</b><p class="hint">${esc(summary(l))}</p>
    ${isAdmin() ? `<div class="acts"><button type="button" data-l="edit" data-id="${esc(l.id)}">${esc(tr("Modifier"))}</button><button type="button" data-l="del" data-id="${esc(l.id)}">${esc(tr("Supprimer"))}</button></div>` : ""}</div>`).join("")
    : `<div class="empty" style="margin-bottom:10px">${esc(tr("Aucune liste pour l'instant."))}</div>`;
  $("ntfhist").innerHTML = NT.historique.length ? `<table class="tbl"><thead><tr>${[tr("Date"), tr("Auteur"), tr("Release"), tr("Listes"), tr("Envoyés"), tr("Échecs")].map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${NT.historique.slice(0, 15).map(h =>
    `<tr><td>${esc(fmtStamp(h.date))}</td><td>${authorCell(h.auteur)}</td><td class="mono">${esc(h.release)}</td><td>${esc((h.listes || []).join(", "))}</td><td>${esc(h.succes)}</td><td class="${h.echecs ? "ko" : ""}">${esc(h.echecs)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="hint">${esc(tr("Aucun envoi pour l'instant."))}</p>`;
}
function renderRows() {
  $("ntfrows").innerHTML = ntfEdit.rows.map((d, i) => {
    const locked = d.saved && d.type !== "email"; // URL secrète : affichée masquée, non modifiable
    return `<div class="drow" data-i="${i}">
      <select class="in dt" aria-label="${esc(tr("Type"))}"${locked ? " disabled" : ""}>${TYPES.map(t => `<option value="${t}"${t === d.type ? " selected" : ""}>${esc(typeLabel(t))}</option>`).join("")}</select>
      <input class="in mono dv" aria-label="${esc(tr("Adresse ou URL"))}" maxlength="2048" value="${esc(locked ? maskUrl(d.valeur) : d.valeur)}" placeholder="${d.type === "email" ? esc(tr("prenom.nom@example.com")) : "https://…"}"${locked ? " readonly" : ""}>
      <input class="in dl" aria-label="${esc(tr("Libellé"))}" maxlength="60" value="${esc(d.libelle)}" placeholder="${esc(tr("Libellé (facultatif)"))}">
      <button type="button" data-r="test" title="${esc(tr("Envoyer un message de test à ce destinataire"))}">${esc(tr("Tester"))}</button>
      <button type="button" data-r="del" aria-label="${esc(tr("Retirer ce destinataire"))}">×</button></div>`;
  }).join("") || `<p class="hint">${esc(tr("Aucun destinataire."))}</p>`;
}
function editList(l) {
  ntfEdit = { id: l ? l.id : null, base: l ? l.maj : undefined, rows: l ? l.destinataires.map(d => ({ ...d, saved: true })) : [{ type: "email", valeur: "", libelle: "", saved: false }] };
  $("ntfedtitle").textContent = l ? tr("Modifier « {0} »", l.nom) : tr("Nouvelle liste");
  $("ntfname").value = l ? l.nom : ""; $("ntferr").textContent = "";
  $("ntfedit").hidden = false; $("ntfadd").hidden = true;
  renderRows(); $("ntfname").focus();
}
function closeEdit() { ntfEdit = null; $("ntfedit").hidden = true; $("ntfadd").hidden = !isAdmin(); }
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
  if (!d.valeur.trim()) { $("ntferr").textContent = tr("Indique d'abord l'adresse ou l'URL."); return; }
  b.disabled = true; b.textContent = tr("Envoi…"); $("ntferr").textContent = "";
  try {
    const r = await api("POST", "/api/notifications/tester", { type: d.type, valeur: d.valeur.trim(), libelle: d.libelle.trim() });
    $("ntferr").textContent = r.ok ? tr("Test envoyé à {0} : {1}", maskDest({ type: d.type, valeur: d.valeur.trim() }), r.message) : tr("Échec du test pour {0} : {1}", maskDest({ type: d.type, valeur: d.valeur.trim() }), r.message);
    if (r.ok) toast(tr("Message de test envoyé"));
  } catch (x) { notifFail(x, "ntferr"); }
  finally { b.disabled = false; b.textContent = tr("Tester"); }
});
$("ntfedit").addEventListener("submit", async e => {
  e.preventDefault();
  const nom = $("ntfname").value.trim();
  if (!nom) { $("ntferr").textContent = tr("Indique le nom de la liste."); return; }
  const destinataires = ntfEdit.rows.filter(d => d.valeur.trim()).map(d => ({ type: d.type, valeur: d.valeur.trim(), libelle: d.libelle.trim() }));
  $("ntfsave").disabled = true; $("ntferr").textContent = "";
  try {
    if (ntfEdit.id) await api("PUT", "/api/notifications/listes/" + encodeURIComponent(ntfEdit.id), { nom, destinataires, base: ntfEdit.base });
    else await api("POST", "/api/notifications/listes", { nom, destinataires });
    closeEdit(); await loadNotif(); renderNtf(); toast(tr("Liste « {0} » enregistrée", nom));
  } catch (x) {
    notifFail(x, "ntferr");
    if (x.data && x.data.conflit) { const now = x.data.actuelle; ntfEdit.base = now.maj; $("ntferr").textContent = conflictHelp(x, now.nom + ", " + summary(now)); await loadNotif(); renderNtf(); }
  }
  finally { $("ntfsave").disabled = false; }
});
$("ntflists").addEventListener("click", async e => {
  const b = e.target.closest("button[data-l]"); if (!b) return;
  const l = NT.listes.find(x => x.id === b.dataset.id); if (!l) return;
  if (b.dataset.l === "edit") return editList(l);
  if (!armed(b, tr("Confirmer la suppression"), tr("Supprimer"))) return;
  try { await api("DELETE", "/api/notifications/listes/" + encodeURIComponent(l.id) + "?base=" + encodeURIComponent(l.maj || "")); if (ntfEdit && ntfEdit.id === l.id) closeEdit(); await loadNotif(); renderNtf(); toast(tr("Liste « {0} » supprimée", l.nom)); }
  catch (x) { notifFail(x, "ntferr"); if (x.status === 409 || x.status === 404) { toast(x.message); await loadNotif(); renderNtf(); } }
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
  $("sndintro").textContent = (afterPromote ? tr("La release {0} est maintenant en {1}.", release, envLabel("prod")) : tr("Release {0} ({1}).", release, (S.produit + " " + r.version).trim()))
    + " " + tr("Choisis les listes à prévenir, vérifie le message, puis confirme l'envoi. Rien ne part sans confirmation.");
  $("sndchoose").hidden = false; $("sndres").hidden = true; $("sndres").innerHTML = ""; $("snderr").textContent = "";
  $("sndlists").innerHTML = NT.listes.length ? NT.listes.map(l => `<label class="chk"><input type="checkbox" value="${esc(l.id)}"${l.destinataires.length ? "" : " disabled"}> <span><b>${esc(l.nom)}</b> <span class="hint">${esc(summary(l))}</span></span></label>`).join("")
    : `<p class="hint">${esc(isAdmin() ? tr("Aucune liste de destinataires : crée-en dans la fenêtre Notifications.") : tr("Aucune liste de destinataires : un administrateur peut en créer."))}</p>`;
  $("sndwarn").textContent = NT.email ? "" : tr("L'envoi d'e-mails n'est pas configuré sur le serveur : les adresses e-mail seront en échec.");
  $("sndgo").hidden = false; $("sndgo").disabled = true; $("sndgo").textContent = tr("Envoyer");
  $("sndnone").textContent = tr("Ne notifier personne");
  $("sndsubj").textContent = ""; $("sndpre").textContent = tr("Chargement de l'aperçu…"); previewTab(false);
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
$("sndlists").addEventListener("change", () => { $("sndgo").disabled = !checkedLists().length; if (pending === $("sndgo")) pending = null; $("sndgo").textContent = tr("Envoyer"); });
$("sndtabtxt").onclick = () => previewTab(false);
$("sndtabhtml").onclick = () => previewTab(true);
$("sndclose").onclick = $("sndnone").onclick = () => $("snd").close();
$("sndgo").onclick = async () => {
  const ids = checkedLists(); if (!ids.length) return;
  const n = NT.listes.filter(l => ids.includes(l.id)).reduce((a, l) => a + l.destinataires.length, 0);
  // Confirmation en deux clics, comme les autres actions irréversibles.
  if (!armed($("sndgo"), trn(n, "Confirmer l'envoi ({0} destinataire)", "Confirmer l'envoi ({0} destinataires)"), tr("Envoyer"))) return;
  $("sndgo").disabled = true; $("sndgo").textContent = tr("Envoi en cours…"); $("snderr").textContent = "";
  try {
    const r = await api("POST", "/api/notifications/envoyer", { release: sndRel, listes: ids });
    $("sndchoose").hidden = true; $("sndres").hidden = false;
    $("sndres").innerHTML = `<p><b>${esc(trn(r.succes, "{0} envoi réussi", "{0} envois réussis"))}, ${esc(trn(r.echecs, "{0} échec", "{0} échecs"))}.</b>${r.echecs ? " " + esc(tr("Corrige le destinataire puis renvoie avec le bouton « Notifier… » de la release.")) : ""}</p>` + resultsTable(r.resultats);
    $("sndgo").hidden = true; $("sndnone").textContent = tr("Fermer");
    toast(r.echecs ? trn(r.echecs, "Envoi terminé avec {0} échec", "Envoi terminé avec {0} échecs") : tr("Notifications envoyées"));
  } catch (x) { notifFail(x, "snderr"); $("sndgo").disabled = false; $("sndgo").textContent = tr("Envoyer"); }
};

// ---------- comptes (administrateurs) et mot de passe personnel ----------
let CPT = [], cptEdit = null; // compte en cours de modification, null pour un nouveau
function accountFail(x, errId, dialog) {
  if (x.status === 401) { setAuth(null); $("lerr").textContent = tr("Session expirée : reconnecte-toi."); return; }
  if (x.status === 403) { $(dialog).close(); load(); toast(x.message); return; }
  $(errId).textContent = x.message;
}
function renderAccounts() {
  $("cptlist").innerHTML = CPT.map(c => `<div class="ncard"><b>${esc(c.nom)}</b><p class="hint"><span class="mono">${esc(c.identifiant)}</span> · ${esc(roleLabel(c.role))}${c.actif ? "" : " · " + esc(tr("désactivé"))}</p>
    <div class="acts"><button type="button" data-id="${esc(c.id)}">${esc(tr("Modifier"))}</button></div></div>`).join("");
}
function editAccount(c) {
  cptEdit = c;
  $("cptedtitle").textContent = c ? tr("Modifier « {0} »", c.nom) : tr("Nouveau compte");
  $("cptid").value = c ? c.identifiant : ""; $("cptid").readOnly = !!c;
  $("cptnom").value = c ? c.nom : ""; $("cptrole").value = c ? c.role : "editeur";
  $("cptpwd").value = ""; $("cptpwdlab").textContent = c ? tr("Nouveau mot de passe") : tr("Mot de passe");
  $("cptpwdhint").textContent = c ? tr("Vide : inchangé. Un nouveau mot de passe déconnecte la personne.") : tr("10 caractères au minimum. Transmets-le à la personne, qui pourra le changer.");
  $("cptactif").checked = c ? c.actif : true; $("cptactifrow").hidden = !c;
  $("cpterr").textContent = ""; $("cptedit").hidden = false; $("cptadd").hidden = true;
  $(c ? "cptnom" : "cptid").focus();
}
function closeAccount() { cptEdit = null; $("cptedit").hidden = true; $("cptadd").hidden = false; $("cptpwd").value = ""; }
async function openAccounts() {
  closeAccount();
  try { CPT = await api("GET", "/api/comptes"); } catch (x) { return x.status === 401 ? accountFail(x) : (load(), toast(x.message)); }
  renderAccounts(); $("cpt").showModal();
}
$("opencpt").onclick = openAccounts;
$("cptclose").onclick = () => $("cpt").close();
$("cptadd").onclick = () => editAccount(null);
$("cptcancel").onclick = closeAccount;
$("cptlist").addEventListener("click", e => { const b = e.target.closest("button[data-id]"); if (b) editAccount(CPT.find(c => c.id === b.dataset.id)); });
$("cptedit").addEventListener("submit", async e => {
  e.preventDefault();
  const b = { nom: $("cptnom").value.trim(), role: $("cptrole").value, password: $("cptpwd").value };
  $("cptsave").disabled = true; $("cpterr").textContent = "";
  try {
    if (cptEdit) await api("PUT", "/api/comptes/" + cptEdit.id, { ...b, actif: $("cptactif").checked, base: cptEdit.maj });
    else await api("POST", "/api/comptes", { ...b, identifiant: $("cptid").value.trim() });
    closeAccount(); toast(tr("Compte de {0} enregistré", b.nom));
    await load(); // son propre nom ou rôle a pu changer
    CPT = await api("GET", "/api/comptes"); renderAccounts();
  } catch (x) {
    accountFail(x, "cpterr", "cpt");
    if (x.data && x.data.conflit) { const now = cptEdit = x.data.actuelle; $("cpterr").textContent = conflictHelp(x, now.nom + ", " + roleLabel(now.role) + ", " + etat(now.actif)); CPT = CPT.map(c => c.id === now.id ? now : c); renderAccounts(); }
  }
  finally { $("cptsave").disabled = false; }
});
$("openmdp").onclick = () => { $("mdpf").reset(); $("mdpusr").value = me.identifiant; $("mdperr").textContent = ""; $("mdp").showModal(); };
$("mdpclose").onclick = () => $("mdp").close();
$("mdp").addEventListener("close", () => $("mdpf").reset());
$("mdpf").addEventListener("submit", async e => {
  e.preventDefault();
  if ($("mdpnew").value !== $("mdpnew2").value) { $("mdperr").textContent = tr("Les deux nouveaux mots de passe sont différents."); return; }
  $("mdpsave").disabled = true; $("mdperr").textContent = "";
  try { await api("PUT", "/api/me/password", { actuel: $("mdpold").value, nouveau: $("mdpnew").value }); $("mdp").close(); toast(tr("Mot de passe changé")); }
  catch (x) { accountFail(x, "mdperr", "mdp"); }
  finally { $("mdpsave").disabled = false; }
});

// ---------- langue ----------
// Textes fixes de index.html : relevés une fois, avant tout rendu, puis traduits à chaque changement de langue.
const statics = [];
{
  const add = (raw, set) => { const key = raw.trim(); if (I18N.has(key)) statics.push(() => set(raw.replace(key, () => tr(key)))); };
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) { const n = walk.currentNode; if (!/^(STYLE|SCRIPT)$/.test(n.parentNode.nodeName)) add(n.nodeValue, v => { n.nodeValue = v; }); }
  for (const a of ["title", "placeholder", "aria-label", "alt"]) for (const el of document.body.querySelectorAll("[" + a + "]")) add(el.getAttribute(a), v => el.setAttribute(a, v));
}
function setLang(l) {
  lang = l;
  document.documentElement.lang = l;
  for (const b of $("langs").children) b.setAttribute("aria-pressed", String(b.dataset.lang === l));
  for (const f of statics) f();
  applySettings(S); // libellés dépendant des réglages, puis bandeau et historique
  formTitle(); statusHint(); whoText(); $("ferr").textContent = ""; $("lerr").textContent = "";
}
$("langs").addEventListener("click", e => {
  const b = e.target.closest("button[data-lang]"); if (!b) return;
  try { localStorage.setItem("shiplog_lang", b.dataset.lang); } catch { /* stockage bloqué : choix valable pour cette page */ }
  setLang(b.dataset.lang);
});

(async () => {
  setLang(lang);
  try { applySettings(await api("GET", "/api/settings")); } catch { applySettings(S); }
  try { const r = await api("GET", "/api/me"); setAuth(r.compte); } catch { setAuth(null); }
  await load();
  setInterval(load, 30000);
})();
}
