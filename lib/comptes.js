"use strict";
// Comptes nominatifs (data/comptes.json) : connexion, rôles et routes /api/comptes (administrateurs).
// Compte : { id, identifiant, nom, role, actif, hash, serie, maj }. « serie » change avec le mot de passe
// et à la désactivation : les sessions déjà ouvertes sont alors refusées.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { promisify } = require("node:util");
const { tr } = require("./lang.js");

const scrypt = promisify(crypto.scrypt);
const ROLES = ["admin", "editeur"];
const MAX_COMPTES = 100;
const MDP_MIN = 10, MDP_MAX = 200;
const IDENTIFIANT = /^[a-z0-9][a-z0-9._-]{0,39}$/;
const CTRL = /[\u0000-\u001f\u007f]/;

// Empreinte « scrypt$N$r$p$sel$clé » : les paramètres sont relus à la vérification, ils peuvent donc évoluer.
const P = { N: 2 ** 15, r: 8, p: 3 }, MAXMEM = 128 * 1024 * 1024;
const format = (sel, cle) => ["scrypt", P.N, P.r, P.p, sel.toString("base64url"), cle.toString("base64url")].join("$");
async function hashPassword(mdp) {
  const sel = crypto.randomBytes(16);
  return format(sel, await scrypt(mdp, sel, 32, { ...P, maxmem: MAXMEM }));
}
function hashPasswordSync(mdp) {
  const sel = crypto.randomBytes(16);
  return format(sel, crypto.scryptSync(mdp, sel, 32, { ...P, maxmem: MAXMEM }));
}
async function verify(mdp, hash) {
  const [, N, r, p, sel, cle] = hash.split("$");
  const attendu = Buffer.from(cle, "base64url");
  const lu = await scrypt(mdp, Buffer.from(sel, "base64url"), attendu.length, { N: +N, r: +r, p: +p, maxmem: MAXMEM });
  return crypto.timingSafeEqual(lu, attendu);
}
// Vérifiée quand l'identifiant n'existe pas : le temps de réponse ne révèle pas les comptes existants.
const LEURRE = format(Buffer.alloc(16), Buffer.alloc(32));

const newSerie = () => crypto.randomBytes(9).toString("base64url");
const newCompte = (identifiant, nom, role, hash) => ({ id: crypto.randomUUID(), identifiant, nom, role, actif: true, hash, serie: newSerie(), maj: new Date().toISOString() });
const normId = v => typeof v === "string" ? v.trim().toLowerCase() : "";
// Ce que l'API renvoie : jamais l'empreinte ni la série.
const publicCompte = c => ({ id: c.id, identifiant: c.identifiant, nom: c.nom, role: c.role, actif: c.actif, maj: c.maj });
const passwordProblem = v => typeof v !== "string" || v.length < MDP_MIN || v.length > MDP_MAX ? tr("Mot de passe : {0} à {1} caractères.", MDP_MIN, MDP_MAX) : null;

