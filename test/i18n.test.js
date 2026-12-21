"use strict";
// Traductions : dictionnaire complet, sans entrée inutile, et langue suivie par l'API et les messages.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EN, trIn, trnIn, pickLang, fmtDate } = require("../public/i18n.js");
const { buildContent, teamsPayload, slackPayload } = require("../lib/notify.js");
const { freePort, waitForServer, withBase } = require("./helpers/server");

const read = f => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
const STR = '"((?:[^"\\\\]|\\\\.)*)"';

// Textes traduits dans le code : tr("…"), L("…"), trIn(langue, "…"), trn(n, "…", "…").
function codeKeys() {
  const keys = new Set();
  for (const f of ["server.js", "lib/notify.js", "lib/smtp.js", "lib/notifications-api.js", "lib/comptes.js", "public/app.js"]) {
    const src = read(f);
    for (const re of [`\\b(?:tr|L)\\(\\s*${STR}`, `\\btrIn\\([\\w.]+, ${STR}`]) for (const m of src.matchAll(new RegExp(re, "g"))) keys.add(JSON.parse('"' + m[1] + '"'));
    for (const m of src.matchAll(new RegExp(`\\btrn\\([^"]+, ${STR}, ${STR}`, "g"))) { keys.add(m[1]); keys.add(m[2]); }
  }
  return keys;
}
// Textes fixes de la page : contenu des balises et attributs visibles.
function pageTexts() {
  const html = read("public/index.html").replace(/<!--[\s\S]*?-->|<(style|script)[\s\S]*?<\/\1>|<head>[\s\S]*?<\/head>/g, "");
  const out = html.split(/<[^>]*>/);
  for (const m of html.matchAll(/\s(?:title|placeholder|aria-label|alt)="([^"]*)"/g)) out.push(m[1]);
  return out.map(s => s.trim()).filter(s => /\p{L}/u.test(s));
}
// Identiques dans les deux langues, ou jamais traduits.
const NEUTRES = new Set(["ShipLog", "Releases", "FR", "EN", "Français", "English", "Langue / Language", "{AAAA}", "{MM}", "{N}", "{ENV}", "api&#10;web", "https://…", "alice.martin", "Alice Martin"]);

test("dictionnaire : chaque texte a sa traduction, aucune entrée inutile", () => {
  const page = pageTexts(), used = new Set([...codeKeys(), ...page]);
  assert.ok(used.size > 250, "textes trouvés : " + used.size);
  assert.deepEqual([...used].filter(k => !Object.hasOwn(EN, k) && !NEUTRES.has(k)), [], "textes sans anglais");
  assert.deepEqual(Object.keys(EN).filter(k => !used.has(k)), [], "entrées inutiles");
});

test("dictionnaire : mêmes jetons dans les deux langues", () => {
  const jetons = s => (s.match(/\{\w+\}/g) || []).sort();
  for (const [fr, en] of Object.entries(EN)) assert.deepEqual(jetons(en), jetons(fr), fr);
});

