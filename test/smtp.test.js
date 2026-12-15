"use strict";
// Tests du client SMTP natif (lib/smtp.js) contre un faux serveur SMTP local.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const smtp = require("../lib/smtp.js");
const { startFakeSmtp, decodeQP, parseMime } = require("./helpers/fake-smtp.js");

const cfg = (port, over = {}) => ({
  host: "127.0.0.1", port, secure: false, requireTls: false, rejectUnauthorized: false,
  user: "robot", password: "s3cret", authMethod: "", from: "releases@example.com", fromName: "ShipLog Été",
  replyTo: "", ehloName: "test.local", timeout: 3000, ...over,
});
const msg = (to, over = {}) => ({ to, subject: "Mise en production : Nimbus 2.2.0", text: "Bonjour", html: "<p>Bonjour</p>", ...over });

// Décode les encoded-words RFC 2047 d'une valeur d'en-tête (repliée ou non).
const decodeWords = v => v.replace(/\?=\r\n =\?/g, "?==?").replace(/=\?UTF-8\?B\?([^?]+)\?=/g, (_, b) => Buffer.from(b, "base64").toString("utf8"));
const header = (head, name) => { const m = new RegExp("^" + name + ": ((?:.*)(?:\\r\\n .*)*)", "m").exec(head); return m && m[1]; };

