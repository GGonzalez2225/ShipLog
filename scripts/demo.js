"use strict";
// Données de démonstration (fictives) : génère les réglages d'un produit fictif (Nimbus, avec un
// environnement personnalisé « recette »), des releases, des patchnotes et des listes de notification,
// puis lance l'application dessus. Ne touche jamais aux vraies données (data/).
//
//   npm run demo                         génère dans demo-data/ et lance sur http://localhost:3001
//   node scripts/demo.js --no-start      génère seulement
//   node scripts/demo.js --out <dossier> --port <port>
//
// Mot de passe de saisie de la démo : « demo » (variable DEMO_PASSWORD pour le changer).
// Chaque lancement régénère les données : les modifications faites pendant la démo sont perdues.

const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
const arg = (name, def) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def; };
const OUT = path.resolve(arg("--out", path.join(ROOT, "demo-data")));
const PORT = arg("--port", "3001");
const START = !process.argv.includes("--no-start");

// Garde-fou : jamais dans le dossier des vraies données.
if (OUT === path.resolve(ROOT, "data") || OUT === path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"))) {
  console.error("[erreur] Refus d'écrire les données de démo dans le dossier des vraies données : " + OUT);
  process.exit(1);
}

// ---------- réglages : produit fictif « Nimbus », pour montrer le paramétrage ----------
// Environnement personnalisé « recette » (suffixe -rec) à la place de staging, libellés renommés.
const settings = {
  produit: "Nimbus",
  composants: ["nimbus-api", "nimbus-web", "nimbus-worker", "nimbus-mobile", "postgresql"],
  couleur: "#7c3aed",
  logo: "",
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "1.0.0" },
  environnements: [
    { id: "dev", libelle: "dev", suffixe: "-dev" },
    { id: "recette", libelle: "recette", suffixe: "-rec" },
    { id: "prod", libelle: "prod", suffixe: "" },
  ],
  maj: "2026-09-01T08:00:00.000Z",
};

// ---------- releases ----------
const C = (api, web, worker, mobile, pg) => ({ "nimbus-api": api, "nimbus-web": web, "nimbus-worker": worker, "nimbus-mobile": mobile, postgresql: pg });
const R = (release, version, date, statut, composants, notes = "") => ({ release, version, date, statut, composants, notes, maj: date + "T09:30:00.000Z" });

const releases = [
  // prod : numéro sans suffixe (une seule au statut prod, les anciennes sont retirées)
  R("2026.09.1", "2.0.0", "2026-09-08", "retirée", C("2.0.0", "2.0", "1.4", "3.1.0", "16.4"), "Première release suivie dans ShipLog."),
  R("2026.10.1", "2.1.0", "2026-10-06", "retirée", C("2.0.3", "2.1", "1.4", "3.1.2", "16.4"), "Prévisions horaires, correctifs mobile."),
  R("2026.11.1", "2.1.0", "2026-11-03", "retirée", C("2.1.0", "2.2", "1.5", "3.2.0", "17.2"), "Montée de version PostgreSQL 17."),
  R("2026.11.2", "2.1.0", "2026-11-19", "retirée", C("2.1.0", "2.2", "1.5.1", "3.2.0", "17.2"), "Hotfix worker (import des relevés en double)."),
  R("2026.12.1", "2.2.0", "2026-12-02", "prod", C("2.1.1", "2.2", "1.6", "3.2.0", "17.2"), "Mise en prod de la release 2026.11.3-dev."),
  // recette (environnement personnalisé)
  R("2026.10.1-rec", "2.1.0", "2026-10-01", "recette", C("2.0.3", "2.1", "1.4", "3.1.2", "16.4"), "Recette client Météo-Ouest."),
  R("2026.11.1-rec", "2.1.0", "2026-10-28", "recette", C("2.1.0", "2.2", "1.5", "3.2.0", "17.2"), "Validation migration PostgreSQL 17."),
  R("2026.12.1-rec", "2.3.0", "2026-12-05", "recette", C("2.2.0", "2.3", "1.7", "3.2.0", "17.2"), "Recette de la 2.3.0 : nouvel écran alertes."),
  // dev
  R("2026.11.1-dev", "2.2.0", "2026-11-10", "dev", C("2.1.1", "2.2", "1.5.1", "3.2.0", "17.2"), "API 2.1.1 : pagination des relevés."),
  R("2026.11.2-dev", "2.2.0", "2026-11-17", "dev", C("2.1.1", "2.2", "1.6", "3.2.0", "17.2")),
  R("2026.11.3-dev", "2.2.0", "2026-11-26", "dev", C("2.1.1", "2.2", "1.6", "3.2.0", "17.2"), "Candidate pour la prod de décembre."),
  R("2026.12.1-dev", "2.3.0", "2026-12-03", "dev", C("2.2.0", "2.3", "1.7", "3.2.0", "17.2"), "Début du cycle 2.3.0."),
  R("2026.12.2-dev", "2.3.0", "2026-12-07", "dev", C("2.2.0", "2.3", "1.7", "3.3.0", "17.2"), "Application mobile 3.3.0 (Android 15)."),
];

