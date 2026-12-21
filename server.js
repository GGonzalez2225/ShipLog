"use strict";
// ShipLog : suivi des releases d'un produit, serveur sans dépendance (Node.js >= 20).
// Lecture libre, écriture réservée aux comptes (lib/comptes.js, cookie de session signé).
// Le produit (nom, composants, environnements, apparence, numérotation) se règle dans
// data/settings.json, modifiable depuis la page Paramètres (voir docs/configuration.md).

const http = require("node:http");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const { createNotificationsApi } = require("./lib/notifications-api.js");
const { withLang, tr, trn } = require("./lib/lang.js");
const { LANGS } = require("./public/i18n.js");
const { createJournal } = require("./lib/journal.js");
const { createComptes, passwordProblem } = require("./lib/comptes.js");
const { smtpConfigFromEnv } = require("./lib/smtp.js");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const DATA_FILE = path.join(DATA_DIR, "releases.json");
const NOTES_FILE = path.join(DATA_DIR, "patchnotes.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const LOGO_FILE = path.join(DATA_DIR, "logo"); // image importée (PNG, JPEG ou WebP), type détecté à la lecture
const MAX_NOTE = 200 * 1024; // caractères Markdown par patchnote
const MAX_LOGO = 200 * 1024; // octets
// Dossier d'amorçage : copié dans DATA_DIR au premier démarrage (fichier par fichier, s'il manque).
const SEED_DIR = path.resolve(process.env.SEED_DIR || path.join(__dirname, "seed"));
const SEED_FILE = path.join(SEED_DIR, "releases.json");
const SETTINGS_SEED = path.join(SEED_DIR, "settings.json");
const PUBLIC_DIR = path.join(__dirname, "public");
// Sert une seule fois : crée le compte « admin » au premier démarrage (ou avec « node server.js reset-admin »).
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "";
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
const SESSION_HOURS = Number(process.env.SESSION_HOURS) || 12;
const COOKIE_SECURE = /^(1|true|yes)$/i.test(process.env.COOKIE_SECURE || "");
// true seulement derrière UN reverse proxy de confiance, seul point d'entrée du service.
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || "");
const COOKIE = "shiplog_session";
// Statut spécial (ancienne prod), hors liste des environnements configurés.
const RETIREE = "retirée";
// Notifications de mise en prod (docs/notifications.md) : SMTP et URL publique viennent de l'environnement.
const PUBLIC_URL = publicUrl(process.env.PUBLIC_URL);
// RÉSERVÉ AUX TESTS : autorise les webhooks en http:// et vers 127.0.0.1 / localhost. Jamais en production.
const NOTIFY_ALLOW_INSECURE_LOCAL = /^(1|true|yes)$/i.test(process.env.NOTIFY_ALLOW_INSECURE_LOCAL || "");
let SMTP = null;
try { SMTP = smtpConfigFromEnv(process.env); } catch (e) { console.warn("[warn] Configuration SMTP ignorée : " + e.message); }
function publicUrl(v) {
  if (!v) return "";
  try { const u = new URL(v); if (/^https?:$/.test(u.protocol) && !u.username && !u.password) return u.href.replace(/\/+$/, ""); } catch { /* invalide */ }
  console.warn("[warn] PUBLIC_URL ignorée : URL http(s) attendue.");
  return "";
}

// Réglages par défaut, génériques. La configuration d'une instance réelle vient de seed/settings.json
// (copié au premier démarrage) puis de la page Paramètres.
const DEFAULT_SETTINGS = Object.freeze({
  produit: "Mon produit",
  composants: ["api", "web", "base-de-donnees"],
  couleur: "#2563eb",
  logo: "",
  langue: "fr", // langue des messages envoyés, pas de l'interface
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "1.0.0" },
  environnements: [
    { id: "dev", libelle: "dev", suffixe: "-dev" },
    { id: "staging", libelle: "staging", suffixe: "-staging" },
    { id: "prod", libelle: "prod", suffixe: "" },
  ],
});
// Environnements obligatoires : la logique (saisie par défaut en dev, une seule prod, « Mettre en prod ») en dépend.
const ENV_REQUIS = ["dev", "prod"];

if (NOTIFY_ALLOW_INSECURE_LOCAL) console.warn("[warn] NOTIFY_ALLOW_INSECURE_LOCAL actif : webhooks http:// et locaux autorisés (tests uniquement).");
if (!process.env.SESSION_SECRET) console.warn("[warn] SESSION_SECRET non défini : les sessions seront perdues à chaque redémarrage.");

// ---------- stockage (fichier JSON, écriture atomique et sérialisée) ----------
let releases = [];
// Patchnotes : tableau plat [{ composant, version, markdown, maj }], une par composant et version.
// Tableau plutôt qu'objet indexé par nom : pas de risque avec un composant nommé « __proto__ ».
let notes = [];
// Réglages courants (forme validée par validSettings, plus « maj »).
let settings = null;
let queue = Promise.resolve();
const journal = createJournal(DATA_DIR);
const MAX_JOURNAL = 200; // entrées renvoyées par GET /api/journal

// À réutiliser côté serveur (API, notifications…) plutôt que de relire settings.json.
const envIds = () => settings.environnements.map(e => e.id);
const envLabel = id => id === RETIREE ? RETIREE : (settings.environnements.find(e => e.id === id) || { libelle: id }).libelle;

