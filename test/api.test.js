"use strict";
// Tests d'API : lancent le serveur sur un port libre avec un dossier de données temporaire.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { freePort, waitForServer } = require("./helpers/server");
let PORT, BASE;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-"));
let proc, cookie = "";

const rel = (release, statut = "dev") => ({
  release, version: "1.0.0", date: "2026-12-08", statut,
  composants: { "nimbus-api": "1.0.0", postgresql: "4.3.1.9PE-2" }, notes: "",
});
async function call(method, url, body, withCookie = true) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(withCookie && cookie ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
}

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(PORT), DATA_DIR, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64) },
    stdio: "ignore",
  });
  await waitForServer(BASE, proc);
});
after(() => { proc.kill(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

test("lecture libre, données d'amorçage chargées", async () => {
  const r = await call("GET", "/api/releases", null, false);
  assert.equal(r.status, 200);
  assert.ok(Array.isArray(r.json));
});

test("écriture refusée sans connexion", async () => {
  const r = await call("PUT", "/api/releases/2099.01.1", rel("2099.01.1"), false);
  assert.equal(r.status, 401);
});

test("mauvais mot de passe refusé", async () => {
  const r = await call("POST", "/api/login", { password: "faux" }, false);
  assert.equal(r.status, 401);
});

test("connexion puis création, doublon refusé, suppression", async () => {
  const login = await call("POST", "/api/login", { password: "secret-test" }, false);
  assert.equal(login.status, 200);
  cookie = login.headers.get("set-cookie").split(";")[0];

  const created = await call("PUT", "/api/releases/2099.01.1", { ...rel("2099.01.1"), create: true });
  assert.equal(created.status, 201);
  const dup = await call("PUT", "/api/releases/2099.01.1", { ...rel("2099.01.1"), create: true });
  assert.equal(dup.status, 409);
  const del = await call("DELETE", "/api/releases/2099.01.1?base=" + created.json.maj);
  assert.equal(del.status, 200);
});

test("une seule release en prod : la précédente passe en retirée", async () => {
  await call("PUT", "/api/releases/2099.02.1", { ...rel("2099.02.1", "prod"), create: true });
  await call("PUT", "/api/releases/2099.02.2", { ...rel("2099.02.2", "prod"), create: true });
  const all = (await call("GET", "/api/releases")).json;
  const prods = all.filter(r => r.statut === "prod").map(r => r.release);
  assert.deepEqual(prods, ["2099.02.2"]);
  assert.equal(all.find(r => r.release === "2099.02.1").statut, "retirée");
});

test("données persistées sur disque", () => {
  const saved = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "releases.json"), "utf8"));
  assert.ok(saved.some(r => r.release === "2099.02.2"));
});

test("validation : statut inconnu refusé", async () => {
  const r = await call("PUT", "/api/releases/2099.03.1", { ...rel("2099.03.1", "beta"), create: true });
  assert.equal(r.status, 400);
});

// ---------- robustesse : entrées malformées ----------
async function raw(url, headers = {}) { return (await fetch(BASE + url, { headers })).status; }

test("cookie mal encodé : pas d'erreur serveur, non connecté", async () => {
  const res = await fetch(BASE + "/api/me", { headers: { Cookie: "shiplog_session=%E0%A4%A" } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).authenticated, false);
});

test("signature non ASCII de même longueur : pas d'erreur serveur", async () => {
  const res = await fetch(BASE + "/api/me", { headers: { Cookie: "shiplog_session=abc." + encodeURIComponent("é".repeat(43)) } });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).authenticated, false);
});

test("URL statique mal encodée : 404 et non 500", async () => {
  assert.equal(await raw("/%E0%A4%A"), 404);
});

test("numéro de release entouré d'espaces refusé (évite les doublons après trim)", async () => {
  const r = await call("PUT", "/api/releases/" + encodeURIComponent("2099.04.1 "), { ...rel("2099.04.1 "), create: true });
  assert.equal(r.status, 400);
});

