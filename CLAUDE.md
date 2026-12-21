# CLAUDE.md : contexte du projet ShipLog

Ce fichier donne à une session Claude Code le contexte nécessaire pour reprendre le projet. Le lire en entier avant de modifier le code. Toujours répondre en français.

## Le projet

- **ShipLog** (« Know exactly what's running in production ») suit les releases d'un produit composé de plusieurs composants versionnés séparément : pour chaque release, la version du produit, la date, l'environnement et la version de chaque composant. C'est la source de vérité de « ce qui tourne où ».
- **Paramétrable** : nom du produit, composants, environnements, apparence et numérotation sont des réglages (`data/settings.json`, fenêtre Paramètres). Aucun nom de produit en dur dans le code.

- Exemples (doc, tests, seed, démo) : produit fictif **Nimbus** (`nimbus-api`, `nimbus-web`, `nimbus-worker`, `nimbus-mobile`, `postgresql`). Aucune référence à un produit ou une entreprise réels.

## Modèle de versions (décision prise, ne pas changer sans demander)

Deux notions distinctes :

| Notion | Qui la fixe | Quand elle change | Format |
| --- | --- | --- | --- |
| **Version du produit** (« Version Nimbus ») | à la main | quand les apports le justifient (fonctionnel) | libre, suggestion réglable (défaut `1.0.0`) |
| **Release** | une par changement | à chaque changement d'au moins un composant | libre, suggestion par gabarit réglable (défaut `{AAAA}.{MM}.{N}{ENV}` : `AAAA.MM.N` en prod, `AAAA.MM.N-dev`, `AAAA.MM.N-staging`) |

- On peut changer un composant (nouvelle release) **sans** changer la version du produit.
- Une release est un **manifeste figé** : liste des composants et de leur version.
- **Une seule release au statut `prod`** : en passer une en prod fait passer l'ancienne en `retirée` (fait côté serveur).
- Statuts : les **environnements configurés** (identifiants ; `dev` et `prod` obligatoires, défaut `dev`, `staging`, `prod`) plus le statut spécial `retirée` (ancienne prod, non configurable). Le serveur refuse tout autre statut.
- **Environnement** d'une release = son statut, `retirée` comptant comme `prod` (ancienne prod). Tout est calculé **par environnement** : compteur N de la suggestion de numéro (séparé grâce au suffixe `{ENV}` de chaque environnement ; la prod n'a pas de suffixe par défaut), et surlignage « changé » / badge « nouvelle version » (comparaison avec la release précédente du même environnement). Code : `envOf`, `prevSameEnv`, `nextNum(statut)` / `suggest(gabarit, suffixe)` dans `public/app.js`.
- **Mettre en prod** (bouton sur toute release dont le statut n'est ni `prod` ni `retirée`, environnements personnalisés compris ; confirmation en deux clics) : crée immédiatement une release prod avec la même version du produit et les mêmes composants, date du jour, numéro `nextNum("prod")`, via le PUT normal (le serveur retire l'ancienne prod). Le libellé du bouton reprend celui de l'environnement prod.
- **Patchnotes** : une par **composant et version** (pas par release), en Markdown, dans `data/patchnotes.json` (tableau plat `[{ composant, version, markdown, maj }]`, 200 Ko max). Elle s'affiche donc dans toutes les releases contenant cette version. Cliquer sur une étiquette de composant (historique ou bandeau prod) ouvre la fenêtre ; connecté, on y importe/remplace/supprime un `.md`. Rendu par `public/markdown.js` (maison, sans dépendance, échappe tout avant de mettre en forme ; testé dans `test/markdown.test.js`).
- **Aucun contrôle de format** sur les numéros (demande explicite) : certains composants n'ont pas de correctif (`1.2`), d'autres ont un format d'éditeur (`4.3.1.9PE-2`). Seuls le non-vide et les doublons sont contrôlés.

### Composants par défaut

Réglage `composants` de `settings.json` (pas de constante dans le code). Seed (`seed/settings.json`) : `nimbus-api`, `nimbus-web`, `nimbus-worker`, `nimbus-mobile`, `postgresql`. On peut ajouter un composant librement dans le formulaire.

## Paramétrage du produit

Doc complète : `docs/configuration.md` (`docs/fr/configuration.md`). Résumé :

