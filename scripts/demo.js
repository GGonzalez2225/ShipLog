"use strict";
// Données de démonstration (fictives) : génère les réglages d'un produit fictif (Nimbus, avec un
// environnement personnalisé « recette »), des releases, des patchnotes et des listes de notification,
// puis lance l'application dessus. Ne touche jamais aux vraies données (data/).
//
//   npm run demo                         génère dans demo-data/ et lance sur http://localhost:3001
//   node scripts/demo.js --no-start      génère seulement
//   node scripts/demo.js --out <dossier> --port <port>
//   npm run demo -- --lang en            données et messages envoyés en anglais
//
// Comptes de la démo : « admin » (administrateur) et « alice » (éditrice), mot de passe « demo »
// (variable DEMO_PASSWORD pour le changer).
// Chaque lancement régénère les données : les modifications faites pendant la démo sont perdues.

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { hashPasswordSync, newCompte } = require("../lib/comptes.js");

const ROOT = path.join(__dirname, "..");
const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const OUT = path.resolve(arg("--out", path.join(ROOT, "demo-data")));
const PORT = arg("--port", "3001");
// Langue des données. Celle de l'interface suit le navigateur.
const LANG = arg("--lang", "fr") === "en" ? "en" : "fr";
const L = (fr, en) => LANG === "en" ? en : fr;
const START = !process.argv.includes("--no-start");

// Garde-fou : jamais dans le dossier des vraies données.
if (OUT === path.resolve(ROOT, "data") || OUT === path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"))) {
  console.error("[erreur] Refus d'écrire les données de démo dans le dossier des vraies données : " + OUT);
  process.exit(1);
}

// ---------- réglages : produit fictif « Nimbus », pour montrer le paramétrage ----------
// Environnement personnalisé « recette » (suffixe -rec) à la place de staging, libellés renommés.
const REC = L("recette", "uat"), SUF = L("-rec", "-uat");
const settings = {
  produit: "Nimbus",
  composants: ["nimbus-api", "nimbus-web", "nimbus-worker", "nimbus-mobile", "postgresql"],
  couleur: "#7c3aed",
  logo: "",
  langue: LANG,
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "1.0.0" },
  environnements: [
    { id: "dev", libelle: "dev", suffixe: "-dev" },
    { id: REC, libelle: REC, suffixe: SUF },
    { id: "prod", libelle: "prod", suffixe: "" },
  ],
  maj: "2026-09-01T08:00:00.000Z",
};

// ---------- releases ----------
const C = (api, web, worker, mobile, pg) => ({ "nimbus-api": api, "nimbus-web": web, "nimbus-worker": worker, "nimbus-mobile": mobile, postgresql: pg });
const R = (release, version, date, statut, composants, notes = "") => ({ release, version, date, statut, composants, notes, maj: date + "T09:30:00.000Z" });

