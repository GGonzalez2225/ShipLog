"use strict";
// Notifications de mise en production : listes de destinataires (e-mail, webhook générique,
// Teams, Slack), contenu du message, charges utiles et envoi. Sans dépendance.
// Le serveur (server.js) ne fait que stocker les listes et appeler ces fonctions. Voir docs/notifications.md.

const http = require("node:http");
const https = require("node:https");
const dns = require("node:dns");
const net = require("node:net");
const { md } = require("../public/markdown.js");
const { trIn, fmtDate } = require("../public/i18n.js");
const { tr } = require("./lang.js");
const { sendMails, validEmail } = require("./smtp.js");

const TYPES = ["email", "webhook", "teams", "slack"];
const TYPE_LABEL = { email: "E-mail", webhook: "Webhook", teams: "Teams", slack: "Slack" };
const MAX_LISTES = 50;
const MAX_DEST = 200;          // destinataires par liste
const MAX_ENVOI = 500;         // destinataires distincts par envoi
const MAX_URL = 2048;
const WEBHOOK_TIMEOUT = 10000; // ms, requête complète
const MAX_REPONSE = 64 * 1024; // octets lus au plus dans la réponse d'un webhook
const EXTRAIT = 20000;         // caractères de patchnote au plus par composant dans un message
const CTRL = /[\u0000-\u001f\u007f]/;

// ---------- validation ----------
// allowInsecure : réservé aux tests (NOTIFY_ALLOW_INSECURE_LOCAL) ; autorise http:// et les adresses locales.
function urlProblem(v, allowInsecure) {
  if (typeof v !== "string" || !v || v.length > MAX_URL || CTRL.test(v) || /\s/.test(v)) return tr("URL invalide (2048 caractères max, sans espace).");
  let u;
  try { u = new URL(v); } catch { return tr("URL invalide."); }
  if (u.username || u.password) return tr("URL refusée : identifiants dans l'URL.");
  if (u.protocol !== "https:" && !(allowInsecure && u.protocol === "http:")) return tr("Seules les URL https:// sont acceptées pour les webhooks.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!allowInsecure && (host === "localhost" || host.endsWith(".localhost") || (net.isIP(host) && blockedIp(host)))) return tr("URL refusée : adresse locale ou privée.");
  return null;
}

// Plages non routables sur Internet : boucle locale, réseaux privés, lien local (dont 169.254.169.254,
// métadonnées cloud), CGNAT, multicast, réservé. Un webhook ne doit pas viser le réseau interne (SSRF).
function blockedIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19));
  }
  const s = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (mapped) return blockedIp(mapped[1]);
  return s === "::" || s === "::1" || /^f[cd]/.test(s) || /^fe[89ab]/.test(s) || /^ff/.test(s) || s.startsWith("64:ff9b:") || s.startsWith("::ffff:");
}

// Destinataire : { type, valeur, libelle? }. Renvoie { error } ou { value } normalisé.
function validRecipient(d, allowInsecure = false) {
  if (!d || typeof d !== "object" || Array.isArray(d)) return { error: tr("Destinataire invalide.") };
  if (!TYPES.includes(d.type)) return { error: tr("Type de destinataire inconnu : e-mail, webhook, teams ou slack.") };
  if (typeof d.valeur !== "string") return { error: tr("Valeur du destinataire manquante.") };
  const libelle = d.libelle == null ? "" : d.libelle;
  if (typeof libelle !== "string" || libelle.length > 60 || CTRL.test(libelle)) return { error: tr("Libellé de destinataire invalide (60 caractères max).") };
  let valeur = d.valeur.trim();
  if (d.type === "email") {
    // En minuscules : en pratique, aucune messagerie ne distingue la casse ; évite les doublons.
    valeur = valeur.toLowerCase();
    if (!validEmail(valeur)) return { error: tr("Adresse e-mail invalide : {0}", valeur.slice(0, 80)) };
  } else {
    const p = urlProblem(valeur, allowInsecure);
    if (p) return { error: p };
  }
  return { value: { type: d.type, valeur, libelle: libelle.trim() } };
}

