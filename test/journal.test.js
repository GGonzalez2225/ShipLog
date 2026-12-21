"use strict";
// Journal des modifications et conflits d'édition.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { freePort, waitForServer } = require("./helpers/server");

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-"));
const FILE = path.join(DATA_DIR, "journal.jsonl");
let base, proc, cookie = "";

async function start() {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), DATA_DIR, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64) }, stdio: "ignore",
  });
  await waitForServer(base, proc);
}
async function stop() { const end = once(proc, "exit"); proc.kill(); await end; }
async function call(method, url, body, auth = true) {
  const res = await fetch(base + url, {
    method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(auth ? { Cookie: cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, json: await res.json() };
}
const rel = (release, statut = "dev", api = "1.0.0") => ({ release, version: "1.0.0", date: "2026-12-08", statut, composants: { "nimbus-api": api }, notes: "" });
const put = (r, extra) => call("PUT", "/api/releases/" + r.release, { ...r, ...extra });
const journal = async release => (await call("GET", "/api/journal" + (release ? "?release=" + release : ""))).json;
const current = async id => (await call("GET", "/api/releases")).json.find(r => r.release === id);

before(async () => {
  await start();
  const r = await call("POST", "/api/login", { identifiant: "admin", password: "secret-test" }, false);
  cookie = r.headers.get("set-cookie").split(";")[0];
});
after(async () => { await stop(); fs.rmSync(DATA_DIR, { recursive: true, force: true }); });

test("journal : session exigée, lecture seule", async () => {
  assert.equal((await call("GET", "/api/journal", null, false)).status, 401);
  assert.equal((await call("DELETE", "/api/journal")).status, 405);
});

test("création, modification et suppression : avant et après conservés", async () => {
  const a = (await put(rel("r1"), { create: true })).json;
  const b = (await put(rel("r1", "dev", "1.1.0"), { base: a.maj })).json;
  assert.equal((await call("DELETE", "/api/releases/r1?base=" + b.maj)).status, 200);
  const j = await journal("r1");
  assert.equal(j.total, 3);
  assert.deepEqual(j.entrees.map(e => e.action), ["suppression", "modification", "creation"]);
  assert.deepEqual(j.entrees[0].avant, b);
  assert.equal(j.entrees[0].apres, null);
  assert.deepEqual([j.entrees[1].avant, j.entrees[1].apres], [a, b]);
  assert.equal(j.entrees[2].avant, null);
  assert.equal(b.base, undefined, "« base » n'est pas enregistrée dans la release");
});

test("mise en prod : le retrait de l'ancienne prod est journalisé avec sa cause", async () => {
  await put(rel("p1", "prod"), { create: true });
  await put(rel("p2", "prod"), { create: true });
  const [e] = (await journal("p1")).entrees;
  assert.deepEqual([e.action, e.cause, e.avant.statut, e.apres.statut], ["retrait", "p2", "prod", "retirée"]);
});

test("conflit : la deuxième modification est refusée, rien n'est écrasé ni journalisé", async () => {
  const a = (await put(rel("c1"), { create: true })).json;
  const premier = await put(rel("c1", "dev", "2.0.0"), { base: a.maj });
  assert.equal(premier.status, 200);
  const second = await put(rel("c1", "dev", "3.0.0"), { base: a.maj });
  assert.equal(second.status, 409);
  assert.equal(second.json.conflit, true);
  assert.deepEqual(second.json.actuelle, premier.json);
  assert.deepEqual(await current("c1"), premier.json);
  assert.equal((await journal("c1")).total, 2);
  // Après avoir vu la version actuelle, on peut la remplacer.
  assert.equal((await put(rel("c1", "dev", "3.0.0"), { base: premier.json.maj })).status, 200);
});

test("conflit : modification sans base et suppression périmée refusées", async () => {
  const a = (await put(rel("c2"), { create: true })).json;
  assert.equal((await put(rel("c2", "dev", "2.0.0"))).status, 409);
  assert.equal((await call("DELETE", "/api/releases/c2")).status, 409);
  const b = (await put(rel("c2", "dev", "2.0.0"), { base: a.maj })).json;
  assert.equal((await call("DELETE", "/api/releases/c2?base=" + a.maj)).status, 409);
  assert.deepEqual(await current("c2"), b);
});

test("conflit : release supprimée pendant la modification", async () => {
  const a = (await put(rel("c3"), { create: true })).json;
  await call("DELETE", "/api/releases/c3?base=" + a.maj);
  const r = await put(rel("c3"), { base: a.maj });
  assert.equal(r.status, 409);
  assert.equal(r.json.actuelle, null);
  assert.equal(await current("c3"), undefined);
});

test("conflit : un formulaire ouvert sur l'ancienne prod ne la remet pas en prod", async () => {
  const a = (await put(rel("q1", "prod"), { create: true })).json;
  await put(rel("q2", "prod"), { create: true });
  assert.equal((await put(rel("q1", "prod"), { base: a.maj })).status, 409);
  assert.equal((await current("q2")).statut, "prod");
});

test("modifications simultanées : une seule passe", async () => {
  const a = (await put(rel("s1"), { create: true })).json;
  const st = (await Promise.all(["2", "3", "4", "5"].map(v => put(rel("s1", "dev", v), { base: a.maj })))).map(r => r.status).sort();
  assert.deepEqual(st, [200, 409, 409, 409]);
  assert.equal((await journal("s1")).total, 2);
});

test("journal impossible à écrire : release non écrite sur disque, entrée rattrapée ensuite", async () => {
  const sauve = fs.readFileSync(FILE);
  fs.rmSync(FILE); fs.mkdirSync(FILE); // un dossier à la place du fichier : l'ajout échoue
  assert.equal((await put(rel("e1"), { create: true })).status, 500);
  assert.ok(!fs.readFileSync(path.join(DATA_DIR, "releases.json"), "utf8").includes('"e1"'));
  fs.rmdirSync(FILE); fs.writeFileSync(FILE, sauve);
  assert.equal((await put(rel("e2"), { create: true })).status, 201);
  assert.equal((await journal("e1")).total, 1);
  assert.equal((await journal("e2")).total, 1);
});

test("redémarrage : journal conservé, dernière ligne coupée sans effet sur les suivantes", async () => {
  const { total } = await journal();
  await stop();
  fs.appendFileSync(FILE, '{"date":"2026-');
  await start();
  assert.equal((await journal()).total, total);
  await put(rel("z1"), { create: true });
  assert.equal((await journal()).total, total + 1);
});

test("au plus 200 entrées renvoyées, les plus récentes d'abord", async () => {
  await stop();
  const { date } = JSON.parse(fs.readFileSync(FILE, "utf8").split("\n")[0]);
  fs.appendFileSync(FILE, Array.from({ length: 250 }, (_, i) => JSON.stringify({ date, action: "creation", release: "g", avant: null, apres: { release: "g", version: String(i) } }) + "\n").join(""));
  await start();
  const j = await journal("g");
  assert.deepEqual([j.total, j.entrees.length, j.entrees[0].apres.version], [250, 200, "249"]);
});