- `data/settings.json`, écrit de façon atomique et sérialisée comme les autres fichiers. Au démarrage, s'il manque, copié depuis `SEED_DIR/settings.json` (`seed/` par défaut, configuration d'exemple Nimbus) ; sans seed, `DEFAULT_SETTINGS` de `server.js` (génériques : « Mon produit », `api`/`web`/`base-de-donnees`, dev/staging/prod). Fichier invalide au démarrage : le serveur refuse de démarrer (pas d'écrasement).
- API : `GET /api/settings` libre ; `PUT /api/settings` protégé (session + JSON, 20 Ko max) ; `GET/PUT/DELETE /api/logo` (image importée).
- Fenêtre **Paramètres** (`<dialog id="set">`), visible une fois connecté (bouton dans le formulaire de saisie).

Format :

```json
{
  "produit": "Nimbus",
  "composants": ["nimbus-api", "postgresql"],
  "couleur": "#006fe0",
  "logo": "",
  "langue": "fr",
  "numerotation": { "release": "{AAAA}.{MM}.{N}{ENV}", "version": "1.0.0" },
  "environnements": [
    { "id": "dev", "libelle": "dev", "suffixe": "-dev" },
    { "id": "staging", "libelle": "staging", "suffixe": "-staging" },
    { "id": "prod", "libelle": "prod", "suffixe": "" }
  ],
  "maj": "2026-12-14T10:00:00.000Z"
}
```

Décisions prises (ne pas changer sans demander) :

- Validation stricte côté serveur (`validSettings`) : produit 1-60 car. ; composants ≤ 50, 1-80 car., sans doublon ; couleur `#rrggbb` uniquement (pas d'injection CSS) ; logo vide, `https://…` sans identifiants, ou chemin `/…` (pas `//`), sans espaces ni guillemets ; gabarit avec `{N}` exactement une fois, `{ENV}` au plus une fois, jetons `{AAAA}` `{MM}` `{N}` `{ENV}` et littéraux `[A-Za-z0-9._+-]` ; 2 à 10 environnements, `dev` et `prod` obligatoires, identifiant `^[a-z][a-z0-9-]{0,29}$` (sert aussi de classe CSS), libellé 1-40 unique sans casse, suffixe `[A-Za-z0-9._+-]{0,20}` unique (sinon les compteurs se confondent). Champs inconnus ignorés.
- Identifiant d'environnement **stable** (lecture seule dans l'UI une fois créé) ; seul le libellé se renomme. Suppression d'un environnement encore utilisé par une release : `409` côté serveur (et contrôle anticipé dans l'UI).
- Aucun contrôle de format sur les numéros saisis : le gabarit ne sert qu'à la suggestion.
- Logo importé : PNG/JPEG/WebP détectés par signature (octets), 200 Ko, stocké dans `data/logo`, servi avec son type, `nosniff` et CSP `default-src 'none'; sandbox`. **SVG refusé**. Pour un logo https, la CSP `img-src` n'ajoute que **son origine** (`securityHeaders()`).
- Le serveur injecte le nom du produit dans `<title>` et la couleur dans `<style id="theme">` (`renderIndex`) : le titre de `public/index.html` doit rester exactement `<title>Releases</title>`. Le texte sur la couleur principale (`--on`) est blanc ou ardoise selon le contraste (`onColor`).
- Clé YAML de la version : `version_<produit en minuscules sans accents>` (Nimbus → `version_nimbus`).
- Réutiliser côté serveur : variable `settings`, `envIds()`, `settings.produit`, constante `RETIREE`. Côté client : `S`, `envLabel`, `applySettings`. Des deux côtés : `public/commun.js`.

## Notifications de mise en prod

Doc complète : `docs/notifications.md` (`docs/fr/notifications.md`). Résumé :

