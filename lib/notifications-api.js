"use strict";
// Routes /api/notifications/* : listes de destinataires (data/notifications.json), aperçu, envoi, test.
// Session exigée partout. Les listes contiennent des adresses de clients et des URL de webhook (secrets) :
// seul un administrateur les voit et les modifie. Un éditeur envoie, avec des adresses masquées. Écritures et envois : session + Content-Type JSON, comme le reste de l'API.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const notify = require("./notify.js");
const { tr } = require("./lang.js");

const MAX_HISTORIQUE = 200;

// deps : { dataDir, send, readBody, getUser, auteur, writeJson, journal, conflict, replyConflict, who, getSettings, getReleases, getNotes, smtp, publicUrl, allowInsecure }
function createNotificationsApi(deps) {
  const { send, readBody, getUser, auteur, writeJson, journal, conflict, replyConflict, who, getSettings, getReleases, getNotes, smtp, publicUrl, allowInsecure } = deps;
  const FILE = path.join(deps.dataDir, "notifications.json");
  let store = { listes: [], historique: [] };
  let busy = false; // un seul envoi à la fois (anti-abus, et évite les doublons en cas de double clic)

  function load() {
    if (!fs.existsSync(FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(FILE, "utf8")); // fichier illisible : on refuse de démarrer (pas d'écrasement)
    store = {
      listes: Array.isArray(parsed.listes) ? parsed.listes : [],
      historique: Array.isArray(parsed.historique) ? parsed.historique : [],
    };
  }
  // Vue d'un éditeur : canal de chaque destinataire (pour le résumé et le nombre), sans adresse ni libellé.
  const vueListe = (l, admin) => admin ? l : { id: l.id, nom: l.nom, maj: l.maj, destinataires: l.destinataires.map(d => ({ type: d.type })) };
  const maskEmail = a => a.slice(0, 1) + "…" + a.slice(a.indexOf("@"));
  const vueResultat = (r, admin) => admin || r.type !== "email" ? r : { ...r, destinataire: maskEmail(r.destinataire), message: String(r.message).replace(new RegExp(r.destinataire.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), () => maskEmail(r.destinataire)) };
  // Journal d'une liste : nom, nombre de destinataires par canal et nombre de changements. Jamais d'adresse ni d'URL.
  function logListe(u, action, id, avant, apres) {
    const resume = l => l && { nom: l.nom, canaux: l.destinataires.reduce((n, d) => ({ ...n, [d.type]: (n[d.type] || 0) + 1 }), {}) };
    const cles = l => new Map((l ? l.destinataires : []).map(d => [d.type + "\n" + d.valeur, d.libelle]));
    const a = cles(avant), b = cles(apres), r = resume(apres);
    if (r && avant) Object.assign(r, { ajoutes: [...b.keys()].filter(k => !a.has(k)).length, retires: [...a.keys()].filter(k => !b.has(k)).length, libelles: [...b].filter(([k, v]) => a.has(k) && a.get(k) !== v).length });
    journal.addObjet(auteur(u), action, { objet: "liste", id, nom: (apres || avant).nom }, apres ? apres.maj : null, resume(avant), r);
  }
  const persist = () => writeJson(FILE, store);

  const jsonOnly = req => (req.headers["content-type"] || "").startsWith("application/json");
  async function body(req, res, max = 200 * 1024) {
    try { return await readBody(req, max); }
    catch (e) { send(res, e.message === "too_large" ? 413 : 400, { error: e.message === "too_large" ? tr("Corps trop volumineux.") : tr("Corps JSON invalide.") }); return null; }
  }

  function content(r, test = false) {
    const s = getSettings();
    return notify.buildContent({
      produit: s.produit, couleur: s.couleur, langue: s.langue, release: r, test, publicUrl,
      precedente: test ? null : notify.previousProd(getReleases(), r),
      notes: getNotes(),
    });
  }
  // Release à notifier : seule la release actuellement en production.
  function prodRelease(id, res) {
    if (typeof id !== "string" || !id) { send(res, 400, { error: tr("Release manquante.") }); return null; }
    const r = getReleases().find(x => x.release === id);
    if (!r) { send(res, 404, { error: tr("Release introuvable.") }); return null; }
    if (r.statut !== "prod") { send(res, 400, { error: tr("Seule la release en production peut être notifiée.") }); return null; }
    return r;
  }

  // Renvoie true si la route a été traitée.
  async function handle(req, res, p, base) {
    if (p !== "/api/notifications" && !p.startsWith("/api/notifications/")) return false;
    const u = getUser(req), admin = !!u && u.role === "admin";
    if (!u) { send(res, 401, { error: tr("Connexion requise.") }); return true; }
    if (!admin && /^\/api\/notifications\/(listes|tester)(\/|$)/.test(p)) { send(res, 403, { error: tr("Action réservée aux administrateurs.") }); return true; }
    if ((req.method === "POST" || req.method === "PUT") && !jsonOnly(req)) { send(res, 415, { error: tr("JSON attendu.") }); return true; }

    if (p === "/api/notifications" && req.method === "GET") {
      // Configuration SMTP jamais renvoyée : seulement si l'e-mail est disponible.
      send(res, 200, { listes: store.listes.map(l => vueListe(l, admin)), historique: store.historique.slice(-50).reverse(), email: !!smtp, lienPublic: !!publicUrl });
      return true;
    }

    if (p === "/api/notifications/listes" && req.method === "POST") {
      if (store.listes.length >= notify.MAX_LISTES) { send(res, 400, { error: tr("Nombre maximal de listes atteint ({0}).", notify.MAX_LISTES) }); return true; }
      const b = await body(req); if (!b) return true;
      const v = notify.validList(b, store.listes, allowInsecure);
      if (v.error) { send(res, 400, { error: v.error }); return true; }
      const liste = { id: crypto.randomUUID(), ...v.value, maj: new Date().toISOString() };
      store.listes.push(liste);
      logListe(u, "creation", liste.id, null, liste);
      await persist();
      send(res, 201, liste);
      return true;
    }

    const lm = p.match(/^\/api\/notifications\/listes\/([0-9a-f-]{36})$/);
    if (lm && (req.method === "PUT" || req.method === "DELETE")) {
      const find = () => store.listes.findIndex(l => l.id === lm[1]);
      const introuvable = () => { send(res, 404, { error: tr("Liste introuvable.") }); return true; };
      const listConflict = l => { replyConflict(res, l, tr("Cette liste a été modifiée entre-temps par {0}.", who("liste", l.id, l))); return true; };
      let idx = find();
      if (idx < 0) return introuvable();
      if (req.method === "DELETE") {
        if (conflict(store.listes[idx], base)) return listConflict(store.listes[idx]);
        logListe(u, "suppression", lm[1], store.listes[idx], null);
        store.listes.splice(idx, 1);
        await persist();
        send(res, 200, { ok: true });
        return true;
      }
      const b = await body(req); if (!b) return true;
      // Position relue : la liste a pu être déplacée ou supprimée pendant la réception du corps.
      idx = find();
      if (idx < 0) return introuvable();
      const v = notify.validList(b, store.listes.filter((_, i) => i !== idx), allowInsecure);
      if (v.error) { send(res, 400, { error: v.error }); return true; }
      const avant = store.listes[idx];
      if (conflict(avant, b.base)) return listConflict(avant);
      store.listes[idx] = { id: lm[1], ...v.value, maj: new Date().toISOString() };
      logListe(u, "modification", lm[1], avant, store.listes[idx]);
      await persist();
      send(res, 200, store.listes[idx]);
      return true;
    }

    if (p === "/api/notifications/apercu" && req.method === "POST") {
      const b = await body(req, 4096); if (!b) return true;
      const r = prodRelease(b.release, res); if (!r) return true;
      const c = content(r);
      send(res, 200, { sujet: c.sujet, texte: c.texte, html: c.html });
      return true;
    }

    if (p === "/api/notifications/envoyer" && req.method === "POST") {
      const b = await body(req, 16 * 1024); if (!b) return true;
      const r = prodRelease(b.release, res); if (!r) return true;
      if (!Array.isArray(b.listes) || !b.listes.length || b.listes.length > notify.MAX_LISTES) { send(res, 400, { error: tr("Choisis au moins une liste.") }); return true; }
      const listes = [];
      for (const id of b.listes) {
        const l = store.listes.find(x => x.id === id);
        if (!l) { send(res, 400, { error: tr("Liste introuvable (supprimée entre-temps ?).") }); return true; }
        if (!listes.includes(l)) listes.push(l);
      }
      // Dédoublonnage : une personne présente dans deux listes ne reçoit qu'un message.
      const dest = new Map();
      for (const l of listes) for (const d of l.destinataires) {
        const k = d.type + "\n" + d.valeur;
        if (dest.has(k)) dest.get(k).listes.push(l.nom); else dest.set(k, { ...d, listes: [l.nom] });
      }
      if (!dest.size) { send(res, 400, { error: tr("Les listes choisies sont vides.") }); return true; }
      if (dest.size > notify.MAX_ENVOI) { send(res, 400, { error: tr("Trop de destinataires pour un envoi ({0} au maximum).", notify.MAX_ENVOI) }); return true; }
      if (busy) { send(res, 409, { error: tr("Un envoi est déjà en cours. Réessaie dans un instant.") }); return true; }
      busy = true;
      try {
        const c = content(r);
        const resultats = await notify.deliver([...dest.values()], c, { smtp, allowInsecure });
        const succes = resultats.filter(x => x.ok).length, echecs = resultats.length - succes;
        store.historique.push({ date: new Date().toISOString(), release: r.release, version: r.version, listes: listes.map(l => l.nom), succes, echecs, auteur: auteur(u) });
        if (store.historique.length > MAX_HISTORIQUE) store.historique.splice(0, store.historique.length - MAX_HISTORIQUE);
        await persist();
        send(res, 200, { sujet: c.sujet, succes, echecs, resultats: resultats.map(x => vueResultat(x, admin)) });
      } finally { busy = false; }
      return true;
    }

    if (p === "/api/notifications/tester" && req.method === "POST") {
      const b = await body(req, 8192); if (!b) return true;
      const v = notify.validRecipient(b, allowInsecure);
      if (v.error) { send(res, 400, { error: v.error }); return true; }
      if (busy) { send(res, 409, { error: tr("Un envoi est déjà en cours. Réessaie dans un instant.") }); return true; }
      busy = true;
      try {
        const prod = getReleases().find(x => x.statut === "prod");
        const today = new Date().toISOString().slice(0, 10);
        const c = content(prod || { release: "exemple", version: "", date: today, composants: {} }, true);
        const [r] = await notify.deliver([v.value], c, { smtp, allowInsecure });
        send(res, 200, r);
      } finally { busy = false; }
      return true;
    }

    send(res, 405, { error: tr("Méthode non autorisée.") });
    return true;
  }

  return { load, handle };
}

module.exports = { createNotificationsApi };
