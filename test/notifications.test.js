"use strict";
// Tests de l'API /api/notifications : authentification, validation, aperçu, envoi réel vers un faux
// serveur SMTP et un faux serveur HTTP (webhooks), historique, test d'un destinataire.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const http = require("node:http");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { startFakeSmtp, parseMime } = require("./helpers/fake-smtp.js");

const { freePort, waitForServer } = require("./helpers/server");
const SERVER = path.join(__dirname, "..", "server.js");
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-notif-"));
let proc, base, smtp, hooks, hookBase, cookie = "";
const received = [];

async function call(method, url, body, { auth = true, type = "application/json" } = {}) {
  const res = await fetch(base + url, {
    method,
    headers: { ...(body !== undefined ? { "Content-Type": type } : {}), ...(auth && cookie ? { Cookie: cookie } : {}) },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, text };
}
const rel = (release, statut, composants, date = "2026-12-01") => ({ release, version: "1.0.0", date, statut, composants, notes: "Interne", create: true });

before(async () => {
  smtp = await startFakeSmtp();
  hooks = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      received.push({ url: req.url, body: Buffer.concat(chunks).toString("utf8") });
      res.writeHead(req.url === "/panne" ? 503 : 200); res.end(req.url === "/panne" ? "indisponible" : "ok");
    });
  });
  await new Promise(r => hooks.listen(0, "127.0.0.1", r));
  hookBase = "http://127.0.0.1:" + hooks.address().port;

  const port = await freePort();
  base = "http://127.0.0.1:" + port;
  proc = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env, PORT: String(port), DATA_DIR, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64), TRUST_PROXY: "",
      SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port), SMTP_SECURE: "false", SMTP_REQUIRE_TLS: "false",
      SMTP_USER: "robot", SMTP_PASSWORD: "s3cret", SMTP_FROM: "releases@example.com", SMTP_FROM_NAME: "ShipLog",
      PUBLIC_URL: "https://releases.example.com/", NOTIFY_ALLOW_INSECURE_LOCAL: "true",
    },
    stdio: "ignore",
  });
  await waitForServer(base, proc);
});
after(async () => {
  proc.kill();
  await smtp.close();
  hooks.closeAllConnections(); hooks.close();
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

async function login() {
  const res = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ identifiant: "admin", password: "secret-test" }) });
  cookie = res.headers.get("set-cookie").split(";")[0];
}

test("tout est refusé sans connexion (401), y compris la lecture des listes", async () => {
  const reqs = [
    ["GET", "/api/notifications"],
    ["POST", "/api/notifications/listes", { nom: "X", destinataires: [] }],
    ["PUT", "/api/notifications/listes/00000000-0000-0000-0000-000000000000", { nom: "X", destinataires: [] }],
    ["DELETE", "/api/notifications/listes/00000000-0000-0000-0000-000000000000"],
    ["POST", "/api/notifications/apercu", { release: "x" }],
    ["POST", "/api/notifications/envoyer", { release: "x", listes: ["y"] }],
    ["POST", "/api/notifications/tester", { type: "email", valeur: "a@example.com" }],
  ];
  for (const [m, u, b] of reqs) assert.equal((await call(m, u, b, { auth: false })).status, 401, m + " " + u);
  assert.equal(smtp.messages.length, 0);
});

test("écritures et envois : Content-Type JSON exigé (415)", async () => {
  await login();
  const b = JSON.stringify({ nom: "X", destinataires: [] });
  assert.equal((await call("POST", "/api/notifications/listes", b, { type: "text/plain" })).status, 415);
  assert.equal((await call("POST", "/api/notifications/envoyer", b, { type: "application/x-www-form-urlencoded" })).status, 415);
});

