"use strict";
// Tests de lib/notify.js : validation des destinataires, contenu du message, charges utiles
// webhook générique / Teams / Slack (contre un faux serveur HTTP local), limites d'envoi.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const n = require("../lib/notify.js");

// ---------- faux serveur HTTP ----------
let srv, base;
const received = [];
before(async () => {
  srv = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", c => chunks.push(c));
    req.on("end", () => {
      received.push({ url: req.url, method: req.method, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      if (req.url === "/500") { res.writeHead(500); return res.end("panne"); }
      if (req.url === "/redirect") { res.writeHead(302, { Location: "http://127.0.0.1:1/ailleurs" }); return res.end(); }
      if (req.url === "/lent") return; // ne répond jamais
      if (req.url === "/gros") { res.writeHead(200); res.write("x".repeat(200 * 1024)); return res.end(); }
      if (req.url.startsWith("/teams")) { res.writeHead(202); return res.end(); }
      res.writeHead(200, { "Content-Type": "text/plain" }); res.end("ok");
    });
  });
  await new Promise(r => srv.listen(0, "127.0.0.1", r));
  base = "http://127.0.0.1:" + srv.address().port;
});
after(() => { srv.closeAllConnections(); srv.close(); });
const last = () => JSON.parse(received[received.length - 1].body);

// ---------- données ----------
const prec = { release: "2026.11.2", version: "2.1.0", date: "2026-11-19", statut: "retirée", composants: { api: "2.1.0", web: "2.2", worker: "1.5.1", ancien: "0.9" } };
const rel = { release: "2026.12.1", version: "2.2.0", date: "2026-12-02", statut: "prod", notes: "Note interne à ne pas diffuser", composants: { api: "2.1.1", web: "2.2", worker: "1.6", "<script>x</script>": "1.0" } };
const notes = [
  { composant: "api", version: "2.1.1", markdown: "# API 2.1.1\n\n- **Pagination** des relevés\n- <img src=x onerror=alert(1)>" },
  { composant: "web", version: "2.2", markdown: "# Web 2.2 (inchangé, ne doit pas apparaître)" },
];
const content = (over = {}) => n.buildContent({ produit: "Nimbus", couleur: "#7c3aed", release: rel, precedente: prec, notes, publicUrl: "https://releases.example.com", ...over });

// ---------- validation ----------
test("destinataires : e-mail validé et normalisé (minuscules), CR/LF refusés", () => {
  assert.deepEqual(n.validRecipient({ type: "email", valeur: " Jean.Dupont@Example.COM " }).value, { type: "email", valeur: "jean.dupont@example.com", libelle: "" });
  for (const v of ["pas-une-adresse", "a@b", "a@example.com\r\nBcc: x@example.com", "a@example.com>", "<a@example.com>"]) assert.ok(n.validRecipient({ type: "email", valeur: v }).error, v);
  assert.ok(n.validRecipient({ type: "fax", valeur: "1" }).error);
  assert.ok(n.validRecipient({ type: "email", valeur: "a@example.com", libelle: "x\ny" }).error);
  assert.ok(n.validRecipient({ type: "email", valeur: "a@example.com", libelle: "x".repeat(61) }).error);
});

test("webhooks : https obligatoire, pas d'identifiants, pas d'adresse locale ou privée (SSRF)", () => {
  assert.ok(n.validRecipient({ type: "slack", valeur: "https://hooks.slack.com/services/T000/B000/XXXX" }).value);
  assert.ok(n.validRecipient({ type: "teams", valeur: "https://prod-01.westeurope.logic.azure.com:443/workflows/abc/triggers/manual/paths/invoke?sig=xyz" }).value);
  const bad = ["http://hooks.example.com/x", "ftp://example.com/x", "https://user:pw@example.com/x", "https://localhost/x", "https://127.0.0.1/x",
    "https://10.0.0.5/x", "https://169.254.169.254/latest/meta-data", "https://192.168.1.1/x", "https://[::1]/x", "https://[::ffff:127.0.0.1]/x",
    "https://example.com/ x", "https://example.com/" + "a".repeat(2100), "javascript:alert(1)", ""];
  for (const v of bad) assert.ok(n.validRecipient({ type: "webhook", valeur: v }).error, v);
  assert.ok(n.validRecipient({ type: "webhook", valeur: base + "/ok" }, true).value, "http local accepté seulement en mode test");
});