// Liste nommée : { nom, destinataires: [...] }. autres : listes existantes (contrôle des doublons de nom).
function validList(b, autres = [], allowInsecure = false) {
  if (!b || typeof b !== "object" || Array.isArray(b)) return { error: tr("Corps invalide.") };
  if (typeof b.nom !== "string" || !b.nom.trim() || b.nom.length > 60 || CTRL.test(b.nom)) return { error: tr("Nom de liste manquant ou trop long (60 caractères max).") };
  const nom = b.nom.trim();
  if (autres.some(l => l.nom.toLowerCase() === nom.toLowerCase())) return { error: tr("Une liste porte déjà ce nom : {0}", nom) };
  if (!Array.isArray(b.destinataires) || b.destinataires.length > MAX_DEST) return { error: tr("Destinataires : une liste de {0} au maximum.", MAX_DEST) };
  const out = [];
  for (const d of b.destinataires) {
    const v = validRecipient(d, allowInsecure);
    if (v.error) return v;
    if (out.some(x => x.type === v.value.type && x.valeur === v.value.valeur)) return { error: tr("Destinataire en double : {0}", mask(v.value)) };
    out.push(v.value);
  }
  return { value: { nom, destinataires: out } };
}

// URL de webhook masquée (ce sont des secrets) : origine, début du chemin et 4 derniers caractères.
function maskUrl(v) {
  try {
    const u = new URL(v), rest = u.pathname + u.search;
    return u.origin + (rest.length > 14 ? rest.slice(0, 8) + "…" + rest.slice(-4) : "/…");
  } catch { return "…"; }
}
const mask = d => d.type === "email" ? d.valeur : maskUrl(d.valeur);

// ---------- contenu ----------
const escHtml = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const oneLine = s => String(s ?? "").replace(/[\r\n\t\u0000-\u001f\u007f]+/g, " ").trim();

// Ordre de l'historique (même tri que l'interface) : date décroissante, puis numéro décroissant.
const byRecent = (a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.release).localeCompare(String(a.release), "fr", { numeric: true });
// Prod précédente : release prod ou retirée (ancienne prod) qui précède la release donnée.
function previousProd(releases, r) {
  const all = [...releases].sort(byRecent);
  const i = all.findIndex(x => x.release === r.release);
  return all.slice(i + 1).find(x => x.statut === "prod" || x.statut === "retirée") || null;
}

// Extrait de patchnote borné, coupé en fin de ligne.
function excerpt(markdown, max = EXTRAIT) {
  const s = String(markdown || "");
  if (s.length <= max) return { texte: s, coupe: false };
  const cut = s.lastIndexOf("\n", max);
  return { texte: s.slice(0, cut > max / 2 ? cut : max), coupe: true };
}

