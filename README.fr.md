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
- **Journal des modifications** : chaque changement est enregistré, avec son auteur.
- **Comptes nominatifs** avec deux rôles : éditeur et administrateur.
- **Conflits d'édition détectés** : deux personnes ne peuvent pas écraser leurs changements sans le savoir.
- Interface en **français et en anglais**.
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

Ouvrir http://localhost:8080 et se connecter avec l'identifiant `admin` et le mot de passe `ADMIN_PASSWORD`. Le port se change avec `HOST_PORT` dans `.env`.

Générer un `SESSION_SECRET` :

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Image prête à l'emploi

Chaque version est publiée sur GitHub Container Registry, pour `amd64` et `arm64`. Pas besoin de cloner le dépôt : créer un fichier `.env` à partir de [.env.example](.env.example), puis lancer :

```bash
docker run -d --name shiplog --restart unless-stopped \
  -p 8080:3000 --env-file .env -v shiplog-data:/app/data \
  ghcr.io/ggonzalez2225/shiplog:1.1.0
```

### Sans Docker

Node.js 20 ou plus. Rien à installer.

```bash
ADMIN_PASSWORD=mon-mot-de-passe node server.js                # Linux / macOS
$env:ADMIN_PASSWORD="mon-mot-de-passe"; node server.js        # PowerShell
```

L'application écoute sur http://localhost:3000. L'identifiant est `admin`.

### Démo

```bash
npm run demo
```

Lance ShipLog sur http://localhost:3001 avec des données fictives (produit Nimbus, environnement personnalisé `recette`, releases, patchnotes, listes de notification). Comptes : `admin` (administrateur) et `alice` (éditeur), mot de passe `demo`. Les données sont régénérées à chaque lancement dans `demo-data/`. Les vraies données (`data/`) ne sont jamais touchées.

Options : `node scripts/demo.js --no-start` (génère seulement), `--out <dossier>`, `--port <port>`, `--lang en` (données en anglais). La variable `DEMO_PASSWORD` change le mot de passe.

## Configuration

