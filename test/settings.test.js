"use strict";
// Tests des réglages du produit (page Paramètres) : lecture, écriture, validations, environnements, logo, amorçage.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { freePort, waitForServer, withBase } = require("./helpers/server");
const SERVER = path.join(__dirname, "..", "server.js");
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-settings-"));

// Lance un serveur sur un port libre ; renvoie { base, dir, call, login, stop }.
async function startServer(env = {}, dir = tmpDir()) {
  const port = await freePort();
  const p = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64), TRUST_PROXY: "", ...env },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  await waitForServer(base, p);
  let cookie = "";
  async function call(method, url, body, withCookie = true, contentType = "application/json") {
    [url, body] = await withBase(base, method, url, body);
    const res = await fetch(base + url, {
      method,
      headers: { ...(body !== undefined ? { "Content-Type": contentType } : {}), ...(withCookie && cookie ? { Cookie: cookie } : {}) },
      body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    });
    const text = await res.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* pas du JSON */ }
    return { status: res.status, headers: res.headers, json, text };
  }
  async function login() {
    const r = await call("POST", "/api/login", { identifiant: "admin", password: "secret-test" }, false);
    cookie = r.headers.get("set-cookie").split(";")[0];
  }
  const exited = new Promise(r => p.on("exit", r));
  return { base, dir, call, login, stop: async (keep = false) => { p.kill(); await exited; if (!keep) fs.rmSync(dir, { recursive: true, force: true }); } };
}

// Réglages valides de référence (environnements dev, recette, prod).
const valid = (over = {}) => ({
  produit: "Nimbus",
  composants: ["nimbus-api", "nimbus-web"],
  couleur: "#7c3aed",
  logo: "",
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "0.1.0" },
  environnements: [
    { id: "dev", libelle: "Développement", suffixe: "-dev" },
    { id: "recette", libelle: "Recette", suffixe: "-rec" },
    { id: "prod", libelle: "Production", suffixe: "" },
  ],
  ...over,
});
const rel = (release, statut) => ({
  release, version: "1.0.0", date: "2026-12-08", statut, composants: { "nimbus-api": "1.0.0" }, notes: "", create: true,
});

let s;
before(async () => { s = await startServer(); });
after(async () => { await s.stop(); });

// ---------- amorçage et migration ----------
test("amorçage : sans settings.json, seed/settings.json (Nimbus) est copié", async () => {
  const r = await s.call("GET", "/api/settings", undefined, false);
  assert.equal(r.status, 200);
  assert.equal(r.json.produit, "Nimbus");
  assert.deepEqual(r.json.environnements.map(e => e.id), ["dev", "staging", "prod"]);
  assert.ok(r.json.composants.includes("nimbus-api"));
  assert.ok(fs.existsSync(path.join(s.dir, "settings.json")), "le fichier est créé dans DATA_DIR");
});

test("migration douce : une instance existante sans settings.json garde ses releases et son comportement", async () => {
  const dir = tmpDir();
  const existing = [{ release: "2026.12.1", version: "1.4.0", date: "2026-12-02", statut: "staging", composants: { a: "1" }, notes: "", maj: "x" }];
  fs.writeFileSync(path.join(dir, "releases.json"), JSON.stringify(existing));
  const t = await startServer({}, dir);
  try {
    assert.deepEqual((await t.call("GET", "/api/releases", undefined, false)).json, existing);
    assert.equal((await t.call("GET", "/api/settings", undefined, false)).json.produit, "Nimbus");
  } finally { await t.stop(); }
});

test("sans seed (SEED_DIR vide) : réglages génériques par défaut, pas ceux du seed", async () => {
  const seed = tmpDir();
  const t = await startServer({ SEED_DIR: seed });
  try {
    const r = (await t.call("GET", "/api/settings", undefined, false)).json;
    assert.equal(r.produit, "Mon produit");
    assert.deepEqual(r.environnements.map(e => e.id), ["dev", "staging", "prod"]);
    assert.equal(r.numerotation.release, "{AAAA}.{MM}.{N}{ENV}");
    assert.ok(!JSON.stringify(r).toLowerCase().includes("nimbus"));
    assert.deepEqual((await t.call("GET", "/api/releases", undefined, false)).json, []);
  } finally { await t.stop(); fs.rmSync(seed, { recursive: true, force: true }); }
});

