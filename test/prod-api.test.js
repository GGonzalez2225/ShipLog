"use strict";
// Tests de l'API publique de la prod (issue #2) : GET /api/prod, GET /api/prod/composants/:composant,
// CORS (présent ici, absent des routes protégées), préflight OPTIONS, ETag et 304.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { freePort, waitForServer } = require("./helpers/server");
const SERVER = path.join(__dirname, "..", "server.js");
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-prod-"));

// Serveur sur un port libre, dossier de données ET dossier d'amorçage vides : instance vierge.
const DATA_DIR = tmpDir(), SEED_DIR = tmpDir();
let PORT, BASE;
let proc, cookie = "";

async function call(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* pas du JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}
// Appel « anonyme » : jamais de cookie, comme un dashboard hébergé ailleurs.
async function anon(method, url, headers = {}) {
  const res = await fetch(BASE + url, { method, headers });
  const text = await res.text();
  let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* pas du JSON */ }
  return { status: res.status, headers: res.headers, json, text };
}
const rel = (release, statut, composants, version = "1.0.0") => ({
  release, version, date: "2026-12-08", statut, composants, notes: "", create: true,
});
const settings = (over = {}) => ({
  produit: "Nimbus",
  composants: ["nimbus-api", "nimbus-web", "postgresql"],
  couleur: "#7c3aed",
  logo: "",
  numerotation: { release: "{AAAA}.{MM}.{N}{ENV}", version: "1.0.0" },
  environnements: [
    { id: "dev", libelle: "dev", suffixe: "-dev" },
    { id: "prod", libelle: "Production", suffixe: "" },
  ],
  ...over,
});

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR, SEED_DIR, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64), TRUST_PROXY: "" },
    stdio: "ignore",
  });
  await waitForServer(BASE, proc);
  const login = await call("POST", "/api/login", { password: "secret-test" });
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];
});
after(async () => {
  const exited = new Promise(r => proc.on("exit", r));
  proc.kill(); await exited;
  for (const d of [DATA_DIR, SEED_DIR]) fs.rmSync(d, { recursive: true, force: true });
});

test("sans release en prod : 200 avec « prod: null » et le nom du produit", async () => {
  const r = await anon("GET", "/api/prod");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { produit: "Mon produit", prod: null });
  assert.match(r.headers.get("content-type"), /^application\/json/);
  // Une release dev ne compte pas.
  assert.equal((await call("PUT", "/api/releases/2026.12.1-dev", rel("2026.12.1-dev", "dev", { api: "1.0" }))).status, 201);
  assert.equal((await anon("GET", "/api/prod")).json.prod, null);
});

test("composant unique sans prod : 404 JSON clair", async () => {
  const r = await anon("GET", "/api/prod/composants/api");
  assert.equal(r.status, 404);
  assert.equal(r.json.error, "Aucune release en prod.");
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
});