const releases = [
  // prod : numéro sans suffixe (une seule au statut prod, les anciennes sont retirées)
  R("2026.09.1", "2.0.0", "2026-09-08", "retirée", C("2.0.0", "2.0", "1.4", "3.1.0", "16.4"), L("Première release suivie dans ShipLog.", "First release tracked in ShipLog.")),
  R("2026.10.1", "2.1.0", "2026-10-06", "retirée", C("2.0.3", "2.1", "1.4", "3.1.2", "16.4"), L("Prévisions horaires, correctifs mobile.", "Hourly forecasts, mobile fixes.")),
  R("2026.11.1", "2.1.0", "2026-11-03", "retirée", C("2.1.0", "2.2", "1.5", "3.2.0", "17.2"), L("Montée de version PostgreSQL 17.", "Upgrade to PostgreSQL 17.")),
  R("2026.11.2", "2.1.0", "2026-11-19", "retirée", C("2.1.0", "2.2", "1.5.1", "3.2.0", "17.2"), L("Hotfix worker (import des relevés en double).", "Worker hotfix (readings imported twice).")),
  R("2026.12.1", "2.2.0", "2026-12-02", "prod", C("2.1.1", "2.2", "1.6", "3.2.0", "17.2"), L("Mise en prod de la release 2026.11.3-dev.", "Promoted from release 2026.11.3-dev.")),
  // recette (environnement personnalisé)
  R("2026.10.1" + SUF, "2.1.0", "2026-10-01", REC, C("2.0.3", "2.1", "1.4", "3.1.2", "16.4"), L("Recette client Météo-Ouest.", "Acceptance testing with customer West-Weather.")),
  R("2026.11.1" + SUF, "2.1.0", "2026-10-28", REC, C("2.1.0", "2.2", "1.5", "3.2.0", "17.2"), L("Validation migration PostgreSQL 17.", "PostgreSQL 17 migration check.")),
  R("2026.12.1" + SUF, "2.3.0", "2026-12-05", REC, C("2.2.0", "2.3", "1.7", "3.2.0", "17.2"), L("Recette de la 2.3.0 : nouvel écran alertes.", "Acceptance testing of 2.3.0: new alerts screen.")),
  // dev
  R("2026.11.1-dev", "2.2.0", "2026-11-10", "dev", C("2.1.1", "2.2", "1.5.1", "3.2.0", "17.2"), L("API 2.1.1 : pagination des relevés.", "API 2.1.1: paginated readings.")),
  R("2026.11.2-dev", "2.2.0", "2026-11-17", "dev", C("2.1.1", "2.2", "1.6", "3.2.0", "17.2")),
  R("2026.11.3-dev", "2.2.0", "2026-11-26", "dev", C("2.1.1", "2.2", "1.6", "3.2.0", "17.2"), L("Candidate pour la prod de décembre.", "Candidate for the December production release.")),
  R("2026.12.1-dev", "2.3.0", "2026-12-03", "dev", C("2.2.0", "2.3", "1.7", "3.2.0", "17.2"), L("Début du cycle 2.3.0.", "Start of the 2.3.0 cycle.")),
  R("2026.12.2-dev", "2.3.0", "2026-12-07", "dev", C("2.2.0", "2.3", "1.7", "3.3.0", "17.2"), L("Application mobile 3.3.0 (Android 15).", "Mobile app 3.3.0 (Android 15).")),
];