function loadStore() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  loadSettings();
  if (!fs.existsSync(DATA_FILE)) {
    const seed = fs.existsSync(SEED_FILE) ? fs.readFileSync(SEED_FILE, "utf8") : "[]";
    fs.writeFileSync(DATA_FILE, seed);
    console.log("[info] Fichier de données créé :", DATA_FILE);
  }
  const parsed = JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
  releases = Array.isArray(parsed) ? parsed : [];
  if (fs.existsSync(NOTES_FILE)) {
    const n = JSON.parse(fs.readFileSync(NOTES_FILE, "utf8"));
    notes = Array.isArray(n) ? n : [];
  }
}

// Migration douce : une instance sans settings.json reçoit seed/settings.json (ou les réglages par défaut).
function loadSettings() {
  if (!fs.existsSync(SETTINGS_FILE)) {
    const seed = fs.existsSync(SETTINGS_SEED) ? fs.readFileSync(SETTINGS_SEED, "utf8") : JSON.stringify(DEFAULT_SETTINGS, null, 2);
    fs.writeFileSync(SETTINGS_FILE, seed);
    console.log("[info] Fichier de réglages créé :", SETTINGS_FILE);
  }
  let parsed;
  try { parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")); } catch { parsed = null; }
  const v = validSettings(parsed);
  // Comme pour releases.json : on refuse de démarrer plutôt que d'écraser un fichier peut-être récupérable.
  if (v.error) throw new Error("Réglages invalides dans " + SETTINGS_FILE + " : " + v.error);
  settings = { ...v.value, maj: typeof parsed.maj === "string" ? parsed.maj : null };
}

// Écriture atomique (fichier .tmp puis rename) et sérialisée (file de promesses) ; data : chaîne ou Buffer.
function enqueue(fn) {
  // .catch : une écriture ratée ne doit pas bloquer définitivement les suivantes.
  queue = queue.catch(() => {}).then(fn);
  return queue;
}
async function replaceFile(file, data) {
  const tmp = file + ".tmp";
  await fsp.writeFile(tmp, data);
  await fsp.rename(tmp, file);
}
const writeAtomic = (file, data) => enqueue(() => replaceFile(file, data));
// Journal d'abord : si l'ajout échoue, les données ne sont pas écrites, donc jamais de changement sans trace.
function writeJson(file, value) {
  const data = JSON.stringify(value, null, 2);
  return enqueue(async () => { await journal.flush(); await replaceFile(file, data); });
}
const persist = () => enqueue(async () => { await journal.flush(); await replaceFile(DATA_FILE, JSON.stringify(releases, null, 2)); });
const persistNotes = () => writeJson(NOTES_FILE, notes);
const persistSettings = () => writeJson(SETTINGS_FILE, settings);

// ---------- sessions ----------
const b64 = s => Buffer.from(s).toString("base64url");
const SIGNING_KEY = crypto.createHmac("sha256", SESSION_SECRET).update("session:comptes").digest();
const sign = s => crypto.createHmac("sha256", SIGNING_KEY).update(s).digest("base64url");

function makeToken(compte) {
  const payload = b64(JSON.stringify({ id: compte.id, serie: compte.serie, exp: Date.now() + SESSION_HOURS * 3600e3 }));
  return payload + "." + sign(payload);
}
// Compte de la session, ou null. Il est relu à chaque requête : désactivation et changement de rôle sont immédiats.
function tokenUser(tok) {
  if (!tok || !tok.includes(".")) return null;
  const [payload, sig] = tok.split(".");
  // Comparaison sur les octets : à longueur de chaîne égale, des caractères multi-octets feraient lever timingSafeEqual.
  const a = Buffer.from(sig), b = Buffer.from(sign(payload));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const t = JSON.parse(Buffer.from(payload, "base64url").toString()); return t.exp > Date.now() ? comptes.session(t.id, t.serie) : null; } catch { return null; }
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* cookie mal encodé : ignoré */ } }
  }
  return out;
}
const getUser = req => tokenUser(cookies(req)[COOKIE]);
// Renvoie le compte connecté, ou null après avoir répondu 401 (pas de session) ou 403 (rôle insuffisant).
function requireUser(req, res, admin = false) {
  const u = getUser(req);
  if (!u) { send(res, 401, { error: tr("Connexion requise.") }); return null; }
  if (admin && u.role !== "admin") { send(res, 403, { error: tr("Action réservée aux administrateurs.") }); return null; }
  return u;
}
const openSession = compte => ({ "Set-Cookie": sessionCookie(makeToken(compte), SESSION_HOURS * 3600) });
const profil = u => ({ identifiant: u.identifiant, nom: u.nom, role: u.role });
// Auteur d'un changement, tel qu'enregistré dans le journal et l'historique des envois.
const auteur = u => ({ identifiant: u.identifiant, nom: u.nom });
function sessionCookie(value, maxAge) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${COOKIE_SECURE ? "; Secure" : ""}`;
}

// IP du client. Derrière un proxy, la connexion vient du proxy : on prend alors la DERNIÈRE entrée
// de X-Forwarded-For, celle que le proxy ajoute lui-même (les entrées de gauche sont falsifiables).
function clientIp(req) {
  const direct = req.socket.remoteAddress || "?";
  if (!TRUST_PROXY) return direct;
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : direct;
}

// Limite sur 15 minutes : 5 échecs par IP et identifiant, 20 par IP tous identifiants confondus.
const failures = new Map();
function tooManyFailures(k, max) {
  const f = failures.get(k);
  if (!f) return false;
  if (Date.now() - f.since > 15 * 60e3) { failures.delete(k); return false; }
  return f.count >= max;
}
// Vérifie un mot de passe : null (refusé), "limite" ou le compte. L'essai est compté AVANT la vérification,
// sinon des requêtes simultanées passeraient toutes avant le premier échec enregistré.
async function tryPassword(ip, identifiant, mdp) {
  const k = ip + "\n" + String(identifiant || "").trim().toLowerCase().slice(0, 40);
  if (tooManyFailures(k, 5) || tooManyFailures(ip, 20)) return "limite";
  addFailure(k); addFailure(ip);
  const compte = await comptes.login(identifiant, mdp);
  // Réussite : seul son propre compteur est effacé, pour qu'un compte valide n'aide pas à en deviner un autre.
  if (compte) { failures.delete(k); const f = failures.get(ip); if (f) f.count--; }
  return compte;
}
function addFailure(ip) {
  // Purge des entrées expirées pour que la table ne grossisse pas indéfiniment.
  if (failures.size > 10000) for (const [k, f] of failures) if (Date.now() - f.since > 15 * 60e3) failures.delete(k);
  const f = failures.get(ip);
  if (!f || Date.now() - f.since > 15 * 60e3) failures.set(ip, { count: 1, since: Date.now() });
  else f.count++;
}

// ---------- validation ----------
const str = (v, max) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
function validRelease(b) {
  if (!b || typeof b !== "object") return tr("Corps invalide.");
  if (!str(b.release, 60)) return tr("Numéro de release manquant ou trop long.");
  // Sinon l'id de l'URL (avec espaces) et l'id stocké (trimé) divergent : doublons possibles.
  if (b.release !== b.release.trim()) return tr("Le numéro de release ne doit ni commencer ni finir par un espace.");
  if (!str(b.version, 40)) return tr("Version {0} manquante.", settings.produit);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date || "")) return tr("Date invalide.");
  const statuts = [...envIds(), RETIREE];
  if (!statuts.includes(b.statut)) return tr("Statut invalide. Statuts possibles : {0}.", statuts.join(", "));
  if (!b.composants || typeof b.composants !== "object" || Array.isArray(b.composants)) return tr("Composants invalides.");
  const entries = Object.entries(b.composants);
  if (!entries.length || entries.length > 50) return tr("Entre 1 et 50 composants.");
  for (const [k, v] of entries) if (!str(k, 80) || !str(v, 60)) return tr("Composant ou version invalide : {0}", k);
  if (b.notes != null && (typeof b.notes !== "string" || b.notes.length > 2000)) return tr("Notes trop longues.");
  return null;
}

// ---------- validation des réglages ----------
const CTRL = /[\u0000-\u001f\u007f]/;
const ENV_ID = /^[a-z][a-z0-9-]{0,29}$/;      // slug stable, sert aussi de classe CSS
const SUFFIXE = /^[A-Za-z0-9._+-]{0,20}$/;
const COULEUR = /^#[0-9a-fA-F]{6}$/;          // forme stricte : aucune injection CSS possible
const JETONS = /\{(AAAA|MM|N|ENV)\}/g;

// Logo : vide, URL https (sans identifiants) ou chemin relatif au site (« /… », pas « //… »).
function validLogo(v) {
  if (v === "") return true;
  if (typeof v !== "string" || v.length > 500 || CTRL.test(v) || /[\s"'<>\\`]/.test(v)) return false;
  if (v.startsWith("/")) return !v.startsWith("//");
  try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; }
}
// Gabarit du numéro de release suggéré : {N} une fois exactement, {ENV} au plus une fois.
function templateProblem(t) {
  if (typeof t !== "string" || !t.trim() || t.length > 60) return tr("Gabarit de numéro de release manquant ou trop long (60 caractères max).");
  if (t.split("{N}").length !== 2) return tr("Le gabarit de numéro de release doit contenir {N} exactement une fois.");
  if (t.split("{ENV}").length > 2) return tr("Le gabarit de numéro de release contient {ENV} plusieurs fois.");
  if (!/^[A-Za-z0-9._+-]*$/.test(t.replace(JETONS, ""))) return tr("Gabarit : seuls les jetons {AAAA} {MM} {N} {ENV}, les lettres, les chiffres et . _ + - sont permis.");
  return null;
}
// Renvoie { error } ou { value } (réglages normalisés : espaces retirés, champs inconnus ignorés).
function validSettings(b) {
  const ko = error => ({ error });
  if (!b || typeof b !== "object" || Array.isArray(b)) return ko(tr("Corps invalide."));
  if (!str(b.produit, 60) || CTRL.test(b.produit)) return ko(tr("Nom du produit manquant ou trop long (60 caractères max)."));
  if (!Array.isArray(b.composants) || b.composants.length > 50) return ko(tr("Composants par défaut : une liste de 50 au maximum."));
  const composants = [];
  for (const c of b.composants) {
    if (!str(c, 80) || CTRL.test(c)) return ko(tr("Nom de composant invalide (1 à 80 caractères)."));
    if (composants.includes(c.trim())) return ko(tr("Composant en double : {0}", c.trim()));
    composants.push(c.trim());
  }
  if (typeof b.couleur !== "string" || !COULEUR.test(b.couleur)) return ko(tr("Couleur invalide : format #rrggbb attendu."));
  if (!validLogo(b.logo)) return ko(tr("Logo invalide : URL https://…, chemin commençant par / ou vide."));
  // Absente (réglages d'avant ce champ, ancien onglet) : la langue déjà réglée est gardée.
  const langue = b.langue ?? (settings ? settings.langue : "fr");
  if (!LANGS.includes(langue)) return ko(tr("Langue des messages invalide : fr ou en."));
  const n = b.numerotation;
  if (!n || typeof n !== "object" || Array.isArray(n)) return ko(tr("Numérotation invalide."));
  const tp = templateProblem(n.release); if (tp) return ko(tp);
  if (typeof n.version !== "string" || n.version.length > 40 || CTRL.test(n.version)) return ko(tr("Suggestion de version invalide (40 caractères max)."));
  const envs = b.environnements;
  if (!Array.isArray(envs) || envs.length < 2 || envs.length > 10) return ko(tr("Entre 2 et 10 environnements."));
  const out = [];
  for (const e of envs) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return ko(tr("Environnement invalide."));
    if (typeof e.id !== "string" || !ENV_ID.test(e.id)) return ko(tr("Identifiant d'environnement invalide : minuscules, chiffres et tirets, commençant par une lettre (30 max)."));
    if (!str(e.libelle, 40) || CTRL.test(e.libelle)) return ko(tr("Libellé manquant ou trop long (40 max) pour l'environnement {0}.", e.id));
    if (typeof e.suffixe !== "string" || !SUFFIXE.test(e.suffixe)) return ko(tr("Suffixe invalide pour l'environnement {0} : lettres, chiffres, . _ + - (20 max).", e.id));
    const libelle = e.libelle.trim();
    if (out.some(x => x.id === e.id)) return ko(tr("Environnement en double : {0}", e.id));
    if (out.some(x => x.libelle.toLowerCase() === libelle.toLowerCase())) return ko(tr("Libellé d'environnement en double : {0}", libelle));
    if (out.some(x => x.suffixe === e.suffixe)) return ko(tr("Deux environnements ont le même suffixe : leurs numéros se confondraient."));
    out.push({ id: e.id, libelle, suffixe: e.suffixe });
  }
  for (const id of ENV_REQUIS) if (!out.some(e => e.id === id)) return ko(tr("L'environnement « {0} » est obligatoire.", id));
  return { value: {
    produit: b.produit.trim(), composants, couleur: b.couleur.toLowerCase(), logo: b.logo, langue,
    numerotation: { release: n.release, version: n.version.trim() }, environnements: out,
  } };
}

