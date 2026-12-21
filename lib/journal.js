"use strict";
// Journal des modifications de releases : data/journal.jsonl, un objet JSON par ligne, ajouts seuls.
// Entrée : { date, action, release, avant, apres[, cause] } ; action : creation, modification,
// retrait (ancienne prod remplacée, « cause » = release qui la remplace) ou suppression.

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

function createJournal(dataDir) {
  const FILE = path.join(dataDir, "journal.jsonl");
  let attente = []; // entrées pas encore sur disque : réessayées à l'écriture suivante si l'ajout échoue

  // Le fichier est recréé au démarrage : après une restauration avec « docker cp », il appartient à root
  // et l'ajout serait refusé. Une dernière ligne coupée (arrêt brutal) est aussi terminée.
  function load() {
    let txt = "";
    try { txt = fs.readFileSync(FILE, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
    if (txt && !txt.endsWith("\n")) txt += "\n";
    fs.writeFileSync(FILE + ".tmp", txt);
    fs.renameSync(FILE + ".tmp", FILE);
  }

  // Appelé dans la même requête que la modification ; écrit sur disque par flush().
  function add(action, avant, apres, cause) {
    const e = { date: new Date().toISOString(), action, release: (apres || avant).release, avant, apres };
    if (cause) e.cause = cause;
    attente.push(JSON.stringify(e) + "\n");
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

  return { load, add, flush, read };
}

module.exports = { createJournal };