// ---------- patchnotes (une par composant et version) ----------
const N = (composant, version, date, markdown) => ({ composant, version, markdown, maj: date + "T10:00:00.000Z" });
const notes = [
  N("nimbus-api", "2.1.1", "2026-11-10", L(`# Nimbus API 2.1.1

## Nouveautés
- Pagination des relevés : \`GET /v2/readings?page=2&size=500\`
- En-tête \`X-Total-Count\` sur les listes

## Corrections
1. Fuseau horaire ignoré sur les exports CSV
2. Erreur 500 sur une station sans région rattachée

> Aucune rupture de compatibilité.`, `# Nimbus API 2.1.1

## New
- Paginated readings: \`GET /v2/readings?page=2&size=500\`
- \`X-Total-Count\` header on lists

## Fixes
1. Time zone ignored in CSV exports
2. Error 500 on a station with no region

> No breaking change.`)),
  N("nimbus-api", "2.2.0", "2026-12-03", L(`# Nimbus API 2.2.0

## Nouveautés
- Endpoint **alertes** : \`GET /v2/alerts?region={id}&status=active\`
- Acquittement d'alerte : \`POST /v2/alerts/{id}/ack\`
- Webhooks sortants (beta)

## Changements
- [x] Authentification par jeton à durée limitée
- [ ] Suppression de l'ancien endpoint \`/v1/warnings\` (prévue en 2.3.0)

\`\`\`
curl -H "Authorization: Bearer <jeton>" https://api.example/v2/alerts?status=active
\`\`\``, `# Nimbus API 2.2.0

## New
- **Alerts** endpoint: \`GET /v2/alerts?region={id}&status=active\`
- Acknowledge an alert: \`POST /v2/alerts/{id}/ack\`
- Outgoing webhooks (beta)

## Changes
- [x] Authentication with short-lived tokens
- [ ] Removal of the old \`/v1/warnings\` endpoint (planned for 2.3.0)

\`\`\`
curl -H "Authorization: Bearer <token>" https://api.example/v2/alerts?status=active
\`\`\``)),
  N("nimbus-web", "2.3", "2026-12-03", L(`# Nimbus Web 2.3

Refonte de l'écran **alertes**.

## Nouveautés
- Filtre par région et par type de station
- Export CSV des alertes
- Mode sombre

## Corrections
1. Graphe de pluviométrie vide après minuit
2. Info-bulle tronquée sur mobile

> Nécessite *nimbus-api* 2.2.0 ou plus.`, `# Nimbus Web 2.3

Redesigned **alerts** screen.

## New
- Filter by region and station type
- CSV export of alerts
- Dark mode

## Fixes
1. Empty rainfall chart after midnight
2. Truncated tooltip on mobile

> Requires *nimbus-api* 2.2.0 or later.`)),
  N("nimbus-worker", "1.7", "2026-12-03", L(`# Worker 1.7

- Nouvelle règle : alerte si rafales au-dessus du seuil **plus de 10 min**
- Déduplication des alertes répétées
- Envoi vers les webhooks de l'API 2.2.0`, `# Worker 1.7

- New rule: alert when gusts stay above the threshold for **more than 10 min**
- Repeated alerts are deduplicated
- Sends to the API 2.2.0 webhooks`)),
  N("nimbus-mobile", "3.3.0", "2026-12-07", L(`# Application mobile 3.3.0

- Compatibilité **Android 15**
- Notifications d'alerte plus économes en batterie
- Correction : perte de la région favorite après redémarrage

Voir [la procédure de déploiement](https://example.com/store).`, `# Mobile app 3.3.0

- **Android 15** support
- Alert notifications use less battery
- Fix: favorite region lost after a restart

See [the rollout procedure](https://example.com/store).`)),
  N("postgresql", "17.2", "2026-11-03", L(`# PostgreSQL 17.2

Version éditeur déployée sur l'hébergement managé.

- Migration de la base effectuée le 03/11
- Points d'attention : vérifier les index partiels après mise à jour

---

*Notes éditeur complètes : voir la documentation PostgreSQL.*`, `# PostgreSQL 17.2

Vendor release deployed on managed hosting.

- Database migrated on 3 November
- Watch out: check partial indexes after the upgrade

---

*Full vendor notes: see the PostgreSQL documentation.*`)),
];

// ---------- notifications : listes fictives (adresses example.com, URL de webhook factices) ----------
// Sans SMTP configuré ni vrais webhooks, un envoi depuis la démo aboutit à des échecs explicites : c'est voulu.
const notifications = {
  listes: [
    { id: "6f1c2a52-0d6b-4c55-9d0e-1a2b3c4d5e01", nom: L("Équipe interne", "Internal team"), maj: "2026-12-02T09:00:00.000Z", destinataires: [
      { type: "email", valeur: "equipe-dev@example.com", libelle: L("Équipe dev", "Dev team") },
      { type: "slack", valeur: "https://hooks.slack.com/services/T00000000/B00000000/EXEMPLEFICTIF", libelle: "#releases" },
      { type: "teams", valeur: "https://exemple.westeurope.logic.azure.com/workflows/0000/triggers/manual/paths/invoke?sig=EXEMPLE", libelle: L("Canal Exploitation", "Operations channel") },
    ] },
    { id: "6f1c2a52-0d6b-4c55-9d0e-1a2b3c4d5e02", nom: L("Clients", "Customers"), maj: "2026-12-02T09:00:00.000Z", destinataires: [
      { type: "email", valeur: "contact@client-a.example.com", libelle: L("Client A", "Customer A") },
      { type: "email", valeur: "dsi@client-b.example.com", libelle: L("Client B", "Customer B") },
      { type: "webhook", valeur: "https://webhook.example.com/nimbus/releases", libelle: L("Portail client", "Customer portal") },
    ] },
  ],
  historique: [
    { date: "2026-12-02T10:15:00.000Z", release: "2026.12.1", version: "2.2.0", listes: [L("Équipe interne", "Internal team"), L("Clients", "Customers")], succes: 6, echecs: 0, auteur: { identifiant: "admin", nom: "Admin" } },
  ],
};