// Contenu commun à tous les canaux. Volontairement sans les notes internes de la release ni les
// environnements de travail : le message peut partir chez des clients.
// langue : réglage du produit, pas celle de la personne connectée (le message part chez des tiers).
// { produit, couleur, langue, release, precedente, notes: [{ composant, version, markdown }], publicUrl, test }
function buildContent({ produit, couleur = "#2563eb", langue = "fr", release: r, precedente, notes = [], publicUrl = "", test = false }) {
  const L = (key, ...args) => trIn(langue, key, ...args);
  const avant = precedente ? precedente.composants || {} : null;
  const composants = Object.entries(r.composants || {}).map(([nom, version]) => {
    const ancienne = avant ? (avant[nom] ?? null) : null;
    const changement = !avant ? "inchange" : ancienne === null ? "nouveau" : ancienne !== version ? "modifie" : "inchange";
    return { nom, version, versionPrecedente: ancienne, changement };
  });
  const retires = avant ? Object.entries(avant).filter(([k]) => !(k in (r.composants || {}))).map(([nom, v]) => ({ nom, versionPrecedente: v })) : [];
  // Patchnotes des composants nouveaux ou modifiés (tous les composants s'il n'y a pas de prod précédente).
  const concernes = composants.filter(c => !avant || c.changement !== "inchange");
  const patchnotes = concernes.map(c => {
    const n = notes.find(x => x.composant === c.nom && x.version === c.version);
    if (!n) return null;
    const e = excerpt(n.markdown);
    return { composant: c.nom, version: c.version, markdown: e.texte, extrait: e.coupe };
  }).filter(Boolean);

  const nomVersion = (produit + " " + r.version).trim();
  const sujet = oneLine((test ? "[Test] " : "") + L("Mise en production : {0} (release {1})", nomVersion, r.release));
  const titre = test ? L("Message de test") : L("{0} est en production", nomVersion);
  const intro = test
    ? L("Ceci est un message de test envoyé par ShipLog pour {0}. Aucune action n'est requise.", produit)
    : L("La version {0} a été mise en production le {1} (release {2}).", nomVersion, fmtDate(langue, r.date), r.release);
  const libChg = c => c.changement === "nouveau" ? L("nouveau") : c.changement === "modifie" ? L("mis à jour, précédemment {0}", c.versionPrecedente) : "";

  // --- texte brut ---
  const t = [titre, "", intro, "", avant ? L("Composants (* = changé depuis la précédente mise en production) :") : L("Composants :")];
  for (const c of composants) t.push((c.changement !== "inchange" ? "  * " : "    ") + c.nom + " " + c.version + (libChg(c) ? " (" + libChg(c) + ")" : ""));
  for (const c of retires) t.push("  - " + c.nom + " " + L("retiré (précédemment {0})", c.versionPrecedente));
  for (const p of patchnotes) {
    t.push("", "----- " + L("Notes de version : {0} {1}", p.composant, p.version) + " -----", "", p.markdown.trim());
    if (p.extrait) t.push("", L("(extrait : notes complètes en ligne)"));
  }
  if (publicUrl) t.push("", L("Releases en ligne : {0}", publicUrl));
  t.push("", "--", L("Message automatique, merci de ne pas y répondre."));
  const texte = t.join("\n");

  // --- HTML (styles en ligne, mise en page simple compatible avec les clients de messagerie) ---
  const col = /^#[0-9a-fA-F]{6}$/.test(couleur) ? couleur : "#2563eb";
  const rows = composants.map(c => {
    const chg = c.changement !== "inchange";
    return `<tr${chg ? ' style="background:#e6fff8"' : ""}><td style="padding:6px 10px;border-bottom:1px solid #e3e3e3">${escHtml(c.nom)}</td>`
      + `<td style="padding:6px 10px;border-bottom:1px solid #e3e3e3;font-family:Consolas,Menlo,monospace">${chg ? "<strong>" + escHtml(c.version) + "</strong>" : escHtml(c.version)}</td>`
      + `<td style="padding:6px 10px;border-bottom:1px solid #e3e3e3;color:#555">${escHtml(libChg(c))}</td></tr>`;
  }).concat(retires.map(c => `<tr><td style="padding:6px 10px;border-bottom:1px solid #e3e3e3;text-decoration:line-through;color:#777">${escHtml(c.nom)}</td><td style="padding:6px 10px;border-bottom:1px solid #e3e3e3;color:#777;font-family:Consolas,Menlo,monospace">${escHtml(c.versionPrecedente)}</td><td style="padding:6px 10px;border-bottom:1px solid #e3e3e3;color:#555">${escHtml(L("retiré"))}</td></tr>`)).join("");
  const pnHtml = patchnotes.map(p => `<h2 style="font-size:18px;margin:28px 0 8px">${escHtml(L("Notes de version : {0} {1}", p.composant, p.version))}</h2>`
    + `<div style="border-left:4px solid ${col};padding:2px 0 2px 14px">${md(p.markdown)}</div>`
    + (p.extrait ? `<p style="color:#555;font-size:13px">${escHtml(L("Extrait : notes complètes en ligne."))}</p>` : "")).join("");
  const html = `<!DOCTYPE html><html lang="${langue}"><head><meta charset="utf-8"><title>${escHtml(sujet)}</title></head>`
    + `<body style="margin:0;padding:0;background:#f3f5f8;font-family:Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#2b2b2b">`
    + `<div style="max-width:680px;margin:0 auto;padding:24px 16px">`
    + `<div style="background:${col};color:#ffffff;border-radius:12px 12px 0 0;padding:20px 24px"><div style="font-size:13px;opacity:.9">${escHtml(produit)}</div><h1 style="margin:6px 0 0;font-size:24px">${escHtml(titre)}</h1></div>`
    + `<div style="background:#ffffff;border-radius:0 0 12px 12px;padding:20px 24px;line-height:1.55">`
    + `<p>${escHtml(intro)}</p>`
    + `<table role="presentation" style="border-collapse:collapse;width:100%;font-size:14px;margin:12px 0"><thead><tr style="text-align:left;color:#555"><th style="padding:6px 10px;border-bottom:2px solid #e3e3e3">${escHtml(L("Composant"))}</th><th style="padding:6px 10px;border-bottom:2px solid #e3e3e3">${escHtml(L("Version"))}</th><th style="padding:6px 10px;border-bottom:2px solid #e3e3e3">${avant ? escHtml(L("Changement")) : ""}</th></tr></thead><tbody>${rows}</tbody></table>`
    + (avant ? `<p style="font-size:13px;color:#555">${escHtml(L("Les lignes surlignées ont changé depuis la précédente mise en production."))}</p>` : "")
    + pnHtml
    + (publicUrl ? `<p style="margin-top:24px"><a href="${escHtml(publicUrl)}" style="color:${col}">${escHtml(L("Voir les releases en ligne"))}</a></p>` : "")
    + `</div><p style="font-size:12px;color:#777;text-align:center;margin-top:16px">${escHtml(L("Message automatique, merci de ne pas y répondre."))}</p></div></body></html>`;

  return {
    sujet, texte, html, titre, intro, langue,
    data: {
      evenement: test ? "test" : "mise_en_production",
      produit, version: r.version, release: r.release, date: r.date,
      releasePrecedente: precedente ? precedente.release : null,
      composants, composantsRetires: retires, patchnotes,
      url: publicUrl || null,
    },
  };
}