// Type d'une image importée, d'après ses premiers octets (jamais d'après ce que dit le client). SVG refusé.
function imageType(buf) {
  if (buf.length > 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.length > 12 && buf.toString("latin1", 0, 4) === "RIFF" && buf.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  return null;
}
// Couleur du texte posé sur la couleur principale : blanc ou ardoise, selon le meilleur contraste (WCAG).
function onColor(hex) {
  const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
  const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0737 ? "#ffffff" : "#1d2b3a";
}
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- HTTP ----------
function send(res, status, body, headers = {}) {
  const json = body === undefined ? "" : JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers });
  res.end(json);
}
function readBody(req, max = 100 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", c => { size += c.length; if (size > max) { reject(new Error("too_large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(new Error("bad_json")); } });
    req.on("error", reject);
  });
}

// img-src : en plus du site, seule l'origine du logo configuré (URL https) est autorisée, pas tout https.
function securityHeaders() {
  let img = "'self' data:";
  if (settings.logo.startsWith("https://")) { try { img += " " + new URL(settings.logo).origin; } catch { /* validé à l'écriture */ } }
  return {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Content-Security-Policy": `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src ${img}; connect-src 'self'; frame-ancestors 'none'`,
  };
}
// Page d'accueil : nom du produit dans <title> et couleur principale injectés dès le premier rendu (pas de flash).
// Valeurs sûres : nom échappé, couleur validée (#rrggbb). Remplacements par fonction : « $ » n'est pas interprété.
function renderIndex(html) {
  return html
    .replace("<title>Releases</title>", () => "<title>Releases " + escHtml(settings.produit) + "</title>")
    .replace("</head>", () => `<style id="theme">:root{--blue:${settings.couleur};--on:${onColor(settings.couleur)}}</style>\n</head>`);
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json" };

async function serveStatic(req, res, pathname) {
  let rel;
  try { rel = pathname === "/" ? "index.html" : decodeURIComponent(pathname).replace(/^\/+/, ""); } catch { return send(res, 404, { error: tr("Introuvable") }); }
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, { error: tr("Introuvable") });
  try {
    let data = await fsp.readFile(file);
    if (rel === "index.html") data = renderIndex(data.toString("utf8"));
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache", ...securityHeaders() });
    res.end(req.method === "HEAD" ? undefined : data);
  } catch { send(res, 404, { error: tr("Introuvable") }); }
}