test("settings.json corrompu : le serveur refuse de démarrer plutôt que de l'écraser", async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, "settings.json"), "{ pas du json");
  const port = await freePort();
  const p = spawn(process.execPath, [SERVER], { env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: "x" }, stdio: "ignore" });
  const code = await new Promise(r => p.on("exit", r));
  assert.notEqual(code, 0);
  assert.equal(fs.readFileSync(path.join(dir, "settings.json"), "utf8"), "{ pas du json");
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---------- écriture ----------
test("écriture refusée sans connexion (401) et sans JSON (415)", async () => {
  assert.equal((await s.call("PUT", "/api/settings", valid(), false)).status, 401);
  await s.login();
  assert.equal((await s.call("PUT", "/api/settings", JSON.stringify(valid()), true, "text/plain")).status, 415);
  assert.deepEqual((await s.call("GET", "/api/settings")).json.composants, ["nimbus-api", "nimbus-web", "nimbus-worker", "nimbus-mobile", "postgresql"], "rien n'a changé");
});

test("écriture authentifiée : réglages normalisés, persistés, relus", async () => {
  await s.login();
  const r = await s.call("PUT", "/api/settings", valid({ produit: "  Nimbus  ", couleur: "#7C3AED", inconnu: "ignoré" }));
  assert.equal(r.status, 200);
  assert.equal(r.json.produit, "Nimbus");
  assert.equal(r.json.couleur, "#7c3aed");
  assert.equal(r.json.inconnu, undefined);
  assert.ok(r.json.maj);
  const disk = JSON.parse(fs.readFileSync(path.join(s.dir, "settings.json"), "utf8"));
  assert.equal(disk.produit, "Nimbus");
  assert.deepEqual((await s.call("GET", "/api/settings", undefined, false)).json, r.json);
});

