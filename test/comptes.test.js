"use strict";
// Comptes : amorçage, connexion, rôles, sessions, auteur dans le journal et les conflits.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { freePort, waitForServer } = require("./helpers/server");

const SERVER = path.join(__dirname, "..", "server.js");
const MDP = "mot-de-passe-1";
async function start(dir, env = {}) {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], { env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: "secret", SESSION_SECRET: "x".repeat(64), TRUST_PROXY: "true", ...env }, stdio: "ignore" });
  const exited = once(proc, "exit");
  await waitForServer(base, proc);
  let n = 0;
  const call = async (cookie, method, url, body) => {
    const res = await fetch(base + url, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body && JSON.stringify(body) });
    const sc = res.headers.get("set-cookie");
    return { status: res.status, json: await res.json(), cookie: sc && sc.split(";")[0] };
  };
  // Une IP différente à chaque connexion, sauf si elle est donnée : la limite d'essais a son propre test.
  const login = async (identifiant, password, ip = "10.0.0." + ++n) => {
    const res = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": ip }, body: JSON.stringify({ identifiant, password }) });
    const sc = res.headers.get("set-cookie");
    return { status: res.status, json: await res.json(), cookie: sc && sc.split(";")[0] };
  };
  return { call, login, stop: async () => { proc.kill(); await exited; } };
}
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-"));
const rm = d => fs.rmSync(d, { recursive: true, force: true });
const rel = (release, api = "1.0") => ({ release, version: "1.0.0", date: "2026-12-08", statut: "prod", composants: { api } });

const DIR = tmp();
let s, admin;
const create = async (identifiant, role = "editeur", nom = identifiant) => {
  const r = await s.call(admin, "POST", "/api/comptes", { identifiant, nom, role, password: MDP });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  return r.json;
};
const session = async (identifiant, mdp = MDP) => (await s.login(identifiant, mdp)).cookie;
const me = async c => (await s.call(c, "GET", "/api/me")).json;
before(async () => { s = await start(DIR); admin = await session("admin", "secret"); });
after(async () => { await s.stop(); rm(DIR); });

test("premier démarrage : ADMIN_PASSWORD crée « admin », mot de passe jamais écrit en clair", async () => {
  assert.deepEqual((await me(admin)).compte, { identifiant: "admin", nom: "Admin", role: "admin" });
  const txt = fs.readFileSync(path.join(DIR, "comptes.json"), "utf8");
  assert.ok(!txt.includes('"secret"') && txt.includes("scrypt$"));
});

test("connexion : identifiant exigé, casse ignorée, même erreur pour un compte inconnu", async () => {
  assert.equal((await s.login(undefined, "secret")).status, 401);
  const [a, b] = [await s.login("inconnu", "secret"), await s.login("admin", "faux")];
  assert.deepEqual([a.status, a.json], [b.status, b.json]);
  assert.equal((await s.login(" ADMIN ", "secret")).status, 200);
  for (const v of [{}, [], 12, null]) assert.equal((await s.login(v, v)).status, 401);
});

test("gestion des comptes : validations et données renvoyées", async () => {
  const c = await create("Zoe.Petit", "editeur", "Zoé Petit");
  assert.equal(c.identifiant, "zoe.petit");
  const liste = (await s.call(admin, "GET", "/api/comptes")).json;
  assert.ok(liste.length >= 2 && !/hash|serie|scrypt/.test(JSON.stringify(liste)));
  const post = b => s.call(admin, "POST", "/api/comptes", { identifiant: "x1", nom: "X", role: "editeur", password: MDP, ...b });
  assert.equal((await post({ identifiant: "zoe.petit" })).status, 409);
  for (const b of [{ identifiant: "é" }, { identifiant: "a b" }, { nom: " " }, { nom: "a\nb" }, { role: "chef" }, { password: "court" }, { password: 1234567890 }]) assert.equal((await post(b)).status, 400, JSON.stringify(b));
  assert.equal((await s.call(admin, "PUT", "/api/comptes/" + "0".repeat(36), { nom: "X", role: "editeur", actif: true })).status, 404);
  const duo = await Promise.all([post({ identifiant: "duo" }), post({ identifiant: "duo" })]);
  assert.deepEqual(duo.map(r => r.status).sort(), [201, 409], "créations simultanées");
});

