"use strict";
// Journal des modifications : data/journal.jsonl, un objet JSON par ligne, ajouts seuls.
// Entrée : { date, auteur: { identifiant, nom }, action, release, avant, apres[, cause] } (pas d'auteur avant les comptes).
// Action : creation, modification, suppression ou retrait (ancienne prod remplacée, « cause » = release qui la remplace).
// Autres objets : { date, auteur, action, objet, id, nom, maj, avant, apres } ; objet : patchnote, reglages, liste ou compte.
// Leur « avant » et « apres » sont des résumés, sans adresse, URL de webhook ni mot de passe.

const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");

function createJournal(dataDir) {
  const FILE = path.join(dataDir, "journal.jsonl");
  let attente = []; // entrées pas encore sur disque : réessayées à l'écriture suivante si l'ajout échoue

  // Dernier changement connu de chaque objet : { maj, auteur }, pour dire qui est à l'origine d'un conflit.
  const derniers = new Map();
  const cle = (objet, id) => objet + "\n" + id;
  const retenir = e => derniers.set(e.objet ? cle(e.objet, e.id) : cle("release", e.release), { maj: e.objet ? e.maj : e.apres ? e.apres.maj : null, auteur: e.auteur || null });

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

  // Appelés dans la même requête que la modification ; écrits sur disque par flush().
  function ajouter(auteur, action, reste) {
    const e = { date: new Date().toISOString(), auteur, action, ...reste };
    retenir(e);
    attente.push(JSON.stringify(e) + "\n");
  }
  // Une « cause » absente (undefined) n'est pas écrite dans le JSON.
  const add = (auteur, action, avant, apres, cause) => ajouter(auteur, action, { release: (apres || avant).release, avant, apres, cause });
  // cible : { objet, id, nom } ; maj : date de la nouvelle version, null après une suppression.
  const addObjet = (auteur, action, cible, maj, avant, apres) => ajouter(auteur, action, { ...cible, maj, avant, apres });
  // Auteur de l'état actuel (maj null : objet supprimé), ou null si le journal ne le connaît pas.
  function lastAuthor(objet, id, maj) {
    const d = derniers.get(cle(objet, id));
    return d && d.maj === (maj || null) ? d.auteur : null;
  }
  // À appeler dans la file d'écriture du serveur (jamais deux à la fois).
  async function flush() {
    const n = attente.length;
    if (!n) return;
    await fsp.appendFile(FILE, attente.slice(0, n).join(""));
    attente.splice(0, n);
  }

  // Dernières entrées, de la plus récente à la plus ancienne. Une ligne illisible est ignorée.
  async function read(garder, max) {
    const out = [];
    for (const l of (await fsp.readFile(FILE, "utf8")).split("\n")) {
      if (!l) continue;
      try { const e = JSON.parse(l); if (e && garder(e)) out.push(e); } catch { /* ligne coupée */ }
    }
    return { total: out.length, entrees: out.slice(-max).reverse() };
  }

  return { load, add, addObjet, lastAuthor, flush, read };
}

module.exports = { createJournal };