test("avec une prod : release, version, date, composants, liste ordonnée, liens de patchnotes, nom du produit des réglages", async () => {
  assert.equal((await call("PUT", "/api/settings", settings())).status, 200);
  const comp = { postgresql: "17.2", extra: "0.1", "nimbus-api": "2.1.1", "nimbus-web": "2.2" };
  assert.equal((await call("PUT", "/api/releases/2026.12.1", rel("2026.12.1", "prod", comp, "2.2.0"))).status, 201);
  assert.equal((await call("PUT", "/api/patchnotes/nimbus-api/2.1.1", { markdown: "# API 2.1.1" })).status, 201);
  // Patchnote d'une autre version : pas de lien.
  assert.equal((await call("PUT", "/api/patchnotes/nimbus-web/2.1", { markdown: "# Web 2.1" })).status, 201);

  const r = await anon("GET", "/api/prod");
  assert.equal(r.status, 200);
  assert.equal(r.json.produit, "Nimbus");
  const p = r.json.prod;
  assert.equal(p.release, "2026.12.1");
  assert.equal(p.version, "2.2.0");
  assert.equal(p.date, "2026-12-08");
  assert.equal(p.notes, "");
  assert.match(p.maj, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(p.composants, comp);
  assert.equal(p.statut, undefined, "pas de statut : c'est toujours la prod");
  // Ordre : composants par défaut d'abord (ordre des réglages), puis les autres (ordre du manifeste).
  assert.deepEqual(p.liste.map(c => c.composant), ["nimbus-api", "nimbus-web", "postgresql", "extra"]);
  assert.deepEqual(p.liste[0], { composant: "nimbus-api", version: "2.1.1", patchnote: "/api/patchnotes/nimbus-api/2.1.1" });
  assert.equal(p.liste[1].patchnote, null);
  // Le lien de patchnote fonctionne.
  assert.equal((await anon("GET", p.liste[0].patchnote)).json.markdown, "# API 2.1.1");
});

test("le nom du produit suit les réglages", async () => {
  assert.equal((await call("PUT", "/api/settings", settings({ produit: "Nimbus" }))).status, 200);
  assert.equal((await anon("GET", "/api/prod")).json.produit, "Nimbus");
  assert.equal((await call("PUT", "/api/settings", settings())).status, 200);
});

test("après passage d'une autre release en prod : la nouvelle est renvoyée", async () => {
  const comp = { "nimbus-api": "2.2.0", "nimbus-web": "2.3" };
  assert.equal((await call("PUT", "/api/releases/2026.12.2", rel("2026.12.2", "prod", comp, "2.3.0"))).status, 201);
  const p = (await anon("GET", "/api/prod")).json.prod;
  assert.equal(p.release, "2026.12.2");
  assert.equal(p.version, "2.3.0");
  assert.deepEqual(p.composants, comp);
  const all = (await anon("GET", "/api/releases")).json;
  assert.equal(all.find(r => r.release === "2026.12.1").statut, "retirée");
});

test("composant unique : version en prod, release et lien de patchnote", async () => {
  await call("PUT", "/api/patchnotes/nimbus-web/2.3", { markdown: "# Web 2.3" });
  const r = await anon("GET", "/api/prod/composants/nimbus-web");
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { produit: "Nimbus", release: "2026.12.2", composant: "nimbus-web", version: "2.3", patchnote: "/api/patchnotes/nimbus-web/2.3" });
  assert.ok(r.headers.get("etag"));
  const absent = await anon("GET", "/api/prod/composants/postgresql");
  assert.equal(absent.status, 404);
  assert.match(absent.json.error, /postgresql/);
  assert.equal((await anon("GET", "/api/prod/composants/%E0%A4%A")).status, 400, "URL mal encodée");
  assert.equal((await anon("GET", "/api/prod/inconnu")).status, 404);
});

test("composant au nom spécial (espaces, accents, /) : encodé dans l'URL", async () => {
  const comp = { "passerelle été": "1.0", "a/b": "2" };
  assert.equal((await call("PUT", "/api/releases/2026.12.3", rel("2026.12.3", "prod", comp))).status, 201);
  const r = await anon("GET", "/api/prod/composants/" + encodeURIComponent("passerelle été"));
  assert.equal(r.status, 200);
  assert.equal(r.json.version, "1.0");
  assert.equal((await anon("GET", "/api/prod/composants/" + encodeURIComponent("a/b"))).json.version, "2");
});

test("CORS : ouvert sur l'API de la prod, sans credentials", async () => {
  for (const url of ["/api/prod", "/api/prod/composants/a%2Fb"]) {
    const r = await anon("GET", url, { Origin: "https://dashboard.exemple.fr" });
    assert.equal(r.headers.get("access-control-allow-origin"), "*", url);
    assert.equal(r.headers.get("access-control-allow-credentials"), null, url);
    assert.match(r.headers.get("access-control-expose-headers"), /ETag/, url);
    assert.equal(r.headers.get("set-cookie"), null, url);
    assert.equal(r.headers.get("x-content-type-options"), "nosniff", url);
  }
});

