"use strict";
// Faux serveur SMTP pour les tests (node:net / node:tls) : enregistre le dialogue et les messages reçus.
// Options : auth ("PLAIN LOGIN", "LOGIN"…), user/pass, starttls (bool), implicitTls (bool),
// rejectRcpt (adresses refusées en 550), silent (n'envoie jamais de salutation), multilineGreeting.
const net = require("node:net");
const tls = require("node:tls");
const fs = require("node:fs");
const path = require("node:path");

const TLS_OPTS = {
  key: fs.readFileSync(path.join(__dirname, "..", "fixtures", "test-key.pem")),
  cert: fs.readFileSync(path.join(__dirname, "..", "fixtures", "test-cert.pem")),
};

function startFakeSmtp(opts = {}) {
  const o = { auth: "PLAIN LOGIN", user: "robot", pass: "s3cret", starttls: false, implicitTls: false, rejectRcpt: [], ...opts };
  const sessions = [], messages = [], socks = new Set();

  function serve(sock, session) {
    let buf = "", mode = "cmd", data = [], tx = null, authStep = null, loginUser = null;
    const w = l => sock.write(l + "\r\n");
    sock.setEncoding("utf8");
    const onData = chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (mode === "data") {
          if (line === ".") {
            mode = "cmd";
            // retrait du dot-stuffing, comme un vrai serveur
            const raw = data.map(l => l.startsWith(".") ? l.slice(1) : l).join("\r\n");
            messages.push({ from: tx.from, to: tx.to, raw, stuffed: data.slice() });
            session.commands.push("<DATA " + data.length + " lignes>");
            w("250 2.0.0 Ok: queued as TEST" + messages.length); data = []; tx = null;
          } else data.push(line);
          continue;
        }
        session.commands.push(line);
        if (authStep === "user") { loginUser = Buffer.from(line, "base64").toString(); authStep = "pass"; w("334 UGFzc3dvcmQ6"); continue; }
        if (authStep === "pass") {
          authStep = null;
          const ok = loginUser === o.user && Buffer.from(line, "base64").toString() === o.pass;
          session.auth = ok ? "LOGIN" : null; w(ok ? "235 2.7.0 Authentication successful" : "535 5.7.8 Authentication failed"); continue;
        }
        const up = line.toUpperCase();
        if (up.startsWith("EHLO")) {
          const ext = ["250-fake.example.com bonjour", "250-SIZE 10240000", "250-8BITMIME"];
          if (o.starttls && !session.tls) ext.push("250-STARTTLS");
          if (o.auth) ext.push("250-AUTH " + o.auth);
          ext.push("250 SMTPUTF8");
          sock.write(ext.join("\r\n") + "\r\n");
        } else if (up === "STARTTLS") {
          w("220 2.0.0 Ready to start TLS");
          sock.removeListener("data", onData);
          const t = new tls.TLSSocket(sock, { isServer: true, ...TLS_OPTS });
          session.tls = true;
          buf = "";
          serve(t, session);
          return;
        } else if (up.startsWith("AUTH PLAIN ")) {
          const [, u, p] = Buffer.from(line.slice(11), "base64").toString().split("\0");
          const ok = u === o.user && p === o.pass;
          session.auth = ok ? "PLAIN" : null; session.tlsAtAuth = !!session.tls;
          w(ok ? "235 2.7.0 Authentication successful" : "535 5.7.8 Authentication failed");
        } else if (up === "AUTH LOGIN") { authStep = "user"; session.tlsAtAuth = !!session.tls; w("334 VXNlcm5hbWU6"); }
        else if (up.startsWith("MAIL FROM:")) { tx = { from: line.slice(10).replace(/[<>]/g, ""), to: [] }; w("250 2.1.0 Ok"); }
        else if (up.startsWith("RCPT TO:")) {
          const to = line.slice(8).replace(/[<>]/g, "");
          if (o.rejectRcpt.includes(to)) w("550 5.1.1 <" + to + ">: Recipient address rejected");
          else { tx.to.push(to); w("250 2.1.5 Ok"); }
        } else if (up === "DATA") { mode = "data"; w("354 End data with <CR><LF>.<CR><LF>"); }
        else if (up === "RSET") { tx = null; w("250 2.0.0 Ok"); }
        else if (up === "QUIT") { w("221 2.0.0 Bye"); sock.end(); }
        else w("502 5.5.2 Error: command not recognized");
      }
    };
    sock.on("data", onData);
    sock.on("error", () => {});
  }

  const onConn = sock => {
    socks.add(sock); sock.on("close", () => socks.delete(sock));
    const session = { commands: [], tls: o.implicitTls, auth: null };
    sessions.push(session);
    if (o.silent) { sock.on("error", () => {}); return; }
    if (o.multilineGreeting) sock.write("220-fake.example.com ESMTP\r\n220-bienvenue\r\n220 pret\r\n");
    else sock.write("220 fake.example.com ESMTP\r\n");
    serve(sock, session);
  };
  const server = o.implicitTls ? tls.createServer(TLS_OPTS, onConn) : net.createServer(onConn);
  return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({
    port: server.address().port, sessions, messages,
    close: () => new Promise(r => { for (const s of socks) s.destroy(); server.close(() => r()); }),
    server,
  })));
}

// Décodage quoted-printable (pour vérifier ce que le client a encodé).
function decodeQP(s) {
  const bytes = [];
  const t = s.replace(/=\r\n/g, "");
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "=" && /^[0-9A-F]{2}$/.test(t.slice(i + 1, i + 3))) { bytes.push(parseInt(t.slice(i + 1, i + 3), 16)); i += 2; }
    else bytes.push(...Buffer.from(t[i], "latin1"));
  }
  return Buffer.from(bytes).toString("utf8");
}
// Parties MIME d'un message reçu : { headers, parts: { "text/plain": texte décodé, "text/html": … } }.
function parseMime(raw) {
  const [head, ...rest] = raw.split("\r\n\r\n");
  const body = rest.join("\r\n\r\n");
  const boundary = /boundary="([^"]+)"/.exec(head)[1];
  const parts = {};
  for (const chunk of body.split("--" + boundary).slice(1, -1)) {
    const [ph, ...pb] = chunk.replace(/^\r\n/, "").split("\r\n\r\n");
    const type = /Content-Type: ([^;]+)/.exec(ph)[1];
    parts[type] = decodeQP(pb.join("\r\n\r\n").replace(/\r\n$/, ""));
  }
  return { head, parts };
}

module.exports = { startFakeSmtp, decodeQP, parseMime };