test("listes : création, validation stricte, modification, suppression ; jamais de config SMTP renvoyée", async () => {
  await login();
  const bad = [
    { nom: "", destinataires: [] },
    { nom: "L", destinataires: [{ type: "email", valeur: "a@example.com\r\nBcc: pirate@example.com" }] },
    { nom: "L", destinataires: [{ type: "email", valeur: "pas-une-adresse" }] },
    { nom: "L", destinataires: [{ type: "slack", valeur: "ftp://example.com/x" }] },
    { nom: "L", destinataires: [{ type: "inconnu", valeur: "x" }] },
    { nom: "L", destinataires: Array.from({ length: 201 }, (_, i) => ({ type: "email", valeur: "u" + i + "@example.com" })) },
  ];
  for (const b of bad) { const r = await call("POST", "/api/notifications/listes", b); assert.equal(r.status, 400, JSON.stringify(b).slice(0, 80)); assert.ok(r.json.error); }

  const c = await call("POST", "/api/notifications/listes", { nom: "Brouillon", destinataires: [{ type: "email", valeur: "x@example.com" }] });
  assert.equal(c.status, 201);
  assert.match(c.json.id, /^[0-9a-f-]{36}$/);
  assert.equal((await call("POST", "/api/notifications/listes", { nom: "brouillon", destinataires: [] })).status, 400, "nom en double");
  const u = await call("PUT", "/api/notifications/listes/" + c.json.id, { nom: "Brouillon 2", destinataires: [], base: c.json.maj });
  assert.equal(u.status, 200); assert.equal(u.json.nom, "Brouillon 2");
  assert.equal((await call("DELETE", "/api/notifications/listes/" + c.json.id + "?base=" + u.json.maj)).status, 200);
  assert.equal((await call("DELETE", "/api/notifications/listes/" + c.json.id)).status, 404);

  const g = await call("GET", "/api/notifications");
  assert.equal(g.status, 200);
  assert.equal(g.json.email, true);
  assert.ok(!g.text.includes("s3cret") && !g.text.includes("robot") && !g.text.includes(String(smtp.port)), "aucune configuration SMTP dans la réponse");
});

test("aperçu et envoi : seule la release en prod, listes obligatoires", async () => {
  await login();
  assert.equal((await call("PUT", "/api/releases/r-dev", rel("r-dev", "dev", { api: "1.0" }))).status, 201);
  assert.equal((await call("POST", "/api/notifications/apercu", { release: "r-dev" })).status, 400);
  assert.equal((await call("POST", "/api/notifications/apercu", { release: "inexistante" })).status, 404);
  assert.equal((await call("POST", "/api/notifications/envoyer", { release: "r-dev", listes: [] })).status, 400);
});