// Conflit d'édition : « base » est le « maj » de la version que la personne avait sous les yeux (release, patchnote,
// réglages, liste ou compte). Obligatoire pour modifier ou supprimer ; absente, elle signifie « cet objet n'existe pas ».
// Un objet sans « maj » (importé à la main, réglages d'amorçage) se modifie sans base.
const conflict = (actuelle, base) => ((actuelle && actuelle.maj) || null) !== (base || null);
// Nom de la personne à l'origine de la version actuelle (null : objet supprimé).
function who(objet, id, actuelle) {
  const a = journal.lastAuthor(objet, id, actuelle && actuelle.maj);
  return a ? a.nom : tr("quelqu'un d'autre");
}
const replyConflict = (res, actuelle, error) => send(res, 409, { conflit: true, actuelle: actuelle || null, error });
function sendConflict(res, id, actuelle) {
  const qui = who("release", id, actuelle);
  return replyConflict(res, actuelle, actuelle ? tr("La release {0} a été modifiée entre-temps par {1}.", id, qui) : tr("La release {0} a été supprimée entre-temps par {1}.", id, qui));
}

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;
  const ip = clientIp(req);

  if (p === "/api/health") return send(res, 200, { ok: true });
  if (p === "/api/me" && req.method === "GET") {
    const u = getUser(req);
    return send(res, 200, { authenticated: !!u, writable: comptes.count() > 0, compte: u ? profil(u) : null });
  }
  if (p === "/api/me/password") return handlePassword(req, res, ip);
  if (p === "/api/releases" && req.method === "GET") return send(res, 200, releases);

  if (p === "/api/login" && req.method === "POST") {
    if (!comptes.count()) return send(res, 503, { error: tr("Saisie désactivée : ADMIN_PASSWORD n'est pas configuré.") });
    const body = (await readBody(req).catch(() => null)) || {};
    const u = await tryPassword(ip, body.identifiant, body.password);
    if (u === "limite") return send(res, 429, { error: tr("Trop de tentatives. Réessaie dans 15 minutes.") });
    if (!u) return send(res, 401, { error: tr("Identifiant ou mot de passe incorrect.") });
    return send(res, 200, { ok: true, compte: profil(u) }, openSession(u));
  }
  if (p === "/api/logout" && req.method === "POST") return send(res, 200, { ok: true }, { "Set-Cookie": sessionCookie("", 0) });

  if (p === "/api/prod") return handleProd(req, res);

  if (p === "/api/settings") return handleSettings(req, res);
  if (p === "/api/logo") return handleLogo(req, res, url.searchParams.get("base"));

  if (await comptes.handle(req, res, p)) return;
  if (await notifications.handle(req, res, p, url.searchParams.get("base"))) return;

  if (p === "/api/patchnotes" && req.method === "GET") return send(res, 200, notes.map(({ composant, version, maj }) => ({ composant, version, maj })));
  const pm = p.match(/^\/api\/patchnotes\/([^/]+)\/([^/]+)$/);
  if (pm) return handleNote(req, res, pm, url.searchParams.get("base"));

  // Réservé aux personnes connectées : le journal garde le contenu supprimé ou corrigé.
  if (p === "/api/journal") {
    if (req.method !== "GET") return send(res, 405, { error: tr("Méthode non autorisée.") });
    const u = requireUser(req, res); if (!u) return;
    const release = url.searchParams.get("release"), objet = url.searchParams.get("objet");
    // Les changements de comptes ne sont montrés qu'aux administrateurs, comme les comptes eux-mêmes.
    const garder = e => (e.objet !== "compte" || u.role === "admin") && (!release || (!e.objet && e.release === release)) && (!objet || (e.objet || "release") === objet);
    return send(res, 200, await journal.read(garder, MAX_JOURNAL));
  }

  const m = p.match(/^\/api\/releases\/(.+)$/);
  if (m && (req.method === "PUT" || req.method === "DELETE")) {
    const u = requireUser(req, res); if (!u) return;
    if (req.method === "PUT" && !(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: tr("JSON attendu.") });
    let id;
    try { id = decodeURIComponent(m[1]); } catch { return send(res, 400, { error: tr("URL invalide.") }); }
    let idx = releases.findIndex(r => r.release === id);

    if (req.method === "DELETE") {
      if (idx < 0) return send(res, 404, { error: tr("Release introuvable.") });
      if (conflict(releases[idx], url.searchParams.get("base"))) return sendConflict(res, id, releases[idx]);
      journal.add(auteur(u), "suppression", releases[idx], null);
      releases.splice(idx, 1);
      await persist();
      return send(res, 200, { ok: true });
    }

    let body;
    try { body = await readBody(req); } catch { return send(res, 400, { error: tr("Corps JSON invalide.") }); }
    const problem = validRelease(body);
    if (problem) return send(res, 400, { error: problem });
    if (body.release !== id) return send(res, 400, { error: tr("Le numéro de release ne correspond pas à l'URL.") });
    // Position relue : la liste a pu changer pendant la réception du corps. Plus d'attente jusqu'à la modification.
    idx = releases.findIndex(r => r.release === id);
    if (body.create && idx >= 0) return send(res, 409, { error: tr("La release {0} existe déjà.", id) });
    if (conflict(releases[idx], body.base)) return sendConflict(res, id, releases[idx]);

    const rec = {
      release: body.release.trim(), version: body.version.trim(), date: body.date, statut: body.statut,
      composants: Object.fromEntries(Object.entries(body.composants).map(([k, v]) => [k.trim(), v.trim()])),
      notes: (body.notes || "").trim(), maj: new Date().toISOString(),
    };
    // L'ancienne prod change aussi de « maj » : un formulaire ouvert dessus ne peut pas la remettre en prod par erreur.
    if (rec.statut === "prod") releases.forEach((r, i) => {
      if (r.statut !== "prod" || r.release === rec.release) return;
      releases[i] = { ...r, statut: RETIREE, maj: rec.maj };
      journal.add(auteur(u), "retrait", r, releases[i], rec.release);
    });
    journal.add(auteur(u), idx >= 0 ? "modification" : "creation", releases[idx] || null, rec);
    if (idx >= 0) releases[idx] = rec; else releases.push(rec);
    await persist();
    return send(res, idx >= 0 ? 200 : 201, rec);
  }

  if (p.startsWith("/api/")) return send(res, 404, { error: tr("Route inconnue.") });
  if (req.method === "GET" || req.method === "HEAD") return serveStatic(req, res, p);
  return send(res, 405, { error: tr("Méthode non autorisée.") });
}