- Listes nommées de destinataires (`email`, `webhook`, `teams`, `slack`), gérées dans la fenêtre **Notifications** (connecté). Stockage `data/notifications.json` : `{ listes: [{ id, nom, destinataires: [{ type, valeur, libelle }], maj }], historique: [{ date, release, version, listes, succes, echecs, auteur }] }` (200 derniers envois).
- Envoi **toujours confirmé** : fenêtre **Notifier** (`<dialog id="snd">`) avec cases à cocher, aperçu (texte, ou HTML dans une `iframe sandbox`), confirmation en deux clics, résultat par destinataire. Ouverte après `promote()` et après `save()` d'une release passée en prod (fonction `offerNotify`, seulement s'il existe une liste), et par le bouton **Notifier…** de la release en prod. Seule la release au statut `prod` peut être notifiée.
- Tout `/api/notifications/*` exige une session (même la lecture : adresses de clients et URL de webhook secrètes) ; POST/PUT exigent du JSON. Un seul envoi à la fois (409), 500 destinataires distincts max, 200 par liste, 50 listes.
- Code : `lib/smtp.js` (client SMTP natif : STARTTLS/TLS, AUTH PLAIN/LOGIN, MIME UTF-8 quoted-printable, RFC 2047, dot-stuffing), `lib/notify.js` (validation, contenu, charges utiles Teams/Slack/générique, `postJson`, `deliver`), `lib/notifications-api.js` (routes, stockage). `server.js` ne fait que brancher (`notifications.handle` avant les patchnotes).
- Configuration SMTP et `PUBLIC_URL` : **variables d'environnement uniquement**, jamais dans `data/` ni renvoyées par l'API (`email: true/false` seulement).

Décisions prises (ne pas changer sans demander) :