// ---------- patchnotes (une par composant et version) ----------
const N = (composant, version, date, markdown) => ({ composant, version, markdown, maj: date + "T10:00:00.000Z" });
const notes = [
  N("nimbus-api", "2.1.1", "2026-11-10", `# Nimbus API 2.1.1

## Nouveautés
- Pagination des relevés : \`GET /v2/readings?page=2&size=500\`
- En-tête \`X-Total-Count\` sur les listes

## Corrections
1. Fuseau horaire ignoré sur les exports CSV
2. Erreur 500 sur une station sans région rattachée

> Aucune rupture de compatibilité.`),
  N("nimbus-api", "2.2.0", "2026-12-03", `# Nimbus API 2.2.0

## Nouveautés
- Endpoint **alertes** : \`GET /v2/alerts?region={id}&status=active\`
- Acquittement d'alerte : \`POST /v2/alerts/{id}/ack\`
- Webhooks sortants (beta)

## Changements
- [x] Authentification par jeton à durée limitée
- [ ] Suppression de l'ancien endpoint \`/v1/warnings\` (prévue en 2.3.0)

\`\`\`
curl -H "Authorization: Bearer <jeton>" https://api.example/v2/alerts?status=active
\`\`\``),
  N("nimbus-web", "2.3", "2026-12-03", `# Nimbus Web 2.3

Refonte de l'écran **alertes**.

## Nouveautés
- Filtre par région et par type de station
- Export CSV des alertes
- Mode sombre

## Corrections
1. Graphe de pluviométrie vide après minuit
2. Info-bulle tronquée sur mobile

> Nécessite *nimbus-api* 2.2.0 ou plus.`),
  N("nimbus-worker", "1.7", "2026-12-03", `# Worker 1.7

- Nouvelle règle : alerte si rafales au-dessus du seuil **plus de 10 min**
- Déduplication des alertes répétées
- Envoi vers les webhooks de l'API 2.2.0`),
  N("nimbus-mobile", "3.3.0", "2026-12-07", `# Application mobile 3.3.0

- Compatibilité **Android 15**
- Notifications d'alerte plus économes en batterie
- Correction : perte de la région favorite après redémarrage

Voir [la procédure de déploiement](https://example.com/store).`),
  N("postgresql", "17.2", "2026-11-03", `# PostgreSQL 17.2

Version éditeur déployée sur l'hébergement managé.

- Migration de la base effectuée le 03/11
- Points d'attention : vérifier les index partiels après mise à jour

---

*Notes éditeur complètes : voir la documentation PostgreSQL.*`),
];