// ---------- journal des modifications (un objet JSON par ligne) ----------
const byNum = n => releases.find(r => r.release === n);
const [old, cur, dev] = ["2026.11.2", "2026.12.1", "2026.12.2-dev"].map(byNum);
const devAvant = { ...dev, composants: { ...dev.composants, "nimbus-mobile": "3.2.1" }, notes: "", maj: "2026-12-07T08:50:00.000Z" };
const ADMIN = { identifiant: "admin", nom: "Admin" }, ALICE = { identifiant: "alice", nom: "Alice Martin" };
const journal = [
  { date: cur.maj, auteur: ADMIN, action: "retrait", release: old.release, avant: { ...old, statut: "prod" }, apres: old, cause: cur.release },
  { date: cur.maj, auteur: ADMIN, action: "creation", release: cur.release, avant: null, apres: cur },
  { date: "2026-12-02T10:05:00.000Z", auteur: ADMIN, action: "modification", objet: "liste", id: notifications.listes[1].id, nom: notifications.listes[1].nom, maj: "2026-12-02T09:00:00.000Z",
    avant: { nom: notifications.listes[1].nom, canaux: { email: 1, webhook: 1 } }, apres: { nom: notifications.listes[1].nom, canaux: { email: 2, webhook: 1 }, ajoutes: 1, retires: 0, libelles: 0 } },
  { date: "2026-12-03T10:00:00.000Z", auteur: ALICE, action: "creation", objet: "patchnote", id: "nimbus-web\n2.3", nom: "nimbus-web 2.3", maj: "2026-12-03T10:00:00.000Z",
    avant: null, apres: { caracteres: notes.find(n => n.composant === "nimbus-web").markdown.length } },
  { date: devAvant.maj, auteur: ALICE, action: "creation", release: dev.release, avant: null, apres: devAvant },
  { date: dev.maj, auteur: ALICE, action: "modification", release: dev.release, avant: devAvant, apres: dev },
];

// ---------- comptes ----------
const password = process.env.DEMO_PASSWORD || "demo";
const comptes = [newCompte(ADMIN.identifiant, ADMIN.nom, "admin", hashPasswordSync(password)), newCompte(ALICE.identifiant, ALICE.nom, "editeur", hashPasswordSync(password))];

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "releases.json"), JSON.stringify(releases, null, 2));
fs.writeFileSync(path.join(OUT, "patchnotes.json"), JSON.stringify(notes, null, 2));
fs.writeFileSync(path.join(OUT, "settings.json"), JSON.stringify(settings, null, 2));
fs.writeFileSync(path.join(OUT, "notifications.json"), JSON.stringify(notifications, null, 2));
fs.writeFileSync(path.join(OUT, "journal.jsonl"), journal.map(e => JSON.stringify(e) + "\n").join(""));
fs.writeFileSync(path.join(OUT, "comptes.json"), JSON.stringify(comptes, null, 2));
fs.rmSync(path.join(OUT, "logo"), { force: true }); // logo importé pendant une démo précédente
console.log(`[demo] ShipLog, produit fictif « ${settings.produit} » : ${releases.length} releases, ${notes.length} patchnotes et ${notifications.listes.length} listes de notification écrites dans ${OUT}`);

if (START) {
  console.log(`[demo] Comptes : admin (administrateur) et alice (éditrice), mot de passe : ${password} (Ctrl+C pour arrêter)`);
  console.log(`[demo] API JSON de la prod : http://localhost:${PORT}/api/prod (voir docs/prod-api.md)`);
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    stdio: "inherit",
    env: { ...process.env, PORT, DATA_DIR: OUT, ADMIN_PASSWORD: password, SESSION_SECRET: "demo-" + password, TRUST_PROXY: "", COOKIE_SECURE: "" },
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
  child.on("exit", code => process.exit(code ?? 0));
}
