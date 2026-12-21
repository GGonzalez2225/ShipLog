"use strict";
// Langue des erreurs du serveur : celle de la requête en cours (Accept-Language), sans la passer de fonction en fonction.
// Hors requête (démarrage) : français. Les messages envoyés, eux, suivent le réglage « langue » (lib/notify.js).
const { AsyncLocalStorage } = require("node:async_hooks");
const { trIn, trnIn, pickLang } = require("../public/i18n.js");

const store = new AsyncLocalStorage();
const lang = () => store.getStore() || "fr";
const withLang = (req, fn) => store.run(pickLang(req.headers["accept-language"]), fn);
const tr = (key, ...args) => trIn(lang(), key, ...args);
const trn = (n, un, plusieurs, ...args) => trnIn(lang(), n, un, plusieurs, ...args);

module.exports = { withLang, tr, trn };
