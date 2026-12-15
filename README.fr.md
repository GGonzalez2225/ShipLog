<p align="center">
  <img src="docs/images/promo-fr.png" alt="ShipLog : sachez exactement ce qui tourne en prod. Capture de l'interface avec la release en prod et l'historique par environnement." width="100%">
</p>

<p align="center"><sub>Données de démo (<code>npm run demo</code>) pour un produit fictif, Nimbus.</sub></p>

# ShipLog

**Sachez exactement ce qui tourne en prod.**

[English](README.md)

ShipLog suit les releases d'un produit composé de plusieurs composants, chacun avec sa propre version. Pour chaque release, il enregistre la version du produit, la date, l'environnement et la version exacte de chaque composant. La consultation est libre ; la saisie demande un mot de passe.

Tout est paramétrable : nom du produit, composants, environnements, couleur, logo et numérotation des releases.

## Fonctionnalités

- **Bandeau prod** : les composants en production, toujours en haut.
- **Historique** par environnement, avec les composants modifiés surlignés.
- **Mise en prod** en deux clics. L'ancienne release en prod est retirée automatiquement.
- **Patchnotes** en Markdown, par composant et par version.
- **Numéro de release suggéré** d'après un gabarit réglable (`2026.12.2`, `2026.12.3-dev`). Aucun format n'est imposé.
- **API JSON publique** de la release en prod, pour les dashboards (Grafana, ThingsBoard…).
- **Notifications** à la mise en prod : e-mail, webhook, Teams, Slack. Toujours confirmées avant l'envoi.
- **Zéro dépendance npm**, CSP stricte, sessions signées, protection contre le brute force.

## Notions clés

| Notion | Sens | Exemple |
| --- | --- | --- |
| Version du produit | Version fonctionnelle, fixée à la main | `2.2.0` |
| Release | Liste figée des composants et de leurs versions. On en crée une à chaque changement de composant. | `2026.12.1`, `2026.12.4-dev` |
| Statut | Un environnement configuré (`dev`, `staging`, `prod` par défaut) ou `retirée` (ancienne prod) | une seule release en `prod` à la fois |
| Patchnote | Notes Markdown d'un composant dans une version | `nimbus-api` `2.1.1` |

Un composant peut changer (nouvelle release) sans que la version du produit change.

## Démarrage rapide

### Docker Compose

```bash
cp .env.example .env        # renseigner ADMIN_PASSWORD et SESSION_SECRET
docker compose up -d --build
```

Ouvrir http://localhost:8080. Le port se change avec `HOST_PORT` dans `.env`.

Générer un `SESSION_SECRET` :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Sans Docker

Node.js 20 ou plus. Rien à installer.

```bash
ADMIN_PASSWORD=mon-mot-de-passe node server.js                # Linux / macOS
$env:ADMIN_PASSWORD="mon-mot-de-passe"; node server.js        # PowerShell
```

L'application écoute sur http://localhost:3000.

### Démo

```bash
npm run demo
```

Lance ShipLog sur http://localhost:3001 avec des données fictives (produit Nimbus, environnement personnalisé `recette`, releases, patchnotes, listes de notification). Mot de passe : `demo`. Les données sont régénérées à chaque lancement dans `demo-data/`. Les vraies données (`data/`) ne sont jamais touchées.

Options : `node scripts/demo.js --no-start` (génère seulement), `--out <dossier>`, `--port <port>`. La variable `DEMO_PASSWORD` change le mot de passe.

## Configuration

