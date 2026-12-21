"use strict";
// Client SMTP minimal, sans dépendance (node:net, node:tls).
// Couvre : EHLO, STARTTLS (port 587) ou TLS implicite (port 465), AUTH PLAIN / LOGIN,
// MAIL FROM / RCPT TO / DATA avec dot-stuffing, réponses multi-lignes, délais d'attente.
// Message MIME : multipart/alternative texte + HTML en UTF-8 (quoted-printable), en-têtes
// encodés selon la RFC 2047, Date et Message-ID. Voir docs/notifications.md.

const net = require("node:net");
const tls = require("node:tls");
const os = require("node:os");
const crypto = require("node:crypto");
const { tr } = require("./lang.js");

// ---------- configuration (variables d'environnement, jamais data/ ni l'API) ----------
const yes = v => /^(1|true|yes|oui)$/i.test(String(v || "").trim());
const no = v => /^(0|false|no|non)$/i.test(String(v || "").trim());

// Adresse e-mail : ASCII uniquement (pas de SMTPUTF8), longueurs RFC 5321, pas de CR/LF possible.
const EMAIL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
function validEmail(s) {
  if (typeof s !== "string" || s.length > 254 || !EMAIL.test(s)) return false;
  return s.indexOf("@") <= 64;
}

// Renvoie null si SMTP_HOST est absent (e-mail désactivé) ; lève une erreur si la configuration est incohérente.
function smtpConfigFromEnv(env = process.env) {
  const host = String(env.SMTP_HOST || "").trim();
  if (!host) return null;
  const port = Number(env.SMTP_PORT) || 587;
  const secure = env.SMTP_SECURE ? yes(env.SMTP_SECURE) : port === 465;
  const from = String(env.SMTP_FROM || "").trim();
  if (!validEmail(from)) throw new Error("SMTP_FROM manquant ou invalide (adresse e-mail attendue).");
  const replyTo = String(env.SMTP_REPLY_TO || "").trim();
  if (replyTo && !validEmail(replyTo)) throw new Error("SMTP_REPLY_TO invalide (adresse e-mail attendue).");
  const method = String(env.SMTP_AUTH_METHOD || "").trim().toUpperCase();
  if (method && !["PLAIN", "LOGIN"].includes(method)) throw new Error("SMTP_AUTH_METHOD : PLAIN ou LOGIN.");
  return {
    host, port, secure,
    // Sans TLS implicite : STARTTLS exigé par défaut (jamais de mot de passe en clair).
    requireTls: !no(env.SMTP_REQUIRE_TLS),
    rejectUnauthorized: !no(env.SMTP_TLS_REJECT_UNAUTHORIZED),
    user: String(env.SMTP_USER || ""),
    password: String(env.SMTP_PASSWORD || ""),
    authMethod: method,
    from,
    fromName: String(env.SMTP_FROM_NAME || "").replace(/[\r\n]+/g, " ").trim(),
    replyTo,
    ehloName: String(env.SMTP_EHLO_NAME || os.hostname() || "localhost").replace(/[^A-Za-z0-9.-]/g, "") || "localhost",
    timeout: Number(env.SMTP_TIMEOUT_MS) || 15000,
  };
}

// ---------- encodages ----------
const CRLF = "\r\n";
const oneLine = s => String(s ?? "").replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim();

