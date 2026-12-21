"use strict";
// Démarrage fiable du serveur dans les tests.
const net = require("node:net");

// Port libre attribué par le système (écoute sur le port 0), au lieu d'un port tiré au hasard
// qui peut déjà être pris par un autre programme.
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

// Attend que /api/health réponde. Échoue tout de suite si le process s'arrête,
// et au bout de timeoutMs s'il ne répond toujours pas.
async function waitForServer(base, proc, timeoutMs = 10000) {
  let exitCode = null;
  const onExit = code => { exitCode = code; };
  proc.once("exit", onExit);
  try {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (exitCode !== null) throw new Error(`Le serveur de test s'est arrêté au démarrage (code ${exitCode}) : ${base}`);
      try { if ((await fetch(base + "/api/health")).ok) return; } catch { /* pas encore prêt */ }
      await new Promise(r => setTimeout(r, 100));
    }
    throw new Error(`Le serveur de test n'a pas répondu en ${timeoutMs / 1000} s : ${base}`);
  } finally {
    proc.off("exit", onExit);
  }
}

// Comme l'interface : ajoute la « base » (maj lu juste avant) à une modification des réglages ou du logo.
async function withBase(base, method, url, body) {
  if (!/^\/api\/(settings|logo)$/.test(url) || (method !== "PUT" && method !== "DELETE")) return [url, body];
  const { maj } = await (await fetch(base + "/api/settings")).json();
  if (method === "DELETE") return [url + "?base=" + encodeURIComponent(maj || ""), body];
  return [url, body && typeof body === "object" && !("base" in body) ? { ...body, base: maj } : body];
}

module.exports = { withBase, freePort, waitForServer };