// ---------- API publique de la prod (voir docs/prod-api.md) ----------
// Lecture seule, sans session : CORS ouvert (« * ») pour qu'un dashboard hébergé ailleurs l'appelle
// directement depuis le navigateur. Jamais d'Access-Control-Allow-Credentials : le cookie de session
// n'est ni lu ni exposé ici. Les autres routes (login, écritures, réglages…) n'ont aucun en-tête CORS.
const CORS = Object.freeze({
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "If-None-Match",
  "Access-Control-Expose-Headers": "ETag",
  "Access-Control-Max-Age": "86400",
});
const pnPath = (c, v) => "/api/patchnotes/" + encodeURIComponent(c) + "/" + encodeURIComponent(v);
// Release en prod. Le serveur garantit qu'il n'y en a qu'une ; par prudence (données importées à la main),
// on prend la plus récente, avec le même tri que l'interface (date puis numéro, décroissants).
function currentProd() {
  const prods = releases.filter(r => r.statut === "prod");
  prods.sort((a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.release).localeCompare(String(a.release), "fr", { numeric: true }));
  return prods[0] || null;
}
// Description publique de la prod. « liste » : composants dans l'ordre des composants par défaut
// (réglages), puis les autres dans l'ordre du manifeste ; « patchnote » : URL relative ou null.
function prodBody() {
  const r = currentProd();
  if (!r) return { produit: settings.produit, prod: null };
  const comp = r.composants || {};
  const noms = [...settings.composants.filter(c => Object.hasOwn(comp, c)), ...Object.keys(comp).filter(c => !settings.composants.includes(c))];
  const liste = noms.map(c => ({
    composant: c, version: comp[c],
    patchnote: notes.some(n => n.composant === c && n.version === comp[c]) ? pnPath(c, comp[c]) : null,
  }));
  return { produit: settings.produit, prod: { release: r.release, version: r.version, date: r.date, notes: r.notes || "", maj: r.maj || null, composants: comp, liste } };
}
// Réponse JSON avec ETag (empreinte du corps) : 304 sans corps si le client a déjà cette version.
// Pas de Last-Modified : le corps dépend aussi des réglages et des patchnotes (dont les suppressions),
// aucune date unique ne le résume de façon fiable.
function sendCached(req, res, status, body) {
  const json = JSON.stringify(body);
  const etag = '"' + crypto.createHash("sha256").update(json).digest("base64url").slice(0, 27) + '"';
  const headers = { ...CORS, "Cache-Control": "no-cache", ETag: etag, "X-Content-Type-Options": "nosniff" };
  const inm = String(req.headers["if-none-match"] || "");
  if (inm && inm.split(",").some(t => { t = t.trim(); return t === "*" || t.replace(/^W\//, "") === etag; })) {
    res.writeHead(304, headers);
    return res.end();
  }
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...headers });
  res.end(req.method === "HEAD" ? undefined : json);
}
// GET /api/prod : toute la release en prod (200, « prod: null » s'il n'y en a pas).
function handleProd(req, res) {
  if (req.method === "OPTIONS") { res.writeHead(204, { ...CORS, "Content-Length": "0" }); return res.end(); }
  const cors = { ...CORS, "X-Content-Type-Options": "nosniff" };
  if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, { error: tr("Méthode non autorisée : API en lecture seule.") }, { ...cors, Allow: "GET, HEAD, OPTIONS" });
  return sendCached(req, res, 200, prodBody());
}