// ---------- encodages ----------
test("RFC 2047 : ASCII inchangé, UTF-8 encodé en mots de 75 caractères au plus, sans couper un caractère", () => {
  assert.equal(smtp.encodeWords("Release 2026.12.1"), "Release 2026.12.1");
  const s = "Mise en production : « Nimbus » été 🚀 ".repeat(5);
  const enc = smtp.encodeWords(s);
  for (const line of enc.split("\r\n")) {
    assert.ok(line.trim().length <= 75, "mot trop long : " + line);
    assert.match(line.trim(), /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    // chaque mot se décode seul en UTF-8 valide (pas de séquence coupée)
    const b = Buffer.from(/\?B\?(.*)\?=/.exec(line)[1], "base64");
    assert.equal(Buffer.from(b.toString("utf8")).equals(b), true);
  }
  assert.equal(decodeWords(enc), s.trim());
  assert.match(smtp.encodeWords("=?faux?="), /^=\?UTF-8\?B\?/, "un texte qui ressemble à un encoded-word est encodé");
});

test("en-têtes : CR/LF neutralisés (pas d'injection), adresse invalide refusée", () => {
  const mime = smtp.buildMime({ from: "a@example.com", fromName: "Nom\r\nBcc: pirate@example.com", to: "b@example.com", subject: "Sujet\r\nBcc: pirate@example.com", text: "x", html: "x" });
  const head = mime.split("\r\n\r\n")[0];
  assert.ok(!/^Bcc:/mi.test(head), "aucun en-tête Bcc injecté");
  for (const l of head.split("\r\n")) assert.ok(/^[A-Za-z-]+: /.test(l) || /^ /.test(l), "ligne d'en-tête inattendue : " + l);
  assert.throws(() => smtp.formatAddress("b@example.com\r\nBcc: x@example.com"));
  assert.throws(() => smtp.formatAddress("pas une adresse"));
  assert.equal(smtp.formatAddress("b@example.com", 'Jean "JJ" Dupont'), '"Jean \\"JJ\\" Dupont" <b@example.com>');
  assert.match(smtp.formatAddress("b@example.com", "Équipe"), /^=\?UTF-8\?B\?.+\?= <b@example\.com>$/);
});

test("quoted-printable : lignes de 76 caractères au plus, réversible, espaces de fin et « = » encodés", () => {
  const src = "é".repeat(100) + "\nligne avec espace final \n" + "a=b ".repeat(40) + "\n\tTab";
  const qp = smtp.quotedPrintable(src);
  for (const l of qp.split("\r\n")) assert.ok(l.length <= 76, "ligne trop longue (" + l.length + ")");
  assert.ok(/=20$/m.test(qp), "espace final encodé");
  assert.equal(decodeQP(qp), src.replace(/\n/g, "\r\n"));
});

test("dot-stuffing : une ligne commençant par un point est doublée", () => {
  assert.equal(smtp.dotStuff(".a\r\nb\r\n.\r\n..c"), "..a\r\nb\r\n..\r\n...c");
  assert.equal(smtp.dotStuff("x\n.y"), "x\r\n..y");
});

test("Date RFC 5322 et validation d'adresse", () => {
  assert.equal(smtp.rfc5322Date(new Date(Date.UTC(2026, 11, 14, 9, 5, 7))), "Mon, 14 Dec 2026 09:05:07 +0000");
  assert.ok(smtp.validEmail("prenom.nom+tag@sous.example.com"));
  for (const bad of ["a@b", "a..b@example.com", ".a@example.com", "a@-example.com", "a b@example.com", "é@example.com", "a@example.com\n", "x".repeat(65) + "@example.com"]) assert.ok(!smtp.validEmail(bad), bad);
});

test("configuration : absente sans SMTP_HOST, TLS implicite sur 465, STARTTLS exigé par défaut", () => {
  assert.equal(smtp.smtpConfigFromEnv({}), null);
  const c = smtp.smtpConfigFromEnv({ SMTP_HOST: "smtp.example.com", SMTP_PORT: "465", SMTP_FROM: "r@example.com" });
  assert.equal(c.secure, true);
  const d = smtp.smtpConfigFromEnv({ SMTP_HOST: "smtp.example.com", SMTP_FROM: "r@example.com" });
  assert.equal(d.port, 587); assert.equal(d.secure, false); assert.equal(d.requireTls, true); assert.equal(d.rejectUnauthorized, true);
  assert.throws(() => smtp.smtpConfigFromEnv({ SMTP_HOST: "h", SMTP_FROM: "pas-une-adresse" }), /SMTP_FROM/);
  assert.throws(() => smtp.smtpConfigFromEnv({ SMTP_HOST: "h", SMTP_FROM: "r@example.com", SMTP_AUTH_METHOD: "CRAM-MD5" }), /SMTP_AUTH_METHOD/);
});

// ---------- dialogue avec le faux serveur ----------
test("envoi complet : EHLO, AUTH PLAIN, une transaction par destinataire, dot-stuffing, UTF-8", async () => {
  const s = await startFakeSmtp({ multilineGreeting: true });
  try {
    const text = "Bonjour,\n.ligne qui commence par un point\n.\nÉté 🚀 « guillemets »";
    const res = await smtp.sendMails(cfg(s.port), [msg("client1@example.com", { text, toName: "Client Un" }), msg("client2@example.com", { text })]);
    assert.deepEqual(res.map(r => r.ok), [true, true], JSON.stringify(res));
    const cmds = s.sessions[0].commands;
    assert.equal(cmds[0], "EHLO test.local");
    assert.equal(s.sessions[0].auth, "PLAIN");
    assert.equal(cmds.filter(c => c.startsWith("MAIL FROM:<releases@example.com>")).length, 2);
    assert.deepEqual(s.messages.map(m => m.to), [["client1@example.com"], ["client2@example.com"]], "un destinataire par message (pas d'adresses visibles entre clients)");
    for (let i = 0; i < 20 && cmds[cmds.length - 1] !== "QUIT"; i++) await new Promise(r => setTimeout(r, 25));
    assert.equal(cmds[cmds.length - 1], "QUIT", "session fermée proprement");
    const m = s.messages[0];
    assert.ok(m.stuffed.some(l => l.startsWith("..ligne")), "point doublé sur le fil");
    const { head, parts } = parseMime(m.raw);
    assert.equal(parts["text/plain"], text.replace(/\n/g, "\r\n"));
    assert.equal(parts["text/html"], "<p>Bonjour</p>");
    assert.equal(header(head, "To"), '"Client Un" <client1@example.com>');
    assert.equal(decodeWords(header(head, "From")), "ShipLog Été <releases@example.com>");
    assert.equal(header(head, "Subject"), "Mise en production : Nimbus 2.2.0");
    assert.match(header(head, "Message-ID"), /^<[^@\s]+@example\.com>$/);
    assert.match(header(head, "Date"), /^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} \+0000$/);
    assert.match(head, /^MIME-Version: 1\.0$/m);
    assert.match(head, /^Content-Type: multipart\/alternative; boundary=/m);
    assert.ok(!/^Bcc:/mi.test(head));
  } finally { await s.close(); }
});