test("envoi complet : un e-mail par destinataire, webhooks, résultats détaillés, historique", async () => {
  await login();
  await call("PUT", "/api/releases/2099.01.1", rel("2099.01.1", "prod", { api: "1.0", web: "2.0" }, "2099-01-05"));
  await call("PUT", "/api/releases/2099.02.1", rel("2099.02.1", "prod", { api: "1.1", web: "2.0" }, "2099-02-05"));
  await call("PUT", "/api/patchnotes/api/1.1", { markdown: "# API 1.1\n\n- Nouveauté **importante**" });

  const interne = (await call("POST", "/api/notifications/listes", { nom: "Équipe interne", destinataires: [
    { type: "email", valeur: "dev@example.com", libelle: "Équipe dev" },
    { type: "webhook", valeur: hookBase + "/generique" },
    { type: "teams", valeur: hookBase + "/teams" },
    { type: "slack", valeur: hookBase + "/slack" },
    { type: "webhook", valeur: hookBase + "/panne" },
  ] })).json;
  const clients = (await call("POST", "/api/notifications/listes", { nom: "Clients", destinataires: [
    { type: "email", valeur: "client-a@example.com" },
    { type: "email", valeur: "client-b@example.com" },
    { type: "email", valeur: "dev@example.com" }, // aussi dans « Équipe interne » : un seul message
  ] })).json;

  const ap = await call("POST", "/api/notifications/apercu", { release: "2099.02.1" });
  assert.equal(ap.status, 200);
  assert.equal(ap.json.sujet, "Mise en production : Nimbus 1.0.0 (release 2099.02.1)");
  assert.match(ap.json.texte, /\* api 1\.1 \(mis à jour, précédemment 1\.0\)/);
  assert.match(ap.json.texte, /Nouveauté \*\*importante\*\*/);
  assert.match(ap.json.texte, /https:\/\/releases\.example\.com/);
  assert.ok(!ap.json.texte.includes("Interne"), "notes internes de la release non diffusées");

  const before = smtp.messages.length;
  const r = await call("POST", "/api/notifications/envoyer", { release: "2099.02.1", listes: [interne.id, clients.id] });
  assert.equal(r.status, 200);
  assert.equal(r.json.resultats.length, 7, "dev@example.com dédoublonné");
  assert.equal(r.json.succes, 6); assert.equal(r.json.echecs, 1);
  const panne = r.json.resultats.find(x => !x.ok);
  assert.match(panne.message, /HTTP 503/);
  assert.ok(!panne.destinataire.includes("/panne"), "URL masquée dans les résultats");
  assert.deepEqual(r.json.resultats.find(x => x.destinataire === "dev@example.com").listes, ["Équipe interne", "Clients"]);

  const mails = smtp.messages.slice(before);
  assert.equal(mails.length, 3);
  for (const m of mails) assert.equal(m.to.length, 1, "un seul destinataire par e-mail");
  const { head, parts } = parseMime(mails.find(m => m.to[0] === "client-a@example.com").raw);
  assert.match(head, /^To: client-a@example\.com$/m);
  assert.ok(!head.includes("client-b@example.com") && !head.includes("dev@example.com"), "aucune autre adresse visible");
  assert.match(parts["text/html"], /<strong>importante<\/strong>/);
  assert.match(parts["text/plain"], /Nimbus 1\.0\.0/);

  const urls = received.map(x => x.url);
  for (const u of ["/generique", "/teams", "/slack", "/panne"]) assert.ok(urls.includes(u), u);
  assert.equal(JSON.parse(received.find(x => x.url === "/generique").body).release, "2099.02.1");

  const g = await call("GET", "/api/notifications");
  const h = g.json.historique[0];
  assert.equal(h.release, "2099.02.1"); assert.equal(h.succes, 6); assert.equal(h.echecs, 1);
  assert.deepEqual(h.listes, ["Équipe interne", "Clients"]);
  const disk = JSON.parse(fs.readFileSync(path.join(DATA_DIR, "notifications.json"), "utf8"));
  assert.equal(disk.listes.length, 2); assert.equal(disk.historique.length, 1);

  // Ancienne prod (retirée) : ne peut plus être notifiée.
  assert.equal((await call("POST", "/api/notifications/envoyer", { release: "2099.01.1", listes: [clients.id] })).status, 400);
  assert.equal((await call("POST", "/api/notifications/envoyer", { release: "2099.02.1", listes: ["inconnue"] })).status, 400);
});

test("tester un destinataire : message de test, résultat renvoyé, rien dans l'historique", async () => {
  await login();
  const before = smtp.messages.length;
  const r = await call("POST", "/api/notifications/tester", { type: "email", valeur: "test@example.com" });
  assert.equal(r.status, 200); assert.equal(r.json.ok, true, r.json.message);
  const { head } = parseMime(smtp.messages[before].raw);
  assert.match(head, /^Subject: \[Test\] /m);
  const w = await call("POST", "/api/notifications/tester", { type: "slack", valeur: hookBase + "/slack-test" });
  assert.equal(w.json.ok, true);
  assert.match(JSON.parse(received[received.length - 1].body).text, /^\[Test\]/);
  assert.equal((await call("POST", "/api/notifications/tester", { type: "email", valeur: "x" })).status, 400);
  assert.equal((await call("GET", "/api/notifications")).json.historique.length, 1);
});