### Variables d'environnement

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Crée le compte `admin` au premier démarrage, puis ne sert plus (voir [Comptes](#comptes)). Sans lui ni aucun compte : lecture seule. | obligatoire avec Compose |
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
- les environnements (`dev` et `prod` sont obligatoires) ;
- la langue des notifications.

Détails : [docs/fr/configuration.md](docs/fr/configuration.md).

Le dossier `seed/` contient les réglages initiaux (l'exemple Nimbus) et une liste de releases vide, copiés au premier démarrage. Remplacez-les par les vôtres avant le premier démarrage, indiquez un autre dossier avec `SEED_DIR`, ou modifiez tout ensuite dans **Paramètres**.

### Langue

L'interface existe en français et en anglais. Elle suit la langue du navigateur. Les boutons **FR** / **EN**, en haut à droite, la changent, et le navigateur retient ce choix.

La langue des notifications ne dépend pas de l'interface, car elles peuvent partir chez des clients. Elle se choisit dans **Paramètres**, **Langue des messages envoyés**. Par défaut : français.

## Comptes

Toute personne qui peut joindre ShipLog peut le consulter. Il faut un compte pour modifier.

| | Éditeur | Administrateur |
| --- | --- | --- |
| Releases, patchnotes, journal | oui | oui |
| Envoi des notifications | oui, sans voir les adresses complètes | oui |
| Paramètres, listes de destinataires, comptes | non | oui |

Au premier démarrage, ShipLog crée le compte `admin` avec le mot de passe `ADMIN_PASSWORD`. Changer cette variable ensuite n'a aucun effet.

1. Se connecter avec `admin` et cliquer sur **Comptes**.
2. Créer un compte par personne, avec un mot de passe d'au moins 10 caractères.
3. Chaque personne peut ensuite cliquer sur **Changer mon mot de passe**.

Quand une personne quitte l'équipe, décocher **Compte actif**. Son accès s'arrête immédiatement. Un compte ne se supprime pas : dans le journal, un identifiant désigne toujours la même personne.

Si plus aucun administrateur ne peut se connecter, réinitialiser le compte `admin` avec la valeur actuelle de `ADMIN_PASSWORD` :

```bash
docker compose stop
docker compose run --rm shiplog node server.js reset-admin
docker compose up -d
```

## Notifications

Quand une release passe en prod, ShipLog propose de prévenir des listes de destinataires.

1. Se connecter, puis cliquer **Notifications** pour créer des listes (par exemple « Équipe interne », « Clients »).
2. Ajouter des destinataires : adresse e-mail, URL de webhook, URL Teams ou URL Slack. **Tester** envoie un message de test.
3. Mettre une release en prod. Une fenêtre s'ouvre : cocher les listes, relire l'aperçu, confirmer. Ou cliquer **Ne notifier personne**.
4. Le résultat s'affiche pour chaque destinataire. Le bouton **Notifier…** de la release en prod permet de renvoyer.

Chaque adresse reçoit son propre e-mail : aucun client ne voit les autres.

Détails, création des webhooks Teams et Slack, formats, dépannage : [docs/fr/notifications.md](docs/fr/notifications.md).

## Journal des modifications

Une fois connecté, cliquer sur **Journal** dans le formulaire pour voir tous les changements faits dans ShipLog. Le bouton **Journal** d'une release montre seulement les siens.

ShipLog enregistre les créations, les modifications, les suppressions et le retrait d'une release prod remplacée par une autre, avec la personne qui a fait le changement. Les entrées antérieures aux comptes n'ont pas d'auteur. Le journal garde tout le contenu d'une release supprimée.

Il enregistre aussi les changements des patchnotes, des paramètres, des listes de destinataires et des comptes. Ces entrées sont des résumés : elles ne contiennent jamais d'adresse, d'URL de webhook ni de mot de passe, et le texte des patchnotes n'est pas recopié. Seuls les administrateurs voient les changements de comptes.

La fenêtre montre les 200 dernières entrées ; le fichier les garde toutes.

Si quelqu'un change une release, une patchnote, les paramètres, une liste de destinataires ou un compte pendant que vous le modifiez, ShipLog refuse l'enregistrement et dit qui l'a changé. Votre saisie est conservée. Vous pouvez alors remplacer la version actuelle ou repartir d'elle.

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
| `comptes.json` | Comptes. Les mots de passe sont hachés (scrypt), jamais stockés en clair. |
| `notifications.json` | Listes de destinataires et historique des envois. Contient des adresses de clients et des URL secrètes : à protéger. |
| `journal.jsonl` | Journal des modifications, un objet JSON par ligne. Garde le contenu des releases supprimées. |
| `logo` | Logo importé, s'il y en a un |

Les fichiers sont écrits de façon atomique. C'est suffisant pour quelques centaines de releases et une petite équipe.

Sauvegarde :

```bash
docker compose cp shiplog:/app/data ./backup
```

Le dossier `./backup` ne doit pas déjà exister. Il contient des adresses de clients et des URL secrètes : à protéger.

Restauration :

```bash
docker compose cp ./backup/. shiplog:/app/data
docker compose restart
```

## Sécurité

À lire avant d'exposer le service.

- **HTTPS obligatoire hors réseau local.** Sans HTTPS, les mots de passe circulent en clair. Placer le service derrière un reverse proxy (Traefik, Nginx, Caddy, load balancer cloud) et mettre `COOKIE_SECURE=true`.
- **Un compte par personne.** Ne pas partager un compte, sinon le journal perd son intérêt. Désactiver un compte ou changer son mot de passe coupe immédiatement ses sessions ouvertes. Les noms des auteurs ne sont visibles qu'une fois connecté.
- **Protection contre le brute force.** 5 échecs de connexion à un compte depuis une IP bloquent cette IP pour ce compte pendant 15 minutes. 20 échecs depuis une IP, tous comptes confondus, la bloquent complètement. Derrière un proxy, toutes les requêtes semblent venir du proxy : mettre `TRUST_PROXY=true`. Ne pas l'activer si le port du service est aussi joignable sans passer par le proxy : n'importe qui pourrait choisir son IP avec `X-Forwarded-For`.

## API

ShipLog a deux routes publiques. Aucune ne demande d'authentification.

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/health` | Vérification de l'état : `{"ok": true}` |
| GET | `/api/prod` | Toute la release en prod, en JSON. CORS ouvert, cache par `ETag`. Voir [docs/fr/prod-api.md](docs/fr/prod-api.md) |

L'interface web utilise d'autres routes `/api/` en interne (releases, connexion, réglages, patchnotes, notifications). Ce n'est pas une API publique : elles peuvent changer à tout moment.

## Organisation du code

```
server.js          Serveur HTTP Node.js (API et fichiers statiques)
lib/               Comptes, journal, et notifications (client SMTP, webhooks, routes)
public/            Interface en HTML, CSS et JavaScript natifs
seed/              Réglages et releases initiaux, copiés au premier démarrage
docs/              Documentation détaillée (anglais ; français dans docs/fr/)
scripts/demo.js    Données de démo
test/              Tests (node:test)
```

Lancer les tests avec `npm test`.

## Licence

[MIT](LICENSE)