test("interface : pas de texte accentué hors de tr()", () => {
  const src = read("public/app.js").replace(/^\s*\/\/.*$/gm, "").replace(/\/\*.*?\*\//g, "").replace(/(?<=[;,{}\s])\/\/ .*$/gm, "")
    .replace(new RegExp(`\\b(?:tr|trn|I18N\\.trIn)\\([^"]*${STR}(?:, ${STR})?`, "g"), "");
  const restes = [...src.matchAll(/["'`>][^"'`<>\n]*[éèêàçùôî][^"'`<>\n]*/gi)].map(m => m[0]).filter(s => s !== '"retirée');
  assert.deepEqual(restes, []);
});

test("langue, pluriel et dates", () => {
  assert.deepEqual(["fr-CA,en;q=0.8", "en-US", "de,fr;q=0.5", "de", "", "*", undefined].map(pickLang), ["fr", "en", "fr", "en", "fr", "fr", "fr"]);
  assert.deepEqual([0, 1, 2].map(n => trnIn("fr", n, "{0} e-mail", "{0} e-mails")), ["0 e-mail", "1 e-mail", "2 e-mails"]);
  assert.deepEqual([0, 1, 2].map(n => trnIn("en", n, "{0} e-mail", "{0} e-mails")), ["0 emails", "1 email", "2 emails"]);
  assert.equal(trIn("en", "Release {0} ({1}).", "{1}", "$&"), "Release {1} ($&).", "arguments insérés tels quels");
  assert.deepEqual([fmtDate("fr", "2026-12-02"), fmtDate("en", "2026-12-02"), fmtDate("en", "")], ["02/12/2026", "2 Dec 2026", ""]);
});

test("messages envoyés en anglais, sans reste de français", () => {
  const r = { release: "2026.12.1", version: "2.2.0", date: "2026-12-02", composants: { api: "2.1.1", web: "2.2" } };
  const c = buildContent({
    produit: "Nimbus", langue: "en", release: r, publicUrl: "https://releases.example.com",
    precedente: { release: "2026.11.2", composants: { api: "2.1.0", old: "1.0" } },
    notes: [{ composant: "api", version: "2.1.1", markdown: "# API\n" + "Paging\n".repeat(5000) }],
  });
  assert.equal(c.sujet, "Released to production: Nimbus 2.2.0 (release 2026.12.1)");
  assert.match(c.texte, /\* api 2\.1\.1 \(updated, previously 2\.1\.0\)/);
  assert.match(c.texte, /released to production on 2 Dec 2026/);
  assert.match(c.html, /<html lang="en">/);
  for (const s of [c.texte, c.html, JSON.stringify(teamsPayload(c)), JSON.stringify(slackPayload(c))]) assert.doesNotMatch(s, /[éèêà]|Composant|nouveau|Voir|Notes de/);
});

test("API : erreurs dans la langue de la requête, réglage « langue »", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "shiplog-"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    env: { ...process.env, PORT: String(port), DATA_DIR: dir, ADMIN_PASSWORD: "secret-test", SESSION_SECRET: "x".repeat(64) }, stdio: "ignore",
  });
  try {
    await waitForServer(base, proc);
    const call = async (method, url, body, headers = {}) => {
      [url, body] = await withBase(base, method, url, body);
      const res = await fetch(base + url, { method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...headers }, body: body && JSON.stringify(body) });
      return { status: res.status, headers: res.headers, json: await res.json() };
    };
    // Requêtes simultanées dans deux langues : chacune reçoit la sienne.
    const errs = await Promise.all(["en", "fr", "en-US", "fr-FR"].map(l => call("PUT", "/api/releases/x", {}, { "Accept-Language": l })));
    assert.deepEqual(errs.map(e => e.json.error), ["Login required.", "Connexion requise.", "Login required.", "Connexion requise."]);

    const login = await call("POST", "/api/login", { identifiant: "admin", password: "secret-test" });
    const auth = { Cookie: login.headers.get("set-cookie").split(";")[0], "Accept-Language": "en" };
    const st = (await call("GET", "/api/settings")).json;
    assert.equal(st.langue, "fr");
    const ko = await call("PUT", "/api/settings", { ...st, langue: "de" }, auth);
    assert.deepEqual([ko.status, ko.json.error], [400, "Invalid message language: fr or en."]);
    assert.equal((await call("PUT", "/api/settings", { ...st, langue: "en" }, auth)).json.langue, "en");
    const { langue, ...ancien } = st;
    assert.equal((await call("PUT", "/api/settings", ancien, auth)).json.langue, "en", "champ absent : réglage gardé");

    const r = { release: "p1", version: "1.0.0", date: "2026-12-08", statut: "prod", composants: { api: "1.0" }, create: true };
    assert.equal((await call("PUT", "/api/releases/p1", r, auth)).status, 201);
    // Le message suit le réglage du produit, même si la personne connectée utilise l'interface en français.
    const ap = await call("POST", "/api/notifications/apercu", { release: "p1" }, { ...auth, "Accept-Language": "fr" });
    assert.equal(ap.json.sujet, "Released to production: Nimbus 1.0.0 (release p1)");
  } finally { proc.kill(); fs.rmSync(dir, { recursive: true, force: true }); }
});