// ---------- TRUST_PROXY : limite anti brute force par IP client derrière un reverse proxy ----------
async function startServer(env) {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-"));
  const p = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64), ...env },
    stdio: "ignore",
  });
  const base = `http://127.0.0.1:${port}`;
  await waitForServer(base, p);
  return { base, stop: () => { p.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const badLogin = (base, xff) => fetch(base + "/api/login", {
  method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": xff }, body: JSON.stringify({ password: "faux" }),
}).then(r => r.status);

test("TRUST_PROXY : la limite s'applique à l'IP client (dernière entrée de X-Forwarded-For)", async () => {
  const s = await startServer({ TRUST_PROXY: "true" });
  try {
    for (let i = 0; i < 5; i++) assert.equal(await badLogin(s.base, "9.9.9.9, 1.1.1.1"), 401);
    assert.equal(await badLogin(s.base, "9.9.9.9, 1.1.1.1"), 429);
    assert.equal(await badLogin(s.base, "2.2.2.2"), 401, "un autre client derrière le même proxy n'est pas bloqué");
    assert.equal(await badLogin(s.base, "1.1.1.1"), 429, "l'entrée de gauche, falsifiable, est ignorée");
  } finally { s.stop(); }
});

test("sans TRUST_PROXY, X-Forwarded-For est ignoré (non falsifiable)", async () => {
  const s = await startServer({ TRUST_PROXY: "" });
  try {
    for (let i = 0; i < 5; i++) await badLogin(s.base, "1.1.1." + i);
    assert.equal(await badLogin(s.base, "8.8.8.8"), 429);
  } finally { s.stop(); }
});

// ---------- changer ADMIN_PASSWORD invalide les sessions existantes ----------
test("changer le mot de passe déconnecte tout le monde ; un simple redémarrage non", async () => {
  const me = async (base, c) => (await (await fetch(base + "/api/me", { headers: { Cookie: c } })).json()).authenticated;
  const a = await startServer({ ADMIN_PASSWORD: "ancien" });
  let c;
  try {
    const login = await fetch(a.base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: "ancien" }) });
    c = login.headers.get("set-cookie").split(";")[0];
    assert.equal(await me(a.base, c), true);
  } finally { a.stop(); }
  const same = await startServer({ ADMIN_PASSWORD: "ancien" });
  try { assert.equal(await me(same.base, c), true, "même mot de passe : la session reste valable"); } finally { same.stop(); }
  const changed = await startServer({ ADMIN_PASSWORD: "nouveau" });
  try { assert.equal(await me(changed.base, c), false, "mot de passe changé : la session est invalidée"); } finally { changed.stop(); }
});

// ---------- patchnotes : une par composant et version ----------
const pn = (c, v) => "/api/patchnotes/" + encodeURIComponent(c) + "/" + encodeURIComponent(v);

test("patchnote : écriture protégée", async () => {
  const r = await call("PUT", pn("nimbus-api", "9.9.9"), { markdown: "# x" }, false);
  assert.equal(r.status, 401);
});

test("patchnote : création, index sans contenu, lecture, remplacement, suppression", async () => {
  const created = await call("PUT", pn("nimbus-api", "9.9.9"), { markdown: "# Nouveautés\n- a" });
  assert.equal(created.status, 201);
  const idx = (await call("GET", "/api/patchnotes", null, false)).json;
  const entry = idx.find(n => n.composant === "nimbus-api" && n.version === "9.9.9");
  assert.ok(entry && entry.maj);
  assert.equal(entry.markdown, undefined, "l'index ne transporte pas le contenu");
  const one = await call("GET", pn("nimbus-api", "9.9.9"), null, false);
  assert.equal(one.json.markdown, "# Nouveautés\n- a");
  assert.equal((await call("PUT", pn("nimbus-api", "9.9.9"), { markdown: "v2" })).status, 200);
  assert.equal((await call("GET", pn("nimbus-api", "9.9.9"), null, false)).json.markdown, "v2");
  assert.equal((await call("DELETE", pn("nimbus-api", "9.9.9"))).status, 200);
  assert.equal((await call("GET", pn("nimbus-api", "9.9.9"), null, false)).status, 404);
});

test("patchnote : persistée sur disque, version avec caractères spéciaux", async () => {
  assert.equal((await call("PUT", pn("postgresql", "4.3.1.9PE-2/x"), { markdown: "ok" })).status, 201);
  const saved = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "patchnotes.json"), "utf8"));
  assert.ok(saved.some(n => n.composant === "postgresql" && n.version === "4.3.1.9PE-2/x"));
});

test("patchnote : nom __proto__ sans effet de bord", async () => {
  assert.equal((await call("PUT", pn("__proto__", "1"), { markdown: "ok" })).status, 201);
  assert.equal((await call("GET", pn("__proto__", "1"), null, false)).json.markdown, "ok");
  assert.equal(({}).markdown, undefined);
});

test("patchnote : validation (vide, trop grosse, JSON exigé)", async () => {
  assert.equal((await call("PUT", pn("nimbus-api", "1"), { markdown: "  " })).status, 400);
  assert.equal((await call("PUT", pn("nimbus-api", "1"), { markdown: "a".repeat(200 * 1024 + 1) })).status, 413);
  const res = await fetch(BASE + pn("nimbus-api", "1"), { method: "PUT", headers: { Cookie: cookie, "Content-Type": "text/plain" }, body: "x" });
  assert.equal(res.status, 415);
});