// ---------- charges utiles par canal ----------
// Webhook générique : données structurées + sujet et texte prêts à afficher.
const genericPayload = c => ({ ...c.data, sujet: c.sujet, texte: c.texte });

// Teams (Workflows « When a Teams webhook request is received », ou ancien connecteur) : carte adaptative.
function teamsPayload(c) {
  const d = c.data, L = (key, ...args) => trIn(c.langue, key, ...args);
  const facts = d.composants.map(x => ({ title: x.nom, value: x.version + (x.changement === "modifie" ? " (" + L("précédemment {0}", x.versionPrecedente) + ")" : x.changement === "nouveau" ? " (" + L("nouveau") + ")" : "") }))
    .concat(d.composantsRetires.map(x => ({ title: x.nom, value: L("retiré (précédemment {0})", x.versionPrecedente) })));
  const body = [
    { type: "TextBlock", text: c.titre, weight: "Bolder", size: "Large", wrap: true },
    { type: "TextBlock", text: c.intro, wrap: true },
    { type: "FactSet", facts },
  ];
  for (const p of d.patchnotes) {
    body.push({ type: "TextBlock", text: L("Notes de version : {0} {1}", p.composant, p.version), weight: "Bolder", wrap: true, spacing: "Medium" });
    body.push({ type: "TextBlock", text: excerpt(p.markdown, 1500).texte + (p.markdown.length > 1500 || p.extrait ? "\n\n" + L("(extrait)") : ""), wrap: true, isSubtle: true });
  }
  const card = { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body, msteams: { width: "Full" } };
  if (d.url) card.actions = [{ type: "Action.OpenUrl", title: L("Voir les releases en ligne"), url: d.url }];
  return { type: "message", attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content: card }] };
}

// Slack (Incoming Webhook) : blocs mrkdwn ; « & < > » échappés comme l'exige Slack.
const slackEsc = s => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const cut = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;
function slackPayload(c) {
  const d = c.data, L = (key, ...args) => trIn(c.langue, key, ...args);
  const lignes = d.composants.map(x => "• " + (x.changement !== "inchange" ? "*" + slackEsc(x.nom) + "* `" + slackEsc(x.version) + "`" : slackEsc(x.nom) + " `" + slackEsc(x.version) + "`")
    + (x.changement === "modifie" ? " (" + L("précédemment {0}", "`" + slackEsc(x.versionPrecedente) + "`") + ")" : x.changement === "nouveau" ? " (" + L("nouveau") + ")" : ""))
    .concat(d.composantsRetires.map(x => "• ~" + slackEsc(x.nom) + "~ " + L("retiré (précédemment {0})", "`" + slackEsc(x.versionPrecedente) + "`")));
  const blocks = [
    { type: "header", text: { type: "plain_text", text: cut(c.titre, 150) } },
    { type: "section", text: { type: "mrkdwn", text: cut(slackEsc(c.intro), 3000) } },
    { type: "section", text: { type: "mrkdwn", text: cut("*" + L("Composants") + "*\n" + lignes.join("\n"), 3000) } },
  ];
  for (const p of d.patchnotes.slice(0, 20)) {
    blocks.push({ type: "section", text: { type: "mrkdwn", text: cut("*" + L("Notes de version : {0} {1}", slackEsc(p.composant), slackEsc(p.version)) + "*\n" + slackEsc(p.markdown), 3000) } });
  }
  if (d.url) blocks.push({ type: "context", elements: [{ type: "mrkdwn", text: "<" + d.url.replace(/[<>|]/g, encodeURIComponent) + "|" + L("Voir les releases en ligne") + ">" }] });
  return { text: c.sujet, blocks };
}
const PAYLOAD = { webhook: genericPayload, teams: teamsPayload, slack: slackPayload };