test("adresses bloquées", () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) assert.ok(n.blockedIp(ip), ip);
  for (const ip of ["8.8.8.8", "172.32.0.1", "52.1.2.3", "2606:4700::1111"]) assert.ok(!n.blockedIp(ip), ip);
});

test("listes : nom obligatoire et unique, doublons et nombre de destinataires contrôlés", () => {
  const d = { type: "email", valeur: "a@example.com" };
  assert.ok(n.validList({ nom: "Clients", destinataires: [d] }).value);
  assert.ok(n.validList({ nom: "", destinataires: [] }).error);
  assert.ok(n.validList({ nom: "x".repeat(61), destinataires: [] }).error);
  assert.ok(n.validList({ nom: "clients", destinataires: [] }, [{ nom: "Clients" }]).error, "nom en double (sans casse)");
  assert.ok(n.validList({ nom: "L", destinataires: [d, { ...d, valeur: "A@EXAMPLE.COM" }] }).error, "doublon après normalisation");
  assert.ok(n.validList({ nom: "L", destinataires: Array.from({ length: n.MAX_DEST + 1 }, (_, i) => ({ type: "email", valeur: "u" + i + "@example.com" })) }).error);
  assert.ok(n.validList({ nom: "L", destinataires: "a@example.com" }).error);
});

test("masquage des URL de webhook", () => {
  const m = n.maskUrl("https://hooks.slack.com/services/T0000/B0000/abcdefghijklmnop");
  assert.ok(m.startsWith("https://hooks.slack.com/"));
  assert.ok(m.endsWith("mnop"));
  assert.ok(!m.includes("abcdefghijkl"));
});

// ---------- contenu ----------
test("contenu : changements vs prod précédente, patchnotes des seuls composants changés, rien d'interne", () => {
  const c = content();
  assert.equal(c.sujet, "Mise en production : Nimbus 2.2.0 (release 2026.12.1)");
  const byName = Object.fromEntries(c.data.composants.map(x => [x.nom, x]));
  assert.equal(byName.api.changement, "modifie"); assert.equal(byName.api.versionPrecedente, "2.1.0");
  assert.equal(byName.web.changement, "inchange");
  assert.equal(byName["<script>x</script>"].changement, "nouveau");
  assert.deepEqual(c.data.composantsRetires, [{ nom: "ancien", versionPrecedente: "0.9" }]);
  assert.deepEqual(c.data.patchnotes.map(p => p.composant), ["api"]);
  assert.match(c.texte, /\* api 2\.1\.1 \(mis à jour, précédemment 2\.1\.0\)/);
  assert.match(c.texte, /https:\/\/releases\.example\.com/);
  for (const s of [c.texte, c.html, JSON.stringify(c.data)]) assert.ok(!s.includes("Note interne"), "notes internes jamais diffusées");
  // HTML : tout est échappé, la patchnote passe par md() (HTML saisi neutralisé)
  assert.ok(!c.html.includes("<script>x</script>"));
  assert.ok(c.html.includes("&lt;script&gt;x&lt;/script&gt;"));
  assert.ok(!c.html.includes("<img"));
  assert.ok(c.html.includes("<strong>Pagination</strong>"));
  assert.ok(c.html.includes('href="https://releases.example.com"'));
});

test("contenu : première prod (sans précédente), message de test, extrait de patchnote borné", () => {
  const c = content({ precedente: null });
  assert.ok(c.data.composants.every(x => x.changement === "inchange"));
  assert.equal(c.data.patchnotes.length, 2, "sans prod précédente, toutes les patchnotes disponibles");
  const t = content({ test: true, precedente: null });
  assert.match(t.sujet, /^\[Test\] /);
  assert.equal(t.data.evenement, "test");
  const big = content({ notes: [{ composant: "api", version: "2.1.1", markdown: ("ligne de patchnote\n").repeat(3000) }] });
  assert.ok(big.data.patchnotes[0].extrait);
  assert.ok(big.data.patchnotes[0].markdown.length <= 20000);
});

test("prod précédente : la dernière prod ou retirée avant la release", () => {
  const rs = [
    { release: "2026.12.1", date: "2026-12-02", statut: "prod" },
    { release: "2026.12.3-dev", date: "2026-12-05", statut: "dev" },
    { release: "2026.11.2", date: "2026-11-19", statut: "retirée" },
    { release: "2026.11.1", date: "2026-11-03", statut: "retirée" },
  ];
  assert.equal(n.previousProd(rs, rs[0]).release, "2026.11.2");
  assert.equal(n.previousProd(rs, rs[3]), null);
});