test("la page d'accueil reprend le nom du produit et la couleur", async () => {
  const r = await s.call("GET", "/", undefined, false);
  assert.match(r.text, /<title>Releases Nimbus<\/title>/);
  assert.match(r.text, /--blue:#7c3aed/);
});

test("nom de produit avec HTML et « $& » : échappé dans la page, sans interprétation", async () => {
  await s.login();
  assert.equal((await s.call("PUT", "/api/settings", valid({ produit: "<b>X</b> $& $'" }))).status, 200);
  const html = (await s.call("GET", "/", undefined, false)).text;
  assert.ok(html.includes("<title>Releases &lt;b&gt;X&lt;/b&gt; $&amp; $&#39;</title>"));
  assert.equal((await s.call("PUT", "/api/settings", valid())).status, 200);
});

// ---------- validations ----------
test("validations : types, longueurs, nombre d'éléments, couleur, logo, gabarit", async () => {
  await s.login();
  const bad = [
    ["produit vide", { produit: "  " }],
    ["produit trop long", { produit: "a".repeat(61) }],
    ["produit non texte", { produit: 42 }],
    ["composants non tableau", { composants: "api" }],
    ["trop de composants", { composants: Array.from({ length: 51 }, (_, i) => "c" + i) }],
    ["composant en double", { composants: ["a", " a "] }],
    ["composant vide", { composants: [""] }],
    ["couleur nommée", { couleur: "red" }],
    ["injection CSS par la couleur", { couleur: "#000000;}body{display:none" }],
    ["couleur courte", { couleur: "#fff" }],
    ["logo http", { logo: "http://exemple.fr/logo.png" }],
    ["logo javascript:", { logo: "javascript:alert(1)" }],
    ["logo data:", { logo: "data:image/svg+xml,<svg/>" }],
    ["logo //", { logo: "//exemple.fr/logo.png" }],
    ["logo avec guillemet", { logo: "/logo.png\"onerror=x" }],
    ["gabarit sans {N}", { numerotation: { release: "{AAAA}.{MM}", version: "1" } }],
    ["gabarit {N} deux fois", { numerotation: { release: "{N}.{N}", version: "1" } }],
    ["gabarit jeton inconnu", { numerotation: { release: "{AAAA}.{X}.{N}", version: "1" } }],
    ["gabarit caractère interdit", { numerotation: { release: "{N} {ENV}", version: "1" } }],
    ["version non texte", { numerotation: { release: "{N}", version: 1 } }],
    ["numerotation absente", { numerotation: null }],
  ];
  for (const [nom, over] of bad) {
    const r = await s.call("PUT", "/api/settings", valid(over));
    assert.equal(r.status, 400, nom);
    assert.ok(r.json.error, nom + " : message d'erreur");
  }
  // Corps trop gros : le serveur coupe la connexion (readBody) ou répond 413 ; dans les deux cas, rien n'est écrit.
  const tooBig = await s.call("PUT", "/api/settings", "x".repeat(25 * 1024), true).catch(() => ({ status: 413 }));
  assert.equal(tooBig.status, 413, "corps trop gros");
  assert.equal((await s.call("PUT", "/api/settings", valid({ logo: "https://cdn.exemple.fr/logo.png" }))).status, 200);
  assert.equal((await s.call("PUT", "/api/settings", valid({ logo: "/logo.png" }))).status, 200);
  assert.equal((await s.call("PUT", "/api/settings", valid({ composants: [] }))).status, 200, "liste de composants vide permise");
  assert.equal((await s.call("PUT", "/api/settings", valid())).status, 200);
});

test("environnements : dev et prod obligatoires, au moins 2, au plus 10, identifiants et suffixes valides et uniques", async () => {
  await s.login();
  const E = (id, suffixe = "-" + id, libelle = id) => ({ id, libelle, suffixe });
  const cases = [
    ["sans dev", [E("staging"), E("prod", "")]],
    ["sans prod", [E("dev"), E("staging")]],
    ["un seul", [E("dev")]],
    ["onze", [E("dev"), E("prod", ""), ...Array.from({ length: 9 }, (_, i) => E("e" + i))]],
    ["id majuscule", [E("dev"), E("prod", ""), E("Recette")]],
    ["id accentué", [E("dev"), E("prod", ""), E("retirée")]],
    ["id en double", [E("dev"), E("prod", ""), E("dev", "-x", "autre")]],
    ["libellé en double", [E("dev", "-dev", "Prod"), E("prod", "", "prod")]],
    ["libellé vide", [E("dev", "-dev", " "), E("prod", "")]],
    ["suffixe en double", [E("dev", ""), E("prod", "")]],
    ["suffixe invalide", [E("dev", "-d ev"), E("prod", "")]],
    ["environnement non objet", [E("dev"), E("prod", ""), "staging"]],
  ];
  for (const [nom, environnements] of cases) {
    const r = await s.call("PUT", "/api/settings", valid({ environnements }));
    assert.equal(r.status, 400, nom);
  }
  // Renommer le libellé de dev et prod est permis ; l'identifiant reste.
  const ok = await s.call("PUT", "/api/settings", valid({ environnements: [E("dev", "-dev", "Développement"), E("prod", "", "Production")] }));
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.json.environnements.map(e => e.id), ["dev", "prod"]);
  assert.equal((await s.call("PUT", "/api/settings", valid())).status, 200);
});

// ---------- environnements et releases ----------
test("statut de release validé contre les environnements configurés (+ retirée)", async () => {
  await s.login();
  assert.equal((await s.call("PUT", "/api/settings", valid())).status, 200); // dev, recette, prod
  const staging = await s.call("PUT", "/api/releases/2099.01.1-staging", rel("2099.01.1-staging", "staging"));
  assert.equal(staging.status, 400, "staging n'est plus configuré");
  assert.match(staging.json.error, /recette/);
  assert.equal((await s.call("PUT", "/api/releases/2099.01.1-rec", rel("2099.01.1-rec", "recette"))).status, 201);
  assert.equal((await s.call("PUT", "/api/releases/2099.01.0", rel("2099.01.0", "retirée"))).status, 201);
});

test("version produit manquante : le message reprend le nom du produit", async () => {
  await s.login();
  const r = await s.call("PUT", "/api/releases/2099.09.1-dev", { ...rel("2099.09.1-dev", "dev"), version: "" });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Nimbus/);
});

