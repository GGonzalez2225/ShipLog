"use strict";
// Rendu Markdown minimal pour les patchnotes, sans dépendance.
// Sûr par construction : tout le texte est échappé AVANT la mise en forme, donc aucun HTML saisi
// n'est interprété ; les liens n'acceptent que http(s) et mailto.
// Pris en charge : titres, paragraphes, listes (à puces, numérotées, cases à cocher), citations,
// blocs de code ```, séparateurs, **gras**, *italique*, `code`, [liens](https://…).
// Partagé navigateur (window.md) / Node (tests).
(function (root) {
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function inline(s) {
    let t = esc(s);
    const codes = []; // le code en ligne est mis de côté pour ne pas être mis en forme
    t = t.replace(/`([^`]+)`/g, (_, c) => { codes.push("<code>" + c + "</code>"); return "\u0000" + (codes.length - 1) + "\u0000"; });
    // texte et URL déjà échappés : l'URL ne peut pas sortir de l'attribut
    t = t.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, txt, url) =>
      /^(https?:\/\/|mailto:)/i.test(url) ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${txt}</a>` : m);
    t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    t = t.replace(/\*([^*\s][^*]*?)\*/g, "<em>$1</em>");
    return t.replace(/\u0000(\d+)\u0000/g, (_, n) => codes[n]);
  }

  function md(src) {
    const lines = String(src ?? "").replace(/\u0000/g, "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let para = [], list = null, quote = [];
    const flushPara = () => { if (para.length) out.push("<p>" + inline(para.join(" ")) + "</p>"); para = []; };
    const flushList = () => { if (list) out.push("<" + list.tag + ">" + list.items.map(i => "<li>" + i + "</li>").join("") + "</" + list.tag + ">"); list = null; };
    const flushQuote = () => { if (quote.length) out.push("<blockquote>" + md(quote.join("\n")) + "</blockquote>"); quote = []; };
    const flush = () => { flushPara(); flushList(); flushQuote(); };
    const item = (tag, text) => {
      flushPara(); flushQuote();
      if (list && list.tag !== tag) flushList();
      if (!list) list = { tag, items: [] };
      const box = /^\[([ xX])\]\s+(.*)$/.exec(text);
      list.items.push(box ? (box[1] === " " ? "☐ " : "☑ ") + inline(box[2]) : inline(text));
    };

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      let m;
      if (/^\s*```/.test(l)) {
        flush();
        const code = [];
        while (++i < lines.length && !/^\s*```/.test(lines[i])) code.push(lines[i]);
        out.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
      } else if (!l.trim()) flush();
      else if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) { flush(); const h = Math.min(m[1].length + 2, 6); out.push(`<h${h}>${inline(m[2])}</h${h}>`); }
      else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { flush(); out.push("<hr>"); }
      else if ((m = /^\s*>\s?(.*)$/.exec(l))) { flushPara(); flushList(); quote.push(m[1]); }
      else if ((m = /^\s*[-*+]\s+(.*)$/.exec(l))) item("ul", m[1]);
      else if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) item("ol", m[1]);
      else if (list && /^\s{2,}\S/.test(l)) list.items[list.items.length - 1] += " " + inline(l.trim()); // suite d'un élément
      else { flushList(); flushQuote(); para.push(l.trim()); }
    }
    flush();
    return out.join("");
  }

  if (typeof module === "object" && module.exports) module.exports = { md };
  else root.md = md;
})(this);