// Patchnote d'un composant dans une version : GET libre, PUT { markdown } et DELETE protégés.
function noteConflict(res, id, actuelle) {
  const qui = who("patchnote", id, actuelle);
  return replyConflict(res, actuelle, actuelle ? tr("Cette patchnote a été modifiée entre-temps par {0}.", qui) : tr("Cette patchnote a été supprimée entre-temps par {0}.", qui));
}
async function handleNote(req, res, pm, base) {
  let composant, version;
  try { composant = decodeURIComponent(pm[1]); version = decodeURIComponent(pm[2]); } catch { return send(res, 400, { error: tr("URL invalide.") }); }
  if (!str(composant, 80) || !str(version, 60) || composant !== composant.trim() || version !== version.trim()) return send(res, 400, { error: tr("Composant ou version invalide.") });
  const find = () => notes.findIndex(n => n.composant === composant && n.version === version);
  let idx = find();
  const cible = { objet: "patchnote", id: composant + "\n" + version, nom: composant + " " + version };
  const taille = n => n ? { caracteres: n.markdown.length } : null; // le texte n'est pas recopié dans le journal

  if (req.method === "GET") return idx < 0 ? send(res, 404, { error: tr("Aucune patchnote pour cette version.") }) : send(res, 200, notes[idx]);
  if (req.method !== "PUT" && req.method !== "DELETE") return send(res, 405, { error: tr("Méthode non autorisée.") });
  const u = requireUser(req, res); if (!u) return;

  if (req.method === "DELETE") {
    if (idx < 0) return send(res, 404, { error: tr("Aucune patchnote pour cette version.") });
    if (conflict(notes[idx], base)) return noteConflict(res, cible.id, notes[idx]);
    journal.addObjet(auteur(u), "suppression", cible, null, taille(notes[idx]), null);
    notes.splice(idx, 1);
    await persistNotes();
    return send(res, 200, { ok: true });
  }

  if (!(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: tr("JSON attendu.") });
  let body;
  // marge pour l'encodage JSON (échappements, caractères multi-octets)
  try { body = await readBody(req, MAX_NOTE * 4); }
  catch (e) { return e.message === "too_large" ? send(res, 413, { error: tr("Patchnote trop volumineuse (200 Ko max).") }) : send(res, 400, { error: tr("Corps JSON invalide.") }); }
  if (typeof body.markdown !== "string" || !body.markdown.trim()) return send(res, 400, { error: tr("Patchnote vide.") });
  if (body.markdown.length > MAX_NOTE) return send(res, 413, { error: tr("Patchnote trop volumineuse (200 Ko max).") });

  // Position relue : la liste a pu changer pendant la réception du corps.
  idx = find();
  if (conflict(notes[idx], body.base)) return noteConflict(res, cible.id, notes[idx]);
  const rec = { composant, version, markdown: body.markdown, maj: new Date().toISOString() };
  journal.addObjet(auteur(u), idx >= 0 ? "modification" : "creation", cible, rec.maj, taille(notes[idx]), taille(rec));
  if (idx >= 0) notes[idx] = rec; else notes.push(rec);
  await persistNotes();
  return send(res, idx >= 0 ? 200 : 201, rec);
}