test("CORS : absent des routes protégées, du login et des autres routes", async () => {
  const cases = [
    ["POST", "/api/login"], ["POST", "/api/logout"], ["GET", "/api/me"],
    ["PUT", "/api/releases/x"], ["DELETE", "/api/releases/x"], ["PUT", "/api/settings"],
    ["GET", "/api/settings"], ["GET", "/api/releases"], ["GET", "/api/patchnotes"], ["GET", "/"],
    ["OPTIONS", "/api/login"], ["OPTIONS", "/api/releases/x"],
  ];
  for (const [method, url] of cases) {
    const r = await anon(method, url, { Origin: "https://dashboard.exemple.fr" });
    assert.equal(r.headers.get("access-control-allow-origin"), null, method + " " + url);
    assert.equal(r.headers.get("access-control-allow-credentials"), null, method + " " + url);
  }
});

test("préflight OPTIONS : 204 avec les en-têtes CORS", async () => {
  const r = await anon("OPTIONS", "/api/prod", {
    Origin: "https://dashboard.exemple.fr", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "if-none-match",
  });
  assert.equal(r.status, 204);
  assert.equal(r.text, "");
  assert.equal(r.headers.get("access-control-allow-origin"), "*");
  assert.match(r.headers.get("access-control-allow-methods"), /GET/);
  assert.match(r.headers.get("access-control-allow-headers"), /If-None-Match/i);
  assert.equal((await anon("OPTIONS", "/api/prod/composants/x")).status, 204);
});

test("lecture seule : écriture refusée (405), même connecté", async () => {
  for (const method of ["POST", "PUT", "DELETE"]) {
    const r = await call(method, "/api/prod", {});
    assert.equal(r.status, 405, method);
    assert.match(r.headers.get("allow"), /GET/);
    assert.equal(r.headers.get("access-control-allow-origin"), "*");
  }
});

test("cache : ETag stable, 304 avec If-None-Match, nouvel ETag quand la prod change", async () => {
  const a = await anon("GET", "/api/prod");
  const etag = a.headers.get("etag");
  assert.match(etag, /^"[A-Za-z0-9_-]+"$/);
  assert.equal(a.headers.get("cache-control"), "no-cache");
  assert.equal((await anon("GET", "/api/prod")).headers.get("etag"), etag, "même contenu, même ETag");

  const nm = await anon("GET", "/api/prod", { "If-None-Match": etag });
  assert.equal(nm.status, 304);
  assert.equal(nm.text, "");
  assert.equal(nm.headers.get("etag"), etag);
  assert.equal(nm.headers.get("access-control-allow-origin"), "*");
  assert.equal((await anon("GET", "/api/prod", { "If-None-Match": '"autre", W/' + etag })).status, 304, "liste et ETag faible");
  assert.equal((await anon("GET", "/api/prod", { "If-None-Match": '"perime"' })).status, 200);

  // Une patchnote ajoutée change le corps (lien), donc l'ETag.
  await call("PUT", "/api/patchnotes/a%2Fb/2", { markdown: "# a/b 2" });
  const b = await anon("GET", "/api/prod", { "If-None-Match": etag });
  assert.equal(b.status, 200);
  assert.notEqual(b.headers.get("etag"), etag);
});

test("HEAD : en-têtes sans corps", async () => {
  const r = await anon("HEAD", "/api/prod");
  assert.equal(r.status, 200);
  assert.equal(r.text, "");
  assert.ok(r.headers.get("etag"));
});

test("plus de prod (release supprimée) : retour à « prod: null »", async () => {
  const all = (await anon("GET", "/api/releases")).json;
  for (const r of all.filter(x => x.statut === "prod")) assert.equal((await call("DELETE", "/api/releases/" + encodeURIComponent(r.release))).status, 200);
  assert.deepEqual((await anon("GET", "/api/prod")).json, { produit: "Nimbus", prod: null });
});

test("l'interface propose le lien vers l'API de la prod", async () => {
  const html = (await anon("GET", "/")).text;
  assert.match(html, /href="\/api\/prod"/);
  assert.match(html, /id="apiCopy"/);
});