// ---------- notifications : listes fictives (adresses example.com, URL de webhook factices) ----------
// Sans SMTP configuré ni vrais webhooks, un envoi depuis la démo aboutit à des échecs explicites : c'est voulu.
const notifications = {
  listes: [
    { id: "6f1c2a52-0d6b-4c55-9d0e-1a2b3c4d5e01", nom: "Équipe interne", maj: "2026-12-02T09:00:00.000Z", destinataires: [
      { type: "email", valeur: "equipe-dev@example.com", libelle: "Équipe dev" },
      { type: "slack", valeur: "https://hooks.slack.com/services/T00000000/B00000000/EXEMPLEFICTIF", libelle: "#releases" },
      { type: "teams", valeur: "https://exemple.westeurope.logic.azure.com/workflows/0000/triggers/manual/paths/invoke?sig=EXEMPLE", libelle: "Canal Exploitation" },
    ] },
    { id: "6f1c2a52-0d6b-4c55-9d0e-1a2b3c4d5e02", nom: "Clients", maj: "2026-12-02T09:00:00.000Z", destinataires: [
      { type: "email", valeur: "contact@client-a.example.com", libelle: "Client A" },
      { type: "email", valeur: "dsi@client-b.example.com", libelle: "Client B" },
      { type: "webhook", valeur: "https://webhook.example.com/nimbus/releases", libelle: "Portail client" },
    ] },
  ],
  historique: [
    { date: "2026-12-02T10:15:00.000Z", release: "2026.12.1", version: "2.2.0", listes: ["Équipe interne", "Clients"], succes: 6, echecs: 0 },
  ],
};

// ---------- journal des modifications (un objet JSON par ligne) ----------
const byNum = n => releases.find(r => r.release === n);
const [old, cur, dev] = ["2026.11.2", "2026.12.1", "2026.12.2-dev"].map(byNum);
const devAvant = { ...dev, composants: { ...dev.composants, "nimbus-mobile": "3.2.1" }, notes: "", maj: "2026-12-07T08:50:00.000Z" };
const journal = [
  { date: cur.maj, action: "retrait", release: old.release, avant: { ...old, statut: "prod" }, apres: old, cause: cur.release },
  { date: cur.maj, action: "creation", release: cur.release, avant: null, apres: cur },
  { date: devAvant.maj, action: "creation", release: dev.release, avant: null, apres: devAvant },
  { date: dev.maj, action: "modification", release: dev.release, avant: devAvant, apres: dev },
];

fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "releases.json"), JSON.stringify(releases, null, 2));
fs.writeFileSync(path.join(OUT, "patchnotes.json"), JSON.stringify(notes, null, 2));
fs.writeFileSync(path.join(OUT, "settings.json"), JSON.stringify(settings, null, 2));
fs.writeFileSync(path.join(OUT, "notifications.json"), JSON.stringify(notifications, null, 2));
fs.writeFileSync(path.join(OUT, "journal.jsonl"), journal.map(e => JSON.stringify(e) + "\n").join(""));
fs.rmSync(path.join(OUT, "logo"), { force: true }); // logo importé pendant une démo précédente
console.log(`[demo] ShipLog, produit fictif « ${settings.produit} » : ${releases.length} releases, ${notes.length} patchnotes et ${notifications.listes.length} listes de notification écrites dans ${OUT}`);

if (START) {
  const password = process.env.DEMO_PASSWORD || "demo";
  console.log(`[demo] Mot de passe de saisie : ${password} (Ctrl+C pour arrêter)`);
  console.log(`[demo] API JSON de la prod : http://localhost:${PORT}/api/prod (voir docs/prod-api.md)`);
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    stdio: "inherit",
    env: { ...process.env, PORT, DATA_DIR: OUT, ADMIN_PASSWORD: password, SESSION_SECRET: "demo-" + password, TRUST_PROXY: "", COOKIE_SECURE: "" },
  });
  for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
  child.on("exit", code => process.exit(code ?? 0));
}
