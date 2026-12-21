"use strict";
// Journal des modifications de releases : data/journal.jsonl, un objet JSON par ligne, ajouts seuls.
// Entrée : { date, auteur: { identifiant, nom }, action, release, avant, apres[, cause] } (pas d'auteur avant les comptes) ; action : creation, modification,
// retrait (ancienne prod remplacée, « cause » = release qui la remplace) ou suppression.

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

function createJournal(dataDir) {
  const FILE = path.join(dataDir, "journal.jsonl");
  let attente = []; // entrées pas encore sur disque : réessayées à l'écriture suivante si l'ajout échoue

  // Dernier changement connu de chaque release : { maj, auteur }, pour dire qui est à l'origine d'un conflit.
  const derniers = new Map();
  const retenir = e => derniers.set(e.release, { maj: e.apres ? e.apres.maj : null, auteur: e.auteur || null });

  // Le fichier est recréé au démarrage : après une restauration avec « docker cp », il appartient à root
  // et l'ajout serait refusé. Une dernière ligne coupée (arrêt brutal) est aussi terminée.
  function load() {
    let txt = "";
    try { txt = fs.readFileSync(FILE, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
    if (txt && !txt.endsWith("\n")) txt += "\n";
    fs.writeFileSync(FILE + ".tmp", txt);
    fs.renameSync(FILE + ".tmp", FILE);
    for (const l of txt.split("\n")) { try { retenir(JSON.parse(l)); } catch { /* ligne vide ou coupée */ } }
  }

  // Appelé dans la même requête que la modification ; écrit sur disque par flush().
  function add(auteur, action, avant, apres, cause) {
    const e = { date: new Date().toISOString(), auteur, action, release: (apres || avant).release, avant, apres };
    if (cause) e.cause = cause;
    retenir(e);
    attente.push(JSON.stringify(e) + "\n");
  }
  // Auteur de l'état actuel (null : release supprimée), ou null si le journal ne le connaît pas.
  function lastAuthor(release, actuelle) {
    const d = derniers.get(release);
    return d && d.maj === (actuelle ? actuelle.maj : null) ? d.auteur : null;
  }
  // À appeler dans la file d'écriture du serveur (jamais deux à la fois).
  async function flush() {
    const n = attente.length;
    if (!n) return;
    await fsp.appendFile(FILE, attente.slice(0, n).join(""));
    attente.splice(0, n);
  }

  // Dernières entrées, de la plus récente à la plus ancienne. Une ligne illisible est ignorée.
  async function read(release, max) {
    const out = [];
    for (const l of (await fsp.readFile(FILE, "utf8")).split("\n")) {
      if (!l) continue;
      try { const e = JSON.parse(l); if (e && (!release || e.release === release)) out.push(e); } catch { /* ligne coupée */ }
    }
    return { total: out.length, entrees: out.slice(-max).reverse() };
  }

  return { load, add, lastAuthor, flush, read };
}

module.exports = { createJournal };