// RFC 2047 : encoded-words « =?UTF-8?B?…?= » d'au plus 75 caractères, coupés entre deux caractères
// (jamais au milieu d'une séquence UTF-8), repliés sur plusieurs lignes. Texte ASCII imprimable : inchangé.
function encodeWords(value) {
  const s = oneLine(value);
  if (/^[\x20-\x7e]*$/.test(s) && !/=\?/.test(s)) return s;
  const words = [];
  let chunk = "";
  for (const ch of s) {
    // 45 octets donnent 60 caractères base64 : 12 + 60 = 72 ≤ 75.
    if (Buffer.byteLength(chunk + ch) > 45) { words.push(chunk); chunk = ""; }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map(w => "=?UTF-8?B?" + Buffer.from(w).toString("base64") + "?=").join(CRLF + " ");
}
// Adresse avec nom affiché : « "Nom" <a@b> » (ASCII) ou « =?UTF-8?B?…?= <a@b> ».
function formatAddress(email, name) {
  if (!validEmail(email)) throw new Error(tr("Adresse e-mail invalide."));
  const n = oneLine(name);
  if (!n) return email;
  if (/^[\x20-\x7e]*$/.test(n) && !/=\?/.test(n)) return '"' + n.replace(/["\\]/g, "\\$&") + '" <' + email + ">";
  return encodeWords(n) + " <" + email + ">";
}

// Quoted-printable (RFC 2045) sur les octets UTF-8 : lignes de 76 caractères au plus (sauts « = » doux),
// fins de ligne CRLF conservées, espace ou tabulation en fin de ligne encodés.
function quotedPrintable(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  return lines.map(line => {
    const bytes = Buffer.from(line, "utf8");
    let out = "", cur = "";
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      const last = i === bytes.length - 1;
      let tok;
      if ((b === 0x20 || b === 0x09) && !last) tok = String.fromCharCode(b);
      else if (b >= 33 && b <= 126 && b !== 61) tok = String.fromCharCode(b);
      else tok = "=" + b.toString(16).toUpperCase().padStart(2, "0");
      // 75 + « = » de saut doux = 76.
      if (cur.length + tok.length > 75) { out += cur + "=" + CRLF; cur = ""; }
      cur += tok;
    }
    return out + cur;
  }).join(CRLF);
}

// Dot-stuffing (RFC 5321 §4.5.2) : une ligne qui commence par « . » reçoit un point de plus.
const dotStuff = data => String(data).replace(/\r?\n/g, CRLF).replace(/(^|\r\n)\./g, "$1..");

function rfc5322Date(d = new Date()) {
  const p = n => String(n).padStart(2, "0");
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${days[d.getUTCDay()]}, ${p(d.getUTCDate())} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} +0000`;
}

// Message complet (en-têtes + corps), lignes CRLF, avant dot-stuffing.
function buildMime({ from, fromName, to, toName, replyTo, subject, text, html, date = new Date(), messageId }) {
  const domain = from.split("@")[1];
  const boundary = "=_shiplog_" + crypto.randomBytes(12).toString("hex");
  const headers = [
    "From: " + formatAddress(from, fromName),
    "To: " + formatAddress(to, toName),
    ...(replyTo ? ["Reply-To: " + formatAddress(replyTo)] : []),
    "Subject: " + encodeWords(subject),
    "Date: " + rfc5322Date(date),
    "Message-ID: " + (messageId || "<" + Date.now() + "." + crypto.randomBytes(8).toString("hex") + "@" + domain + ">"),
    "MIME-Version: 1.0",
    // RFC 3834 : message automatique, les répondeurs « absent du bureau » ne doivent pas répondre.
    "Auto-Submitted: auto-generated",
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
  ];
  const part = (type, body) => [
    "--" + boundary,
    "Content-Type: " + type + "; charset=utf-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    quotedPrintable(body),
  ].join(CRLF);
  return headers.join(CRLF) + CRLF + CRLF
    + "Ce message est au format MIME." + CRLF + CRLF
    + part("text/plain", text) + CRLF
    + part("text/html", html) + CRLF
    + "--" + boundary + "--" + CRLF;
}

// ---------- dialogue SMTP ----------
class SmtpError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

class Connection {
  constructor(cfg) { this.cfg = cfg; this.buf = ""; this.lines = []; this.waiter = null; this.error = null; }

  open() {
    const { host, port, secure, timeout, rejectUnauthorized } = this.cfg;
    return new Promise((resolve, reject) => {
      const sock = secure
        ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, rejectUnauthorized })
        : net.connect({ host, port });
      const fail = err => { sock.destroy(); reject(err); };
      sock.setTimeout(timeout, () => fail(new SmtpError(tr("Délai dépassé pour la connexion au serveur SMTP."))));
      sock.once("error", fail);
      sock.once(secure ? "secureConnect" : "connect", () => { sock.removeListener("error", fail); this.attach(sock); resolve(); });
    });
  }

  attach(sock) {
    this.sock = sock;
    sock.setEncoding("utf8");
    sock.setTimeout(this.cfg.timeout, () => this.fatal(new SmtpError(tr("Délai dépassé : le serveur SMTP ne répond pas."))));
    sock.on("data", d => this.onData(d));
    sock.on("error", e => this.fatal(e));
    sock.on("close", () => this.fatal(new SmtpError(tr("Connexion SMTP fermée par le serveur."))));
  }

  detach() {
    this.sock.removeAllListeners("data"); this.sock.removeAllListeners("error");
    this.sock.removeAllListeners("close"); this.sock.setTimeout(0);
  }

  fatal(err) {
    if (this.error) return;
    this.error = err;
    if (this.waiter) { const w = this.waiter; this.waiter = null; w.reject(err); }
  }

  onData(d) {
    this.buf += d;
    if (this.buf.length > 64 * 1024) return this.fatal(new SmtpError(tr("Réponse SMTP trop longue.")));
    let i;
    while ((i = this.buf.indexOf("\n")) >= 0) {
      this.lines.push(this.buf.slice(0, i).replace(/\r$/, ""));
      this.buf = this.buf.slice(i + 1);
    }
    this.tryResolve();
  }

  // Une réponse est complète à la ligne « 250 texte » (les lignes « 250-texte » annoncent une suite).
  tryResolve() {
    if (!this.waiter) return;
    const end = this.lines.findIndex(l => !/^\d{3}-/.test(l));
    if (end < 0) return;
    const lines = this.lines.splice(0, end + 1);
    const code = Number(lines[lines.length - 1].slice(0, 3));
    const w = this.waiter; this.waiter = null;
    if (!(code >= 200 && code < 600)) return w.reject(new SmtpError(tr("Réponse SMTP illisible : {0}", lines.join(" | "))));
    w.resolve({ code, lines: lines.map(l => l.slice(4)), text: lines.join(" | ") });
  }

  read() {
    if (this.error) return Promise.reject(this.error);
    return new Promise((resolve, reject) => { this.waiter = { resolve, reject }; this.tryResolve(); });
  }

  write(line) {
    if (this.error) throw this.error;
    this.sock.write(line + CRLF);
  }

  // Envoie une commande et vérifie le code de réponse attendu.
  async cmd(line, expected, label = line.split(" ")[0]) {
    this.write(line);
    const r = await this.read();
    if (!expected.includes(r.code)) throw new SmtpError(tr("{0} refusé : {1}", label, r.text), r.code);
    return r;
  }

  async ehlo() {
    const r = await this.cmd("EHLO " + this.cfg.ehloName, [250], "EHLO");
    this.ext = new Map(r.lines.slice(1).map(l => { const [k, ...v] = l.split(" "); return [k.toUpperCase(), v.join(" ").toUpperCase()]; }));
  }

  async startTls() {
    await this.cmd("STARTTLS", [220]);
    this.detach();
    const { host, rejectUnauthorized } = this.cfg;
    await new Promise((resolve, reject) => {
      const s = tls.connect({ socket: this.sock, servername: net.isIP(host) ? undefined : host, rejectUnauthorized });
      s.once("error", reject);
      s.once("secureConnect", () => { s.removeListener("error", reject); this.buf = ""; this.lines = []; this.attach(s); resolve(); });
    });
    this.secured = true;
  }

  async auth() {
    const { user, password, authMethod } = this.cfg;
    const offered = (this.ext.get("AUTH") || "").split(/\s+/);
    const method = authMethod || (offered.includes("PLAIN") ? "PLAIN" : offered.includes("LOGIN") ? "LOGIN" : "");
    if (!method) throw new SmtpError(tr("Le serveur SMTP ne propose ni AUTH PLAIN ni AUTH LOGIN."));
    const b = s => Buffer.from(s, "utf8").toString("base64");
    if (method === "PLAIN") return this.cmd("AUTH PLAIN " + b("\0" + user + "\0" + password), [235], tr("Authentification"));
    await this.cmd("AUTH LOGIN", [334], tr("Authentification"));
    await this.cmd(b(user), [334], tr("Authentification (identifiant)"));
    await this.cmd(b(password), [235], tr("Authentification (mot de passe)"));
  }

  close() {
    if (!this.sock) return;
    try { if (!this.error) this.sock.write("QUIT" + CRLF); } catch { /* déjà fermé */ }
    this.sock.end();
    setTimeout(() => this.sock.destroy(), 1000).unref();
  }
}

// Ouvre une session prête à envoyer (salutation, EHLO, STARTTLS éventuel, AUTH éventuelle).
async function openSession(cfg) {
  const c = new Connection(cfg);
  await c.open();
  try {
    const hello = await c.read();
    if (hello.code !== 220) throw new SmtpError(tr("Salutation SMTP inattendue : {0}", hello.text), hello.code);
    await c.ehlo();
    if (!cfg.secure) {
      if (c.ext.has("STARTTLS")) { await c.startTls(); await c.ehlo(); }
      else if (cfg.requireTls) throw new SmtpError(tr("Le serveur SMTP ne propose pas STARTTLS (SMTP_REQUIRE_TLS=false pour l'autoriser, déconseillé)."));
    }
    if (cfg.user) await c.auth();
    return c;
  } catch (e) { c.close(); throw e; }
}

// Envoie plusieurs messages sur UNE connexion, une transaction par destinataire.
// messages : [{ to, toName, subject, text, html }] ; renvoie [{ to, ok, message }] dans le même ordre.
async function sendMails(cfg, messages) {
  if (!messages.length) return [];
  let c;
  try { c = await openSession(cfg); }
  catch (e) { return messages.map(m => ({ to: m.to, ok: false, message: tr("SMTP : {0}", e.message) })); }
  const results = [];
  try {
    for (const m of messages) {
      if (c.error) { results.push({ to: m.to, ok: false, message: tr("SMTP : {0}", c.error.message) }); continue; }
      try {
        if (!validEmail(m.to)) throw new SmtpError(tr("Adresse invalide."));
        await c.cmd("MAIL FROM:<" + cfg.from + ">", [250], "MAIL FROM");
        await c.cmd("RCPT TO:<" + m.to + ">", [250, 251], tr("Destinataire"));
        await c.cmd("DATA", [354]);
        const mime = buildMime({ from: cfg.from, fromName: m.fromName ?? cfg.fromName, replyTo: cfg.replyTo, ...m });
        c.sock.write(dotStuff(mime) + "." + CRLF);
        const r = await c.read();
        if (r.code !== 250) throw new SmtpError(tr("Message refusé : {0}", r.text), r.code);
        results.push({ to: m.to, ok: true, message: tr("Accepté par le serveur SMTP ({0})", r.text.slice(0, 120)) });
      } catch (e) {
        results.push({ to: m.to, ok: false, message: tr("SMTP : {0}", e.message) });
        // Transaction abandonnée : on remet la session à zéro pour le destinataire suivant.
        if (!c.error) { try { await c.cmd("RSET", [250]); } catch { /* la connexion est perdue : les suivants échoueront */ } }
      }
    }
  } finally { c.close(); }
  return results;
}

module.exports = { smtpConfigFromEnv, sendMails, buildMime, encodeWords, formatAddress, quotedPrintable, dotStuff, rfc5322Date, validEmail };
