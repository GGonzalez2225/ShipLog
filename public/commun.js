"use strict";
// Constantes et fonctions identiques côté navigateur (window.COMMUN) et côté serveur (Node), sans dépendance.
(function (root) {
  // Statut spécial : ancienne prod, hors liste des environnements configurés.
  const RETIREE = "retirée";
  // Caractères de contrôle, refusés dans toute valeur saisie sur une ligne.
  const CTRL = /[\u0000-\u001f\u007f]/;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const escRegExp = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  // Ordre de l'historique : date décroissante, puis numéro de release décroissant.
  const byRecent = (a, b) => String(b.date || "").localeCompare(String(a.date || "")) || String(b.release).localeCompare(String(a.release), "fr", { numeric: true });

  // Couleur du texte posé sur la couleur principale : blanc ou ardoise, selon le meilleur contraste (WCAG).
  function onColor(hex) {
    const lin = c => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
    const [r, g, b] = [1, 3, 5].map(i => lin(parseInt(hex.slice(i, i + 2), 16)));
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return 1.05 / (L + 0.05) >= (L + 0.05) / 0.0737 ? "#ffffff" : "#1d2b3a";
  }

  // URL de webhook masquée (c'est un secret) : origine, début du chemin et 4 derniers caractères.
  function maskUrl(v) {
    try {
      const u = new URL(v), rest = u.pathname + u.search;
      return u.origin + (rest.length > 14 ? rest.slice(0, 8) + "…" + rest.slice(-4) : "/…");
    } catch { return "…"; }
  }
  // Destinataire affichable : l'adresse e-mail, ou l'URL masquée.
  const maskDest = d => d.type === "email" ? d.valeur : maskUrl(d.valeur);

  const api = { RETIREE, CTRL, esc, escRegExp, byRecent, onColor, maskUrl, maskDest };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.COMMUN = api;
})(typeof window !== "undefined" ? window : globalThis);