// deps : { dataDir, send, readBody, writeJson, getUser, auteur, openSession(compte) → en-têtes, journal, conflict, replyConflict, who }
function createComptes({ dataDir, send, readBody, writeJson, getUser, auteur, openSession, journal, conflict, replyConflict, who }) {
  const FILE = path.join(dataDir, "comptes.json");
  let comptes = [];

  const saveSync = () => { fs.writeFileSync(FILE + ".tmp", JSON.stringify(comptes, null, 2)); fs.renameSync(FILE + ".tmp", FILE); };
  const persist = () => writeJson(FILE, comptes);
  function read() {
    if (!fs.existsSync(FILE)) return false;
    const lus = JSON.parse(fs.readFileSync(FILE, "utf8")); // illisible : on refuse de démarrer (pas d'écrasement)
    const ok = c => c && typeof c.id === "string" && IDENTIFIANT.test(c.identifiant) && typeof c.nom === "string" && ROLES.includes(c.role) && typeof c.actif === "boolean" && typeof c.serie === "string" && /^scrypt(\$\d+){3}(\$[\w-]+){2}$/.test(c.hash);
    if (!Array.isArray(lus) || !lus.every(ok)) throw new Error("Comptes invalides dans " + FILE);
    comptes = lus;
    return true;
  }
  // Premier démarrage : ADMIN_PASSWORD crée le compte « admin », puis ne sert plus.
  function load(motDePasse) {
    if (read() || !motDePasse) return;
    comptes = [newCompte("admin", "Admin", "admin", hashPasswordSync(motDePasse))];
    saveSync();
    console.log("[info] Compte « admin » créé avec le mot de passe ADMIN_PASSWORD.");
  }
  // Secours (node server.js reset-admin) : le compte « admin » redevient actif, administrateur, avec ADMIN_PASSWORD.
  function resetAdmin(motDePasse) {
    read();
    const hash = hashPasswordSync(motDePasse), i = comptes.findIndex(c => c.identifiant === "admin");
    if (i < 0) comptes.push(newCompte("admin", "Admin", "admin", hash));
    else comptes[i] = { ...comptes[i], role: "admin", actif: true, hash, serie: newSerie(), maj: new Date().toISOString() };
    saveSync();
  }

  const session = (id, serie) => comptes.find(c => c.id === id && c.serie === serie && c.actif) || null;
  async function login(identifiant, mdp) {
    const c = comptes.find(x => x.identifiant === normId(identifiant) && x.actif);
    const ok = await verify(typeof mdp === "string" ? mdp.slice(0, 1000) : "", c ? c.hash : LEURRE);
    // Relu après l'attente : le compte a pu être désactivé ou changer de mot de passe pendant la vérification.
    return ok && c ? session(c.id, c.serie) : null;
  }
  // Journal : nom, rôle, état et « mot de passe changé », jamais le mot de passe ni son empreinte.
  const resume = c => ({ nom: c.nom, role: c.role, actif: c.actif });
  const cible = c => ({ objet: "compte", id: c.id, nom: c.identifiant });
  async function setPassword(id, mdp) {
    const hash = await hashPassword(mdp), i = comptes.findIndex(c => c.id === id);
    const c = comptes[i] = { ...comptes[i], hash, serie: newSerie(), maj: new Date().toISOString() };
    journal.addObjet(auteur(c), "modification", cible(c), c.maj, resume(c), { ...resume(c), motDePasse: true });
    await persist();
    return c;
  }

  function champs(b) {
    if (typeof b.nom !== "string" || !b.nom.trim() || b.nom.trim().length > 60 || CTRL.test(b.nom)) return tr("Nom manquant ou trop long (60 caractères max).");
    if (!ROLES.includes(b.role)) return tr("Rôle invalide : admin ou editeur.");
    return null;
  }

  // Renvoie true si la route a été traitée.
  async function handle(req, res, p) {
    const m = p.match(/^\/api\/comptes(?:\/([0-9a-f-]{36}))?$/);
    if (!m) return false;
    const reply = (...a) => { send(res, ...a); return true; };
    const moi = getUser(req);
    if (!moi) return reply(401, { error: tr("Connexion requise.") });
    if (moi.role !== "admin") return reply(403, { error: tr("Action réservée aux administrateurs.") });
    if (!m[1] && req.method === "GET") return reply(200, comptes.map(publicCompte));
    if (req.method !== (m[1] ? "PUT" : "POST")) return reply(405, { error: tr("Méthode non autorisée.") });
    if (!(req.headers["content-type"] || "").startsWith("application/json")) return reply(415, { error: tr("JSON attendu.") });
    let b;
    try { b = await readBody(req, 8192); } catch { return reply(400, { error: tr("Corps JSON invalide.") }); }
    if (!b || typeof b !== "object") return reply(400, { error: tr("Corps invalide.") });
    const ko = champs(b); if (ko) return reply(400, { error: ko });
    const nom = b.nom.trim();

    if (!m[1]) {
      const identifiant = normId(b.identifiant);
      if (!IDENTIFIANT.test(identifiant)) return reply(400, { error: tr("Identifiant invalide : lettres sans accent, chiffres, point, tiret ou _ (40 max).") });
      const pb = passwordProblem(b.password); if (pb) return reply(400, { error: pb });
      const hash = await hashPassword(b.password);
      // Contrôles faits après l'attente : une autre création a pu passer entre-temps.
      if (comptes.length >= MAX_COMPTES) return reply(400, { error: tr("Nombre maximal de comptes atteint ({0}).", MAX_COMPTES) });
      if (comptes.some(c => c.identifiant === identifiant)) return reply(409, { error: tr("L'identifiant {0} existe déjà.", identifiant) });
      const c = newCompte(identifiant, nom, b.role, hash);
      comptes.push(c);
      journal.addObjet(auteur(moi), "creation", cible(c), c.maj, null, resume(c));
      await persist();
      return reply(201, publicCompte(c));
    }

    if (typeof b.actif !== "boolean") return reply(400, { error: tr("Corps invalide.") });
    const nouveau = b.password !== undefined && b.password !== "";
    if (nouveau) { const pb = passwordProblem(b.password); if (pb) return reply(400, { error: pb }); }
    const hash = nouveau ? await hashPassword(b.password) : null;
    const i = comptes.findIndex(c => c.id === m[1]);
    if (i < 0) return reply(404, { error: tr("Compte introuvable.") });
    if (conflict(comptes[i], b.base)) { replyConflict(res, publicCompte(comptes[i]), tr("Ce compte a été modifié entre-temps par {0}.", who("compte", m[1], comptes[i]))); return true; }
    if (!(b.role === "admin" && b.actif) && !comptes.some((c, j) => j !== i && c.role === "admin" && c.actif)) return reply(409, { error: tr("Il faut garder au moins un administrateur actif.") });
    const avant = comptes[i];
    const c = comptes[i] = { ...avant, nom, role: b.role, actif: b.actif, maj: new Date().toISOString(), ...(hash ? { hash } : {}), ...(hash || (avant.actif && !b.actif) ? { serie: newSerie() } : {}) };
    journal.addObjet(auteur(moi), "modification", cible(c), c.maj, resume(avant), { ...resume(c), ...(hash ? { motDePasse: true } : {}) });
    await persist();
    // Son propre mot de passe : la session en cours est renouvelée au lieu d'être coupée.
    return reply(200, publicCompte(c), hash && c.actif && c.id === moi.id ? openSession(c) : {});
  }

  return { load, resetAdmin, session, login, setPassword, handle, count: () => comptes.length };
}

module.exports = { createComptes, hashPasswordSync, newCompte, passwordProblem };