// ---------- charges utiles et envoi ----------
test("webhook générique : POST JSON structuré", async () => {
  const [r] = await n.deliver([{ type: "webhook", valeur: base + "/generique", listes: ["Interne"] }], content(), { allowInsecure: true });
  assert.ok(r.ok, r.message);
  const req = received[received.length - 1];
  assert.equal(req.method, "POST");
  assert.match(req.headers["content-type"], /^application\/json/);
  const p = last();
  assert.equal(p.evenement, "mise_en_production");
  assert.equal(p.produit, "Nimbus"); assert.equal(p.version, "2.2.0"); assert.equal(p.release, "2026.12.1");
  assert.equal(p.releasePrecedente, "2026.11.2");
  assert.ok(Array.isArray(p.composants) && p.composants.length === 4);
  assert.equal(p.url, "https://releases.example.com");
  assert.ok(p.sujet && p.texte);
  assert.deepEqual(r.listes, ["Interne"]);
});

test("Teams : carte adaptative dans un message", async () => {
  const [r] = await n.deliver([{ type: "teams", valeur: base + "/teams" }], content(), { allowInsecure: true });
  assert.ok(r.ok, r.message);
  const p = last();
  assert.equal(p.type, "message");
  assert.equal(p.attachments[0].contentType, "application/vnd.microsoft.card.adaptive");
  const card = p.attachments[0].content;
  assert.equal(card.type, "AdaptiveCard");
  assert.ok(card.body.some(b => b.type === "FactSet" && b.facts.some(f => f.title === "api" && f.value.includes("précédemment 2.1.0"))));
  assert.equal(card.actions[0].url, "https://releases.example.com");
});

test("Slack : blocs mrkdwn, texte de repli, caractères spéciaux échappés", async () => {
  const [r] = await n.deliver([{ type: "slack", valeur: base + "/slack" }], content(), { allowInsecure: true });
  assert.ok(r.ok, r.message);
  const p = last();
  assert.equal(p.text, "Mise en production : Nimbus 2.2.0 (release 2026.12.1)");
  assert.equal(p.blocks[0].type, "header");
  const all = JSON.stringify(p.blocks);
  assert.ok(all.includes("&lt;script&gt;"), "< et > échappés pour Slack");
  assert.ok(!all.includes("<script>"));
  assert.ok(all.includes("<https://releases.example.com|Voir les releases en ligne>"));
  for (const b of p.blocks) if (b.text) assert.ok(b.text.text.length <= 3000);
});

test("échecs webhook : HTTP 500, redirection non suivie, délai dépassé, http refusé hors mode test", async () => {
  const [a] = await n.deliver([{ type: "webhook", valeur: base + "/500" }], content(), { allowInsecure: true });
  assert.equal(a.ok, false); assert.match(a.message, /HTTP 500 : panne/);
  const b = await n.postJson(base + "/redirect", {}, { allowInsecure: true });
  assert.equal(b.ok, false); assert.match(b.message, /redirection non suivie/);
  const t0 = Date.now();
  const c = await n.postJson(base + "/lent", {}, { allowInsecure: true, timeout: 300 });
  assert.equal(c.ok, false); assert.match(c.message, /Délai/); assert.ok(Date.now() - t0 < 2000);
  const d = await n.postJson(base + "/ok", {});
  assert.equal(d.ok, false); assert.match(d.message, /https/);
  const e = await n.postJson(base + "/gros", {}, { allowInsecure: true });
  assert.equal(e.ok, true, "réponse volumineuse : lue partiellement, sans erreur");
});

test("résolution DNS contrôlée : un nom qui pointe vers 127.0.0.1 est refusé", async () => {
  const err = await new Promise(r => n.safeLookup(false)("localhost", {}, e => r(e)));
  assert.match(String(err && err.message), /refusée/);
  const ok = await new Promise(r => n.safeLookup(true)("localhost", {}, (e, a) => r(a)));
  assert.ok(ok);
});

test("e-mail sans SMTP configuré : échec explicite, les webhooks partent quand même", async () => {
  const res = await n.deliver([{ type: "email", valeur: "a@example.com" }, { type: "webhook", valeur: base + "/ok" }], content(), { allowInsecure: true });
  assert.equal(res[0].ok, false); assert.match(res[0].message, /SMTP/);
  assert.equal(res[1].ok, true);
  assert.equal(res[1].destinataire, n.maskUrl(base + "/ok"), "URL masquée dans les résultats");
});