// ---------- envoi HTTP (webhooks) ----------
// Résolution DNS contrôlée : l'adresse réellement contactée est vérifiée (pas de contournement par
// un nom qui pointe vers une adresse privée, ni par un changement de réponse DNS entre contrôle et connexion).
function safeLookup(allowInsecure) {
  return (hostname, opts, cb) => {
    dns.lookup(hostname, { ...opts, all: true }, (err, addrs) => {
      if (err) return cb(err);
      if (!allowInsecure) {
        const bad = addrs.find(a => blockedIp(a.address));
        if (bad) return cb(new Error(tr("adresse privée ou locale refusée ({0})", bad.address)));
      }
      if (opts && opts.all) return cb(null, addrs);
      cb(null, addrs[0].address, addrs[0].family);
    });
  };
}

// POST JSON borné : délai global, réponse lue sur MAX_REPONSE octets au plus, aucune redirection suivie.
function postJson(url, payload, { allowInsecure = false, timeout = WEBHOOK_TIMEOUT } = {}) {
  return new Promise(resolve => {
    const problem = urlProblem(url, allowInsecure);
    if (problem) return resolve({ ok: false, message: problem });
    const u = new URL(url);
    const body = Buffer.from(JSON.stringify(payload));
    const mod = u.protocol === "https:" ? https : http;
    let done = false;
    const finish = r => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const req = mod.request(u, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8", "Content-Length": body.length, "User-Agent": "shiplog-notifications" },
      lookup: safeLookup(allowInsecure),
    }, res => {
      let size = 0; const chunks = [];
      res.on("data", ch => {
        size += ch.length;
        if (size <= MAX_REPONSE) chunks.push(ch);
        else res.destroy();
      });
      const end = () => {
        const txt = Buffer.concat(chunks).toString("utf8").replace(/\s+/g, " ").trim().slice(0, 200);
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        const code = res.statusCode, redir = code >= 300 && code < 400;
        const message = txt ? (redir ? tr("HTTP {0} : {1} (redirection non suivie)", code, txt) : tr("HTTP {0} : {1}", code, txt)) : redir ? tr("HTTP {0} (redirection non suivie)", code) : "HTTP " + code;
        finish({ ok, status: code, message });
      };
      res.on("end", end);
      res.on("close", end);
    });
    const timer = setTimeout(() => { req.destroy(); finish({ ok: false, message: tr("Délai dépassé ({0} s).", timeout / 1000) }); }, timeout);
    req.on("error", e => finish({ ok: false, message: tr("Échec de la requête : {0}", e.message) }));
    req.end(body);
  });
}

// ---------- envoi ----------
// destinataires : [{ type, valeur, libelle, listes: [noms] }] (déjà dédoublonnés).
// Renvoie [{ listes, type, destinataire (masqué), libelle, ok, message }] dans le même ordre.
async function deliver(destinataires, content, { smtp = null, allowInsecure = false } = {}) {
  const out = destinataires.map(d => ({ listes: d.listes || [], type: d.type, destinataire: mask(d), libelle: d.libelle || "", ok: false, message: "" }));
  const mails = [], hooks = [];
  destinataires.forEach((d, i) => (d.type === "email" ? mails : hooks).push(i));

  const jobs = [];
  if (mails.length) {
    jobs.push((async () => {
      if (!smtp) { for (const i of mails) out[i].message = tr("E-mail non configuré sur le serveur (variables SMTP_*)."); return; }
      // Un e-mail par destinataire : aucun client ne voit l'adresse des autres.
      const res = await sendMails(smtp, mails.map(i => ({ to: destinataires[i].valeur, toName: destinataires[i].libelle, subject: content.sujet, text: content.texte, html: content.html })));
      res.forEach((r, k) => Object.assign(out[mails[k]], { ok: r.ok, message: r.message }));
    })());
  }
  // Webhooks : 4 requêtes en parallèle au plus.
  let next = 0;
  const worker = async () => {
    while (next < hooks.length) {
      const i = hooks[next++], d = destinataires[i];
      const r = await postJson(d.valeur, PAYLOAD[d.type](content), { allowInsecure });
      Object.assign(out[i], { ok: r.ok, message: r.message });
    }
  };
  for (let k = 0; k < Math.min(4, hooks.length); k++) jobs.push(worker());
  await Promise.all(jobs);
  return out;
}

module.exports = {
  safeLookup,
  TYPES, TYPE_LABEL, MAX_LISTES, MAX_DEST, MAX_ENVOI,
  validRecipient, validList, urlProblem, blockedIp, maskUrl, mask,
  previousProd, buildContent, genericPayload, teamsPayload, slackPayload, postJson, deliver,
};