// Applique de nouveaux réglages. Le journal ne garde que les champs qui changent ; sans changement, rien n'est écrit.
async function changeSettings(u, value) {
  const champs = Object.keys(value).filter(k => k !== "maj" && JSON.stringify(value[k]) !== JSON.stringify(settings[k]));
  if (!champs.length) return;
  const pick = s => Object.fromEntries(champs.map(k => [k, s[k]]));
  const maj = new Date().toISOString();
  journal.addObjet(auteur(u), "modification", REGLAGES, maj, pick(settings), pick(value));
  settings = { ...value, maj };
  await persistSettings();
}
const REGLAGES = { objet: "reglages", id: "reglages", nom: "" };
const settingsConflict = res => replyConflict(res, settings, tr("Les paramètres ont été modifiés entre-temps par {0}.", who("reglages", "reglages", settings)));

// Réglages du produit : GET libre (l'interface publique en a besoin), PUT réservé aux administrateurs (JSON).
async function handleSettings(req, res) {
  if (req.method === "GET") return send(res, 200, settings);
  if (req.method !== "PUT") return send(res, 405, { error: tr("Méthode non autorisée.") });
  const u = requireUser(req, res, true); if (!u) return;
  if (!(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: tr("JSON attendu.") });
  let body;
  try { body = await readBody(req, 20 * 1024); }
  catch (e) { return e.message === "too_large" ? send(res, 413, { error: tr("Réglages trop volumineux.") }) : send(res, 400, { error: tr("Corps JSON invalide.") }); }
  const v = validSettings(body);
  if (v.error) return send(res, 400, { error: v.error });
  if (conflict(settings, body.base)) return settingsConflict(res);
  // Un environnement encore utilisé ne peut pas disparaître : ses releases auraient un statut inconnu.
  for (const e of settings.environnements) {
    if (v.value.environnements.some(x => x.id === e.id)) continue;
    const n = releases.filter(r => r.statut === e.id).length;
    if (n) return send(res, 409, { error: trn(n, "Impossible de supprimer l'environnement « {0} » : {1} release l'utilise encore. Change d'abord son statut ou supprime-la.", "Impossible de supprimer l'environnement « {0} » : {1} releases l'utilisent encore. Change d'abord leur statut ou supprime-les.", e.libelle, n) });
  }
  await changeSettings(u, v.value);
  return send(res, 200, settings);
}