### Variables d'environnement

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Mot de passe de saisie. Vide : lecture seule. | obligatoire avec Compose |
| `SESSION_SECRET` | Clé de signature des sessions | aléatoire à chaque démarrage |
| `SESSION_HOURS` | Durée d'une session, en heures | `12` |
| `COOKIE_SECURE` | `true` si le site est servi en HTTPS | `false` |
| `TRUST_PROXY` | `true` derrière un seul reverse proxy de confiance (voir [Sécurité](#sécurité)) | `false` |
| `HOST_PORT` | Port sur l'hôte (Compose) | `8080` |
| `DATA_DIR` | Dossier des données | `/app/data` dans l'image |
| `SEED_DIR` | Dossier des données initiales, copiées au premier démarrage | `seed/` |
| `PUBLIC_URL` | Adresse publique de l'application, pour les liens des notifications | vide |
| `SMTP_*` | E-mail des notifications. `SMTP_HOST` vide : e-mail désactivé. | vide |

Détails SMTP : [docs/fr/notifications.md](docs/fr/notifications.md#e-mail-smtp).

### Paramètres du produit

Une fois connecté, cliquer sur **Paramètres** dans le formulaire de saisie. On y règle :

- le nom du produit et les composants par défaut ;
- la couleur principale et le logo ;
- le gabarit du numéro de release et la première version du produit ;
- les environnements (`dev` et `prod` sont obligatoires).

Détails : [docs/fr/configuration.md](docs/fr/configuration.md).

Le dossier `seed/` contient les réglages initiaux (l'exemple Nimbus) et une liste de releases vide, copiés au premier démarrage. Remplacez-les par les vôtres avant le premier démarrage, indiquez un autre dossier avec `SEED_DIR`, ou modifiez tout ensuite dans **Paramètres**.

## Notifications

Quand une release passe en prod, ShipLog propose de prévenir des listes de destinataires.

1. Se connecter, puis cliquer **Notifications** pour créer des listes (par exemple « Équipe interne », « Clients »).
2. Ajouter des destinataires : adresse e-mail, URL de webhook, URL Teams ou URL Slack. **Tester** envoie un message de test.
3. Mettre une release en prod. Une fenêtre s'ouvre : cocher les listes, relire l'aperçu, confirmer. Ou cliquer **Ne notifier personne**.
4. Le résultat s'affiche pour chaque destinataire. Le bouton **Notifier…** de la release en prod permet de renvoyer.

Chaque adresse reçoit son propre e-mail : aucun client ne voit les autres.

Détails, création des webhooks Teams et Slack, formats, dépannage : [docs/fr/notifications.md](docs/fr/notifications.md).

## API de la prod

`GET /api/prod` renvoie la release en prod au format JSON. Elle est publique, en lecture seule, avec CORS ouvert et cache par ETag.

```bash
curl -s http://localhost:8080/api/prod
```

Format, CORS, cache et exemples d'intégration (curl, `fetch`, PowerShell, ThingsBoard, Grafana) : [docs/fr/prod-api.md](docs/fr/prod-api.md).

## Données et sauvegarde

Les données sont des fichiers JSON dans `DATA_DIR`, dans le volume Docker `shiplog-data` :

| Fichier | Contenu |
| --- | --- |
| `releases.json` | Releases |
| `patchnotes.json` | Patchnotes |
| `settings.json` | Paramètres du produit |
| `notifications.json` | Listes de destinataires et historique des envois. Contient des adresses de clients et des URL secrètes : à protéger. |
| `logo` | Logo importé, s'il y en a un |

Les fichiers sont écrits de façon atomique. C'est suffisant pour quelques centaines de releases et une petite équipe.

Sauvegarde :

```bash
docker compose cp shiplog:/app/data/releases.json ./backup-releases.json
docker compose cp shiplog:/app/data/patchnotes.json ./backup-patchnotes.json
docker compose cp shiplog:/app/data/settings.json ./backup-settings.json
docker compose cp shiplog:/app/data/notifications.json ./backup-notifications.json
```

Restauration : recopier le fichier au même chemin dans le conteneur, puis `docker compose restart`.

## Migrer depuis suivi-release

ShipLog s'appelait auparavant suivi-release. La nouvelle version range ses données dans un nouveau volume Docker, `shiplog-data`. Copie tes données dedans avant le premier démarrage, sinon ShipLog démarre vide.

1. Arrêter l'ancienne version, depuis son dossier :

   ```bash
   docker compose down
   ```

2. Repérer l'ancien volume. Son nom se termine par `releases-data`, par exemple `suivirelease_releases-data` :

   ```bash
   docker volume ls --filter name=releases-data
   ```

3. Récupérer la nouvelle version, puis créer le conteneur et son volume sans le démarrer :

   ```bash
   git pull
   docker compose build
   docker compose create
   ```

4. Copier les données de l'ancien volume vers le nouveau (remplacer `ANCIEN_VOLUME`) :

   ```bash
   docker run --rm -v ANCIEN_VOLUME:/from:ro -v shiplog-data:/to alpine cp -a /from/. /to/
   ```

   Sous Windows dans Git Bash, lancer d'abord `export MSYS_NO_PATHCONV=1`, sinon les chemins `/from` et `/to` sont réécrits.

5. Démarrer ShipLog et vérifier que les releases sont là :

   ```bash
   docker compose up -d
   ```

Le cookie de session change de nom : chacun doit se reconnecter une fois.

Garder l'ancien volume tant que tout n'est pas vérifié. Ensuite, le supprimer avec `docker volume rm ANCIEN_VOLUME`, et supprimer l'ancienne image avec `docker image rm suivi-release:1.0.0`.

## Sécurité

À lire avant d'exposer le service.

- **HTTPS obligatoire hors réseau local.** Sans HTTPS, le mot de passe circule en clair. Placer le service derrière un reverse proxy (Traefik, Nginx, Caddy, load balancer cloud) et mettre `COOKIE_SECURE=true`.
- **Un seul mot de passe partagé.** ShipLog n'enregistre pas qui a modifié quoi. Changer le mot de passe quand une personne quitte l'équipe : après redémarrage, toutes les sessions ouvertes sont invalidées.
- **Protection contre le brute force.** 5 échecs de connexion depuis une IP bloquent cette IP 15 minutes. Derrière un proxy, toutes les requêtes semblent venir du proxy : mettre `TRUST_PROXY=true`. Ne pas l'activer si le port du service est aussi joignable sans passer par le proxy : n'importe qui pourrait choisir son IP avec `X-Forwarded-For`.

## API

| Méthode | Route | Auth | Rôle |
| --- | --- | --- | --- |
| GET | `/api/releases` | non | Liste des releases |
| PUT | `/api/releases/:release` | oui | Crée (`create: true`) ou modifie une release |
| DELETE | `/api/releases/:release` | oui | Supprime une release |
| GET | `/api/prod` | non, CORS | Release en prod. Voir [docs/fr/prod-api.md](docs/fr/prod-api.md) |
| GET | `/api/prod/composants/:composant` | non, CORS | Un composant de la release en prod |
| GET | `/api/patchnotes` | non | Index des patchnotes `[{ composant, version, maj }]` |
| GET | `/api/patchnotes/:composant/:version` | non | Une patchnote `{ composant, version, markdown, maj }` |
| PUT | `/api/patchnotes/:composant/:version` | oui | `{ markdown }` : crée ou remplace (200 Ko max) |
| DELETE | `/api/patchnotes/:composant/:version` | oui | Supprime une patchnote |
| GET | `/api/settings` | non | Paramètres du produit |
| PUT | `/api/settings` | oui | Remplace les paramètres. Voir [docs/fr/configuration.md](docs/fr/configuration.md) |
| GET, PUT, DELETE | `/api/logo` | PUT, DELETE | Logo importé |
| GET, POST, PUT, DELETE | `/api/notifications…` | oui | Notifications. Voir [docs/fr/notifications.md](docs/fr/notifications.md) |
| GET | `/api/me` | non | `{ authenticated, writable }` |
| POST | `/api/login` | non | `{ password }` → cookie de session |
| POST | `/api/logout` | non | Supprime le cookie de session |
| GET | `/api/health` | non | Healthcheck |

Les écritures (PUT, POST) exigent une session et `Content-Type: application/json`. Le statut d'une release doit être un environnement configuré ou `retirée`. Seules les routes `/api/prod…` envoient des en-têtes CORS.

## Organisation du code

```
server.js          Serveur HTTP Node.js (API et fichiers statiques)
lib/               Notifications : client SMTP, webhooks, routes /api/notifications
public/            Interface en HTML, CSS et JavaScript natifs
seed/              Réglages et releases initiaux, copiés au premier démarrage
docs/              Documentation détaillée (anglais ; français dans docs/fr/)
scripts/demo.js    Données de démo
test/              Tests (node:test)
```

Lancer les tests avec `npm test`.