- **Un e-mail par destinataire** (pas de Bcc) sur une seule connexion SMTP : aucun client ne voit les autres adresses, résultat connu par adresse.
- Message sans information interne (pas les `notes` de la release, pas les autres environnements) : il peut partir chez des clients. Changements calculés par rapport à la prod précédente (`previousProd` : dernière `prod`/`retirée` avant la release). Patchnotes des composants nouveaux ou modifiés, rendues en HTML par `public/markdown.js` (importé côté serveur).
- Webhooks : `https://` obligatoire, adresses locales/privées refusées (dans l'URL et après résolution DNS, `safeLookup`), 10 s, réponse lue sur 64 Ko, pas de redirection. URL masquées dans l'UI et les résultats ; non modifiables une fois enregistrées (retirer puis rajouter).
- E-mails en minuscules, ASCII uniquement, CR/LF refusés partout (pas d'injection d'en-tête).
- `NOTIFY_ALLOW_INSECURE_LOCAL=true` : **réservée aux tests** (webhooks http et locaux). Jamais en production, absente de `docker-compose.yml`.

## Journal et conflits d'édition

- **Journal** : `data/journal.jsonl`, ajouts seuls, une entrée par ligne `{ date, auteur: { identifiant, nom }, action, release, avant, apres[, cause] }`. Actions : `creation`, `modification`, `retrait` (ancienne prod remplacée, `cause` = release qui la remplace), `suppression`. Pas d'auteur dans les entrées antérieures aux comptes. 
- **Autres objets** (patchnotes, réglages, listes, comptes) : `{ date, auteur, action, objet, id, nom, maj, avant, apres }`, `objet` = `patchnote`, `reglages`, `liste` ou `compte`. Résumés seulement : jamais d'adresse, d'URL, de mot de passe ni de texte de patchnote. Réglages : les champs changés.
- `GET /api/journal[?release=…][?objet=…]` : **session exigée**, entrées `compte` réservées aux administrateurs (le journal garde le contenu supprimé ou corrigé), 200 dernières entrées. Aucune route d'écriture.
- Écriture : `journal.add()` dans la requête, `journal.flush()` dans la file d'écriture, **avant** `releases.json` (`persist`). `writeJson` fait de même pour les autres fichiers. Si l'ajout échoue, les données ne sont pas écrites.
- Au démarrage, `journal.load()` recrée le fichier : après un `docker cp`, il appartient à root et l'ajout serait refusé.
- **Conflits** (releases, patchnotes, réglages, logo, listes, comptes) : `base` = `maj` de la version vue par la personne, obligatoire pour modifier (`PUT`, dans le corps) ou supprimer (`DELETE ?base=`). Différente de la version actuelle : `409` avec `{ conflit: true, actuelle }`, et le nom de la personne dans le message (`journal.lastAuthor`). Le retrait d'une ancienne prod change son `maj`, pour qu'un formulaire resté ouvert ne la remette pas en prod.
- Interface : la saisie est gardée, les différences sont affichées, un second clic sur Enregistrer remplace la version actuelle (`conflictText`, `editBase` dans `public/app.js`).
- Contrôler `conflict` après la lecture du corps, puis modifier sans `await` entre les deux.
- Code : `lib/journal.js`, `conflict` / `replyConflict` / `who` dans `server.js`. Tests : `test/journal.test.js`, `test/comptes.test.js`. Dans les tests, `withBase` ajoute la `base` aux réglages.

## Langues (français, anglais)

- `public/i18n.js` : dictionnaire unique partagé navigateur / serveur. **La clé est le texte français**, `{0}`, `{1}` sont les arguments. `tr("…")` traduit, `trn(n, "singulier", "pluriel")` gère les pluriels. Une clé est toujours une chaîne littérale, sinon le test ne la voit pas.
- Tout nouveau texte visible (page, `app.js`, erreur du serveur, message envoyé) a son entrée anglaise : `test/i18n.test.js` échoue s'il en manque une ou si une entrée ne sert plus.
- **Interface** : choix mémorisé dans le navigateur (`shiplog_lang`), sinon langue du navigateur (ni français ni anglais : anglais). Les textes fixes de `index.html` restent en français et sont traduits par `setLang`.
- **Erreurs de l'API** : `Accept-Language` de la requête, via `lib/lang.js` (`AsyncLocalStorage`). En-tête absent : français.
- **Messages envoyés et note de « Mettre en prod »** : réglage `langue` (`fr` par défaut), jamais la langue de la personne connectée, car ils partent chez des clients ou sont partagés.
- **Jamais traduits** : clés JSON, statut `retirée` (affiché « retired »), YAML copié, jetons `{AAAA}`, journaux du serveur (en français).

## Architecture

- `server.js` : serveur HTTP Node.js **sans aucune dépendance npm** (choix volontaire : pas de `node_modules`, pas de lockfile, surface d'attaque minimale). Sert l'API et les fichiers statiques.
- `public/index.html` + `public/app.js` : interface en HTML/CSS/JS natif, sans framework ni build. Le JS est dans un fichier séparé pour permettre une CSP stricte (`script-src 'self'`).
- `public/commun.js` : constantes et fonctions identiques dans le navigateur (`window.COMMUN`) et côté serveur (`RETIREE`, `esc`, `byRecent`, `onColor`, `maskUrl`…). Ne pas les recopier ailleurs.
- Côté serveur, lire un corps JSON avec `readJson` : elle répond elle-même `415` ou `400` et renvoie alors `null`.
- Stockage : un fichier `releases.json` (tableau d'objets), écrit de façon atomique (fichier `.tmp` puis `rename`) et sérialisée (file de promesses). Suffisant pour quelques centaines de releases et une petite équipe.
- `seed/` : données initiales copiées au premier démarrage si le fichier manque dans `DATA_DIR` : `settings.json` (exemple Nimbus) et `releases.json` (vide). Le dossier se change avec `SEED_DIR`.
- `lib/` : comptes, notifications et journal (voir plus haut). Copié dans l'image Docker (`Dockerfile`).
- Documentation bilingue : `README.md` (anglais) et `README.fr.md` (français) ; `docs/` en anglais et `docs/fr/` en français, mêmes noms de fichiers (`configuration.md`, `prod-api.md`, `notifications.md`), lien de bascule de langue en tête de chaque page. Captures dans `docs/images/`. Les hints de l'interface pointent vers la doc de la langue affichée.
- Images du README : `docs/images/promo-en.png` et `promo-fr.png` (logo, nom, tagline et capture de la démo), générées depuis `docs/images/promo-src/promo.html` (commande en tête du fichier). Les régénérer quand l'interface change visiblement, après avoir refait `docs/images/interface-en.png` et `interface-fr.png` avec la démo dans chaque langue. Favicon et icônes : `public/favicon.ico`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` (pictogramme seul, sans le nom).
- `scripts/demo.js` (`npm run demo`, `--lang en` pour des données en anglais) : génère des données fictives (produit fictif **Nimbus**, environnement personnalisé `recette`) dans `demo-data/` (ignoré par Git et Docker) et lance l'app sur le port 3001, comptes `admin` et `alice` (éditeur), mot de passe `demo`. Refuse d'écrire dans le dossier des vraies données. Contient aussi deux listes de notification fictives (adresses `example.com`). Mettre à jour ces données quand le format d'une release, d'une patchnote, des réglages ou des notifications change.
- `test/api.test.js` : tests d'API avec `node:test` (lance le serveur sur un port aléatoire et un dossier temporaire) ; `test/settings.test.js` : réglages (amorçage, migration, validations, environnements, logo, CSP) ; `test/prod-api.test.js` : API publique de la prod (réponse, CORS, OPTIONS, ETag/304) ; `test/markdown.test.js` : rendu Markdown ; `test/smtp.test.js` : client SMTP contre un faux serveur (`test/helpers/fake-smtp.js`, certificat autosigné de test dans `test/fixtures/`) ; `test/notify.test.js` : validation, contenu, charges utiles webhook/Teams/Slack contre un faux serveur HTTP ; `test/notifications.test.js` : API de bout en bout ; `test/comptes.test.js` : comptes, rôles, sessions, auteur. Un nouveau fichier de test s'ajoute à la main au script `test` de `package.json`. Lancer `npm test` après toute modification.

### API publique de la prod

Doc complète : `docs/prod-api.md` (`docs/fr/prod-api.md`). Décisions prises (ne pas changer sans demander) :

- `GET /api/prod` : `{ produit, prod }`, `prod` = `{ release, version, date, notes, maj, composants, liste }` ou **`null` avec un `200`** s'il n'y a pas de prod (état normal, plus simple pour les dashboards qu'un 404). `liste` = `[{ composant, version, patchnote }]`, ordonnée selon `settings.composants` puis l'ordre du manifeste ; `patchnote` = chemin relatif `/api/patchnotes/…` ou `null` (pas de contenu, pas d'URL absolue : `Host` non fiable).
- **API publique = `GET /api/health` et `GET /api/prod`, rien d'autre** (décision du 2026-12-15 : la route par composant a été supprimée). Les autres routes `/api/` servent l'interface et ne sont pas documentées comme API. Ne pas ajouter de route publique sans demander.
- Lecture publique, lecture seule (`405` sinon). **CORS `Access-Control-Allow-Origin: *` uniquement sur `/api/prod`**, jamais `Allow-Credentials`, jamais sur login, écritures, réglages ou autres lectures. Préflight `OPTIONS` → `204`.
- Cache : `Cache-Control: no-cache` + `ETag` (SHA-256 du corps), `304` sur `If-None-Match`. Pas de `Last-Modified` (le corps dépend aussi des réglages et des patchnotes).
- Code : section « API publique de la prod » de `server.js` (`handleProd`, `currentProd`, `prodBody`, `sendCached`, `CORS`). Ajouter des champs est sans risque ; en retirer ou renommer casse les dashboards consommateurs.
- Interface : lien « API JSON de la prod » et bouton « Copier l'URL » (`#apiCopy`) sous les composants du bandeau prod.

### Format d'une release

```json
{
  "release": "2026.12.2",
  "version": "1.4.0",
  "date": "2026-12-08",
  "statut": "prod",
  "composants": { "nimbus-api": "1.3.1", "postgresql": "17.2" },
  "notes": "",
  "maj": "2026-12-08T10:40:15.846Z"
}
```

`release` est l'identifiant unique (utilisé dans l'URL de l'API).

### Authentification

- Lecture libre, écriture réservée aux **comptes** (`lib/comptes.js`, `data/comptes.json`). Deux rôles (décision prise) : `editeur` (releases, patchnotes, journal, envoi des notifications) et `admin` (en plus : réglages, logo, listes de destinataires, test d'envoi, comptes).
- Compte : `{ id, identifiant, nom, role, actif, hash, serie, maj }`. Mot de passe haché avec `scrypt` (paramètres dans l'empreinte), 10 à 200 caractères. Identifiant stable. Un compte se désactive, il ne se supprime pas. Toujours au moins un administrateur actif (`409` sinon).
- `ADMIN_PASSWORD` crée le compte `admin` au premier démarrage (pas de `comptes.json`), puis ne sert plus. Secours, serveur arrêté : `node server.js reset-admin`.
- Session : cookie `shiplog_session` HttpOnly, SameSite=Strict, `payload.signatureHMAC` (clé dérivée de `SESSION_SECRET`), payload `{ id, serie, exp }`, expiration `SESSION_HOURS`. Le compte est relu à chaque requête (`getUser`, `requireUser(req, res, admin)`) : désactivation et rôle ont un effet immédiat. `serie` change avec le mot de passe et à la désactivation : les sessions ouvertes sont coupées. La déconnexion ne révoque pas le jeton côté serveur (choix assumé).
- Les noms et identifiants ne sortent jamais d'une route lisible sans session (`/api/releases`, `/api/prod`…). L'auteur est dans le journal et l'historique des envois, pas dans la release.
- Éditeur : `GET /api/notifications` sans adresse ni libellé, adresses e-mail masquées dans les résultats d'envoi.
- Protection CSRF : SameSite=Strict + Content-Type JSON exigé sur PUT et POST (notifications).
- Anti brute force, en mémoire, sur 15 minutes : 5 échecs par IP et identifiant, 20 par IP. L'essai est compté avant la vérification (`tryPassword`), car `scrypt` est asynchrone. Avec `TRUST_PROXY=true` (un seul reverse proxy de confiance), l'IP retenue est la dernière entrée de `X-Forwarded-For` (`clientIp` dans `server.js`).

## Déploiement Docker

- Service Compose `shiplog`, image `shiplog:1.2.0`, volume `shiplog-data` monté sur `/app/data`. Le volume a un nom fixe (`name: shiplog-data`) : il ne dépend pas du nom du dossier du projet.
- Image publiée : `ghcr.io/ggonzalez2225/shiplog` (`amd64`, `arm64`).
- CI (`.github/workflows/ci.yml`) : tests sur Node 20, 22 et 24, build et démarrage de l'image, sur chaque PR et sur `main`.
- Publier une version (`.github/workflows/release.yml`) : mettre à jour la version dans `package.json`, `docker-compose.yml` et les deux README, merger, puis pousser le tag `vX.Y.Z` depuis `main`. Le workflow refuse un tag différent de `package.json`, publie l'image et crée la release GitHub.
- Actions GitHub épinglées par SHA, version en commentaire.
- Licence MIT (`LICENSE`).
- Fichiers de données : `releases.json`, `patchnotes.json`, `settings.json`, `notifications.json`, `comptes.json`, `journal.jsonl`, `logo`.

## Conventions de travail

- Garder **zéro dépendance** côté serveur sauf besoin réel ; en discuter avant d'en ajouter une.
- Textes de l'interface et messages d'erreur écrits en français dans le code, avec leur traduction anglaise (voir « Langues »).
- Toute valeur affichée dans le HTML passe par `esc()` (données saisies par des humains).
- Workflow Git : GitHub Flow (branche `feature/<ticket>-<sujet>`, PR relue, merge dans `main`).
- Ne jamais commiter `.env` ni `data/`.
- Toute modification de doc se fait **dans les deux langues** (anglais et français), avec les mêmes exemples de code.
- Rédaction de la doc : écrire pour quelqu'un qui découvre le projet. Phrases courtes et directes, sans incises, sans justification en cascade, sans référence à l'historique ni aux issues/PR. Appeler l'application « ShipLog » (jamais « le registre »). Exemples sur le produit fictif Nimbus. Le README reste une porte d'entrée ; les détails vont dans `docs/`.

## Historique

- Prototype d'abord réalisé comme page hébergée dans Claude (artifact), puis transformé en ce projet autonome déployable via Docker Compose (décembre 2026).
- Décembre 2026 : application rendue agnostique du produit (page Paramètres, `settings.json`, environnements configurables).
- Décembre 2026 : API JSON publique de la version en prod (`/api/prod`, CORS ouvert, ETag).
- Décembre 2026 : notifications de mise en prod (e-mail, webhook, Teams, Slack).
- Décembre 2026 : renommage en ShipLog, documentation simplifiée et bilingue (anglais / français).
- Décembre 2026 : journal des modifications et détection des conflits d'édition.
- Décembre 2026 : interface et notifications en français et en anglais.
- Décembre 2026 : comptes nominatifs, rôles éditeur et administrateur, auteur dans le journal.
- Décembre 2026 : conflits d'édition et journal étendus aux patchnotes, réglages, listes et comptes.

## Pistes d'évolution (non faites)

- SSO.
- Jetons d'API pour créer les releases depuis une CI.
- Export/import JSON depuis l'interface, et export du manifeste en fichier YAML.
- Compatibilité entre composants (matrice) et lien vers les tags Git / images Docker de chaque composant.
- Passer à SQLite si le volume ou la concurrence augmente.
- Notifications : nouvelle tentative automatique, signature HMAC des webhooks, envoi asynchrone, allowlist de webhooks internes.