test("rôles : ce qu'un éditeur peut et ne peut pas faire", async () => {
  await create("edit");
  const c = await session("edit");
  const st = (await s.call(null, "GET", "/api/settings")).json;
  const id = "00000000-0000-4000-8000-000000000000";
  const interdits = [["PUT", "/api/settings", st], ["PUT", "/api/logo", { data: "AAAA" }], ["DELETE", "/api/logo"], ["GET", "/api/comptes"], ["POST", "/api/comptes", {}], ["PUT", "/api/comptes/" + id, {}],
    ["POST", "/api/notifications/listes", {}], ["PUT", "/api/notifications/listes/" + id, {}], ["DELETE", "/api/notifications/listes/" + id], ["POST", "/api/notifications/tester", {}]];
  for (const [m, u, b] of interdits) {
    assert.equal((await s.call(c, m, u, b)).status, 403, m + " " + u);
    assert.equal((await s.call(null, m, u, b)).status, 401, m + " " + u + " sans session");
  }
  assert.equal((await s.call(c, "PUT", "/api/releases/ed1", { ...rel("ed1"), create: true })).status, 201);
  assert.equal((await s.call(c, "PUT", "/api/patchnotes/api/1.0", { markdown: "# x" })).status, 201);
  assert.equal((await s.call(c, "GET", "/api/journal")).status, 200);
});

test("éditeur : envoie aux listes sans voir les adresses", async () => {
  const l = (await s.call(admin, "POST", "/api/notifications/listes", { nom: "Clients", destinataires: [{ type: "email", valeur: "contact@client.example.com", libelle: "" }] })).json;
  await create("envoi", "editeur", "Emma Envoi");
  const c = await session("envoi");
  await s.call(c, "PUT", "/api/releases/ed2", { ...rel("ed2"), create: true });
  const vue = await s.call(c, "GET", "/api/notifications");
  assert.deepEqual(vue.json.listes[0].destinataires, [{ type: "email" }]);
  const r = await s.call(c, "POST", "/api/notifications/envoyer", { release: "ed2", listes: [l.id] });
  assert.deepEqual([r.status, r.json.resultats[0].destinataire], [200, "c…@client.example.com"]);
  assert.ok(!JSON.stringify([vue.json, r.json]).includes("contact@"));
  const h = (await s.call(admin, "GET", "/api/notifications")).json;
  assert.deepEqual(h.historique[0].auteur, { identifiant: "envoi", nom: "Emma Envoi" });
  assert.equal(h.listes[0].destinataires[0].valeur, "contact@client.example.com");
});

test("désactivation, réactivation et changement de rôle : effet immédiat", async () => {
  const a = await create("temp");
  const c = await session("temp");
  const put = b => s.call(admin, "PUT", "/api/comptes/" + a.id, { nom: "Temp", role: "editeur", actif: true, ...b });
  await put({ role: "admin" });
  assert.equal((await s.call(c, "GET", "/api/comptes")).status, 200, "la session suit le nouveau rôle");
  await put({ actif: false });
  assert.equal((await me(c)).authenticated, false);
  assert.equal((await s.login("temp", MDP)).status, 401);
  await put({});
  assert.equal((await me(c)).authenticated, false, "l'ancienne session ne revient pas");
  assert.equal((await s.login("temp", MDP)).status, 200);
  const c2 = await session("temp");
  assert.equal((await put({ password: "autre-mot-de-passe" })).status, 200);
  assert.equal((await me(c2)).authenticated, false, "mot de passe réinitialisé : session coupée");
  assert.equal((await s.login("temp", "autre-mot-de-passe")).status, 200);
});

test("changer son mot de passe : l'actuel est exigé, seule la session en cours continue", async () => {
  await create("moi");
  const [c1, c2] = [await session("moi"), await session("moi")];
  const put = (c, actuel, nouveau) => s.call(c, "PUT", "/api/me/password", { actuel, nouveau });
  assert.equal((await put(null, MDP, "nouveau-mdp-1")).status, 401);
  assert.equal((await put(c1, "faux", "nouveau-mdp-1")).status, 400);
  assert.equal((await put(c1, MDP, "court")).status, 400);
  const r = await put(c1, MDP, "nouveau-mdp-1");
  assert.equal(r.status, 200);
  assert.deepEqual([(await me(c1)).authenticated, (await me(c2)).authenticated, (await me(r.cookie)).authenticated], [false, false, true]);
  assert.deepEqual([(await s.login("moi", MDP)).status, (await s.login("moi", "nouveau-mdp-1")).status], [401, 200]);
});

test("limite d'essais : par identifiant, puis par IP, y compris en simultané", async () => {
  const st = async (n, id, ip) => (await Promise.all(Array.from({ length: n }, () => s.login(id, "faux", ip)))).map(r => r.status).sort();
  assert.deepEqual(await st(8, "admin", "20.0.0.1"), [401, 401, 401, 401, 401, 429, 429, 429]);
  assert.equal((await s.login("admin", "secret", "20.0.0.2")).status, 200, "pas de blocage du compte depuis une autre IP");
  // Une connexion réussie n'efface pas les essais faits sur un autre compte.
  await create("complice");
  await st(4, "admin", "20.0.0.3");
  assert.equal((await s.login("complice", MDP, "20.0.0.3")).status, 200);
  assert.deepEqual(await st(2, "admin", "20.0.0.3"), [401, 429]);
  for (let i = 0; i < 4; i++) await st(5, "u" + i, "20.0.0.4");
  assert.equal((await s.login("u9", "faux", "20.0.0.4")).status, 429);
});