test("suppression d'un environnement encore utilisé : refusée avec un message clair", async () => {
  await s.login();
  const sans = valid({ environnements: valid().environnements.filter(e => e.id !== "recette") });
  const r = await s.call("PUT", "/api/settings", sans);
  assert.equal(r.status, 409);
  assert.match(r.json.error, /Recette.*1 release l'utilise encore/);
  assert.ok((await s.call("GET", "/api/settings")).json.environnements.some(e => e.id === "recette"), "réglages inchangés");
  // Renommer le libellé reste possible.
  const renomme = valid({ environnements: valid().environnements.map(e => e.id === "recette" ? { ...e, libelle: "Pré-prod" } : e) });
  assert.equal((await s.call("PUT", "/api/settings", renomme)).status, 200);
  // Une fois la release supprimée, l'environnement peut disparaître.
  const { maj } = (await s.call("GET", "/api/releases")).json.find(r => r.release === "2099.01.1-rec");
  assert.equal((await s.call("DELETE", "/api/releases/2099.01.1-rec?base=" + maj)).status, 200);
  assert.equal((await s.call("PUT", "/api/settings", sans)).status, 200);
  assert.equal((await s.call("PUT", "/api/settings", valid())).status, 200);
});

test("une seule prod, y compris après mise en prod depuis un environnement personnalisé", async () => {
  await s.login();
  await s.call("PUT", "/api/releases/2099.02.1-rec", rel("2099.02.1-rec", "recette"));
  await s.call("PUT", "/api/releases/2099.02.1", rel("2099.02.1", "prod"));
  await s.call("PUT", "/api/releases/2099.02.2", rel("2099.02.2", "prod"));
  const all = (await s.call("GET", "/api/releases")).json;
  assert.deepEqual(all.filter(r => r.statut === "prod").map(r => r.release), ["2099.02.2"]);
  assert.equal(all.find(r => r.release === "2099.02.1").statut, "retirée");
});

// ---------- logo ----------
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);

test("logo importé : protégé, PNG accepté et servi avec le bon type et nosniff", async () => {
  assert.equal((await s.call("PUT", "/api/logo", { data: PNG.toString("base64") }, false)).status, 401);
  await s.login();
  assert.equal((await s.call("PUT", "/api/logo", JSON.stringify({ data: PNG.toString("base64") }), true, "text/plain")).status, 415);
  const r = await s.call("PUT", "/api/logo", { data: PNG.toString("base64") });
  assert.equal(r.status, 200);
  assert.match(r.json.logo, /^\/api\/logo\?v=\d+$/);
  const img = await fetch(s.base + "/api/logo");
  assert.equal(img.status, 200);
  assert.equal(img.headers.get("content-type"), "image/png");
  assert.equal(img.headers.get("x-content-type-options"), "nosniff");
  assert.ok(Buffer.from(await img.arrayBuffer()).equals(PNG));
});

test("logo importé : SVG, texte et image trop grosse refusés", async () => {
  await s.login();
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert.equal((await s.call("PUT", "/api/logo", { data: svg.toString("base64") })).status, 400);
  assert.equal((await s.call("PUT", "/api/logo", { data: "pas du base64 !" })).status, 400);
  const big = Buffer.concat([PNG, Buffer.alloc(200 * 1024)]);
  assert.equal((await s.call("PUT", "/api/logo", { data: big.toString("base64") })).status, 413);
});

test("logo importé : suppression", async () => {
  await s.login();
  const r = await s.call("DELETE", "/api/logo");
  assert.equal(r.status, 200);
  assert.equal(r.json.logo, "");
  assert.equal((await fetch(s.base + "/api/logo")).status, 404);
});

test("CSP : seule l'origine du logo https configuré est ajoutée à img-src", async () => {
  await s.login();
  const csp = async () => (await fetch(s.base + "/")).headers.get("content-security-policy");
  assert.match(await csp(), /img-src 'self' data:;/);
  assert.equal((await s.call("PUT", "/api/settings", valid({ logo: "https://cdn.exemple.fr/a/logo.png" }))).status, 200);
  assert.match(await csp(), /img-src 'self' data: https:\/\/cdn\.exemple\.fr;/);
  assert.equal((await s.call("PUT", "/api/settings", valid())).status, 200);
});