// Logo importé : GET libre ; PUT { data: "<base64>" } (PNG, JPEG ou WebP, 200 Ko max) et DELETE réservés aux administrateurs.
async function handleLogo(req, res, base) {
  if (req.method === "GET" || req.method === "HEAD") {
    let buf;
    try { buf = await fsp.readFile(LOGO_FILE); } catch { return send(res, 404, { error: tr("Aucun logo importé.") }); }
    const type = imageType(buf);
    if (!type) return send(res, 404, { error: tr("Aucun logo importé.") });
    res.writeHead(200, {
      "Content-Type": type, "Content-Length": buf.length, "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    return res.end(req.method === "HEAD" ? undefined : buf);
  }
  if (req.method !== "PUT" && req.method !== "DELETE") return send(res, 405, { error: tr("Méthode non autorisée.") });
  const u = requireUser(req, res, true); if (!u) return;

  if (req.method === "DELETE") {
    if (conflict(settings, base)) return settingsConflict(res);
    await enqueue(() => fsp.rm(LOGO_FILE, { force: true }));
    if (settings.logo.startsWith("/api/logo")) await changeSettings(u, { ...settings, logo: "" });
    return send(res, 200, settings);
  }

  if (!(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: tr("JSON attendu.") });
  let body;
  // base64 : 4 caractères pour 3 octets, plus une marge pour l'enveloppe JSON
  try { body = await readBody(req, Math.ceil(MAX_LOGO * 4 / 3) + 1024); }
  catch (e) { return e.message === "too_large" ? send(res, 413, { error: tr("Image trop volumineuse (200 Ko max).") }) : send(res, 400, { error: tr("Corps JSON invalide.") }); }
  if (typeof body.data !== "string" || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.data)) return send(res, 400, { error: tr("Image attendue (base64).") });
  const buf = Buffer.from(body.data, "base64");
  if (buf.length > MAX_LOGO) return send(res, 413, { error: tr("Image trop volumineuse (200 Ko max).") });
  if (!imageType(buf)) return send(res, 400, { error: tr("Format refusé : PNG, JPEG ou WebP uniquement (pas de SVG).") });
  if (conflict(settings, body.base)) return settingsConflict(res);
  await writeAtomic(LOGO_FILE, buf);
  // ?v= : change à chaque import, pour que les navigateurs ne gardent pas l'ancienne image.
  await changeSettings(u, { ...settings, logo: "/api/logo?v=" + Date.now() });
  return send(res, 200, settings);
}

// Changer son propre mot de passe. Les autres sessions du compte sont coupées, celle-ci est renouvelée.
async function handlePassword(req, res, ip) {
  if (req.method !== "PUT") return send(res, 405, { error: tr("Méthode non autorisée.") });
  const u = requireUser(req, res); if (!u) return;
  if (!(req.headers["content-type"] || "").startsWith("application/json")) return send(res, 415, { error: tr("JSON attendu.") });
  const body = (await readBody(req, 8192).catch(() => null)) || {};
  const pb = passwordProblem(body.nouveau);
  if (pb) return send(res, 400, { error: pb });
  const ok = await tryPassword(ip, u.identifiant, body.actuel);
  if (ok === "limite") return send(res, 429, { error: tr("Trop de tentatives. Réessaie dans 15 minutes.") });
  if (!ok) return send(res, 400, { error: tr("Mot de passe actuel incorrect.") });
  return send(res, 200, { ok: true }, openSession(await comptes.setPassword(u.id, body.nouveau)));
}

const comptes = createComptes({ dataDir: DATA_DIR, send, readBody, writeJson, getUser, auteur, openSession, journal, conflict, replyConflict, who });
// Mot de passe administrateur perdu : « node server.js reset-admin », serveur arrêté (voir README, Comptes).
if (process.argv[2] === "reset-admin") {
  if (!ADMIN_PASSWORD) { console.error("[erreur] ADMIN_PASSWORD non défini."); process.exit(1); }
  comptes.resetAdmin(ADMIN_PASSWORD);
  console.log("[info] Compte « admin » réinitialisé avec le mot de passe ADMIN_PASSWORD.");
  process.exit(0);
}

const notifications = createNotificationsApi({
  dataDir: DATA_DIR, send, readBody, getUser, auteur, writeJson, journal, conflict, replyConflict, who,
  getSettings: () => settings, getReleases: () => releases, getNotes: () => notes,
  smtp: SMTP, publicUrl: PUBLIC_URL, allowInsecure: NOTIFY_ALLOW_INSECURE_LOCAL,
});

loadStore();
comptes.load(ADMIN_PASSWORD);
if (!comptes.count()) console.warn("[warn] ADMIN_PASSWORD non défini et aucun compte : la saisie est désactivée (lecture seule).");
journal.load();
notifications.load();
for (const r of releases) if (![...envIds(), RETIREE].includes(r.statut)) console.warn(`[warn] Release ${r.release} : statut « ${r.statut} » absent des environnements configurés.`);
const server = http.createServer((req, res) => {
  withLang(req, () => handle(req, res).catch(err => { console.error(err); if (!res.headersSent) send(res, 500, { error: tr("Erreur serveur.") }); }));
});
server.listen(PORT, () => console.log(`[info] ShipLog sur http://localhost:${PORT} (données : ${DATA_FILE})`));
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { server.close(); queue.finally(() => process.exit(0)); });