test("auteur : dans le journal et le message de conflit, jamais dans les données publiques", async () => {
  await create("alice", "editeur", "Alice Martin");
  const c = await session("alice");
  const a = (await s.call(admin, "PUT", "/api/releases/j1", { ...rel("j1"), create: true })).json;
  const b = (await s.call(c, "PUT", "/api/releases/j1", { ...rel("j1", "2.0"), base: a.maj })).json;
  const ko = await s.call(admin, "PUT", "/api/releases/j1", { ...rel("j1", "3.0"), base: a.maj });
  assert.equal(ko.json.error, "La release j1 a été modifiée entre-temps par Alice Martin.");
  await s.call(c, "DELETE", "/api/releases/j1?base=" + b.maj);
  const ko2 = await s.call(admin, "PUT", "/api/releases/j1", { ...rel("j1", "3.0"), base: b.maj });
  assert.equal(ko2.json.error, "La release j1 a été supprimée entre-temps par Alice Martin.");
  const j = (await s.call(c, "GET", "/api/journal?release=j1")).json.entrees;
  assert.deepEqual(j.map(e => e.auteur.identifiant), ["alice", "alice", "admin"]);
  for (const u of ["/api/releases", "/api/prod", "/api/settings", "/api/patchnotes"]) assert.ok(!/alice|auteur/i.test(JSON.stringify((await s.call(null, "GET", u)).json)), u);
});

test("toujours au moins un administrateur actif, puis redémarrage et secours", async () => {
  const d = tmp();
  let x = await start(d), c = (await x.login("admin", "secret")).cookie;
  try {
    const moi = (await x.call(c, "GET", "/api/comptes")).json[0];
    const put = b => x.call(c, "PUT", "/api/comptes/" + moi.id, { nom: "Admin", role: "admin", actif: true, ...b });
    assert.equal((await put({ role: "editeur" })).status, 409);
    assert.equal((await put({ actif: false })).status, 409);
    const r = await put({ password: "nouveau-mdp-1" });
    assert.equal(r.status, 200);
    assert.equal((await x.call(r.cookie, "GET", "/api/comptes")).status, 200, "sa propre session est renouvelée");
    c = r.cookie;
    await x.call(c, "PUT", "/api/releases/r1", { ...rel("r1"), create: true });
    await x.stop();
    // ADMIN_PASSWORD ne sert plus une fois le compte créé.
    x = await start(d, { ADMIN_PASSWORD: "change" });
    assert.equal((await x.call(c, "GET", "/api/me")).json.authenticated, true, "session gardée après un redémarrage");
    assert.equal((await x.login("admin", "change")).status, 401);
    const base = "2020-01-01T00:00:00.000Z";
    assert.match((await x.call(c, "PUT", "/api/releases/r1", { ...rel("r1"), base })).json.error, /par Admin\.$/, "auteur relu depuis le journal");
    await x.stop();
    const out = spawnSync(process.execPath, [SERVER, "reset-admin"], { env: { ...process.env, DATA_DIR: d, ADMIN_PASSWORD: "secours" } });
    assert.equal(out.status, 0, String(out.stderr));
    x = await start(d);
    assert.equal((await x.call(c, "GET", "/api/me")).json.authenticated, false);
    assert.equal((await x.login("admin", "secours")).status, 200);
  } finally { await x.stop(); rm(d); }
});

test("sans ADMIN_PASSWORD ni compte : lecture seule ; fichier invalide : refus de démarrer sans l'écraser", async () => {
  const d = tmp();
  const x = await start(d, { ADMIN_PASSWORD: "" });
  try {
    assert.equal((await x.call(null, "GET", "/api/me")).json.writable, false);
    assert.equal((await x.login("admin", "")).status, 503);
    assert.ok(!fs.existsSync(path.join(d, "comptes.json")));
  } finally { await x.stop(); }
  fs.writeFileSync(path.join(d, "comptes.json"), '[{"identifiant":"admin"}]');
  const out = spawnSync(process.execPath, [SERVER], { env: { ...process.env, PORT: "0", DATA_DIR: d, ADMIN_PASSWORD: "secret" }, timeout: 10000 });
  assert.equal(out.status, 1);
  assert.equal(fs.readFileSync(path.join(d, "comptes.json"), "utf8"), '[{"identifiant":"admin"}]');
  rm(d);
});