test("AUTH LOGIN quand le serveur ne propose que LOGIN", async () => {
  const s = await startFakeSmtp({ auth: "LOGIN" });
  try {
    const [r] = await smtp.sendMails(cfg(s.port), [msg("a@example.com")]);
    assert.ok(r.ok, r.message);
    assert.equal(s.sessions[0].auth, "LOGIN");
  } finally { await s.close(); }
});

test("STARTTLS : chiffrement avant l'authentification", async () => {
  const s = await startFakeSmtp({ starttls: true });
  try {
    const [r] = await smtp.sendMails(cfg(s.port, { requireTls: true }), [msg("a@example.com")]);
    assert.ok(r.ok, r.message);
    assert.ok(s.sessions[0].commands.includes("STARTTLS"));
    assert.equal(s.sessions[0].tlsAtAuth, true, "AUTH envoyé après STARTTLS");
    assert.equal(s.messages.length, 1);
  } finally { await s.close(); }
});

test("STARTTLS : certificat non reconnu refusé par défaut", async () => {
  const s = await startFakeSmtp({ starttls: true });
  try {
    const [r] = await smtp.sendMails(cfg(s.port, { requireTls: true, rejectUnauthorized: true }), [msg("a@example.com")]);
    assert.equal(r.ok, false);
    assert.equal(s.sessions[0].auth, null, "aucune authentification");
  } finally { await s.close(); }
});

test("TLS implicite (port 465)", async () => {
  const s = await startFakeSmtp({ implicitTls: true });
  try {
    const [r] = await smtp.sendMails(cfg(s.port, { secure: true }), [msg("a@example.com")]);
    assert.ok(r.ok, r.message);
    assert.equal(s.messages.length, 1);
  } finally { await s.close(); }
});

test("STARTTLS exigé mais absent : rien n'est envoyé, pas de mot de passe en clair", async () => {
  const s = await startFakeSmtp();
  try {
    const res = await smtp.sendMails(cfg(s.port, { requireTls: true }), [msg("a@example.com"), msg("b@example.com")]);
    assert.deepEqual(res.map(r => r.ok), [false, false]);
    assert.match(res[0].message, /STARTTLS/);
    assert.ok(!s.sessions[0].commands.some(c => c.startsWith("AUTH")));
  } finally { await s.close(); }
});

test("destinataire refusé : échec pour lui seul, RSET puis envoi aux suivants", async () => {
  const s = await startFakeSmtp({ rejectRcpt: ["inconnu@example.com"] });
  try {
    const res = await smtp.sendMails(cfg(s.port), [msg("a@example.com"), msg("inconnu@example.com"), msg("c@example.com")]);
    assert.deepEqual(res.map(r => r.ok), [true, false, true]);
    assert.match(res[1].message, /550/);
    assert.ok(s.sessions[0].commands.includes("RSET"));
    assert.equal(s.messages.length, 2);
  } finally { await s.close(); }
});

test("mauvais identifiants : tous les envois échouent avec le message du serveur", async () => {
  const s = await startFakeSmtp();
  try {
    const res = await smtp.sendMails(cfg(s.port, { password: "faux" }), [msg("a@example.com"), msg("b@example.com")]);
    assert.deepEqual(res.map(r => r.ok), [false, false]);
    assert.match(res[0].message, /535/);
    assert.equal(s.messages.length, 0);
  } finally { await s.close(); }
});

test("serveur muet : délai dépassé, erreur propre", async () => {
  const s = await startFakeSmtp({ silent: true });
  try {
    const t0 = Date.now();
    const [r] = await smtp.sendMails(cfg(s.port, { timeout: 300 }), [msg("a@example.com")]);
    assert.equal(r.ok, false);
    assert.match(r.message, /Délai/);
    assert.ok(Date.now() - t0 < 3000);
  } finally { await s.close(); }
});

test("serveur injoignable : erreur propre", async () => {
  const s = await startFakeSmtp(); const port = s.port; await s.close();
  const [r] = await smtp.sendMails(cfg(port), [msg("a@example.com")]);
  assert.equal(r.ok, false);
  assert.match(r.message, /^SMTP : /);
});
