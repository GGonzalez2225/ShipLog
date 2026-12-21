# Notifications de mise en production

[English](../notifications.md)

Quand une release passe en production, ShipLog peut prévenir des listes de destinataires :

- adresses e-mail ;
- webhooks génériques (POST JSON) ;
- canaux Microsoft Teams ;
- canaux Slack.

Rien ne part tout seul. Une personne connectée choisit les listes, relit le message et confirme l'envoi.

## Sommaire

1. [Utilisation](#utilisation)
2. [Listes de destinataires](#listes-de-destinataires)
3. [Contenu du message](#contenu-du-message)
4. [E-mail (SMTP)](#e-mail-smtp)
5. [Créer un webhook Teams](#créer-un-webhook-teams)
6. [Créer un webhook Slack](#créer-un-webhook-slack)
7. [Webhook générique](#webhook-générique)
8. [API et fichier de données](#api-et-fichier-de-données)
9. [Sécurité et limites](#sécurité-et-limites)
10. [Dépannage](#dépannage)

## Utilisation

```
Mettre en prod ──► nouvelle release en prod ──► fenêtre « Notifier la mise en prod »
                                                  ├─ cocher les listes à prévenir
                                                  ├─ relire l'aperçu (texte ou e-mail HTML)
                                                  ├─ « Envoyer » puis « Confirmer l'envoi (N destinataires) »
                                                  │     └─► résultat pour chaque destinataire
                                                  └─ « Ne notifier personne » : rien ne part
```

La fenêtre s'ouvre dans trois cas :

- après **Mettre en prod** ;
- après l'enregistrement d'une release au statut prod dans le formulaire ;
- avec le bouton **Notifier…** de la release en prod, par exemple pour renvoyer après un échec.

Dans les deux premiers cas, elle s'ouvre seulement s'il existe au moins une liste.

Seule la release en prod peut être notifiée. Une ancienne prod (statut `retirée`) ne peut pas l'être.

Étapes :

1. Cocher une ou plusieurs listes.
2. Relire le sujet et le message. L'onglet **E-mail HTML** montre l'e-mail tel qu'il sera reçu.
3. Cliquer **Envoyer**, puis **Confirmer l'envoi** dans les 3 secondes.
4. Lire le résultat : envoyé ou échec, avec le détail (réponse du serveur SMTP, code HTTP ou erreur).

Un seul envoi peut tourner à la fois sur le serveur.

## Listes de destinataires

Une fois connecté, le bouton **Notifications** ouvre les listes de destinataires. Seul un administrateur voit les adresses, crée ou modifie une liste et envoie un test. Un éditeur voit le nom de chaque liste et le nombre de destinataires.

Une liste a :

- un nom unique de 60 caractères au plus, par exemple « Équipe interne » ou « Clients » ;
- jusqu'à 200 destinataires.

On peut créer 50 listes au plus.

Chaque destinataire a un type, une valeur et un libellé facultatif :

| Type | Valeur | Libellé |
| --- | --- | --- |
| E-mail | une adresse, mise en minuscules | nom affiché dans l'en-tête `To:` |
| Webhook | URL `https://` qui reçoit un POST JSON | repère dans l'interface |
| Teams | URL `https://` du workflow Teams | repère dans l'interface |
| Slack | URL `https://hooks.slack.com/…` | repère dans l'interface |

Bon à savoir :

- **Tester** envoie un message de test à ce seul destinataire. Le sujet commence par `[Test]`. Les tests ne sont pas comptés dans l'historique.
- Les URL de webhook sont des secrets : qui les connaît peut écrire dans le canal. Une fois enregistrées, elles s'affichent masquées et ne se modifient plus. Pour en changer, retirer la ligne et en ajouter une.
- Une personne présente dans deux listes cochées ne reçoit qu'un message.
- **Derniers envois** montre l'historique : date, auteur, release, listes, nombre de succès et d'échecs.

## Contenu du message

Le message peut partir chez des clients. Il ne contient donc pas d'information interne : ni les notes de la release, ni les releases dev ou staging.

Il contient :

- le nom du produit et sa version ;
- le numéro de release et la date ;
- les composants et leurs versions ;
- les changements depuis la prod précédente : « mis à jour, précédemment 2.1.0 », « nouveau », « retiré » ;
- les patchnotes des composants nouveaux ou modifiés, 20 000 caractères au plus par composant ;
- un lien vers ShipLog si `PUBLIC_URL` est configurée.

La prod précédente est la dernière release `prod` ou `retirée` avant celle-ci, dans l'ordre de l'historique.

S'il n'y a pas de prod précédente, rien n'est marqué comme changé et toutes les patchnotes disponibles sont jointes.

Les messages sont en français ou en anglais, selon **Paramètres**, **Langue des messages envoyés** (français par défaut). La langue de la personne qui envoie n'a pas d'effet. Les patchnotes partent telles qu'elles ont été écrites.

### Exemple

```
Sujet : Mise en production : Nimbus 2.2.0 (release 2026.12.1)

Nimbus 2.2.0 est en production

La version Nimbus 2.2.0 a été mise en production le 02/12/2026 (release 2026.12.1).

Composants (* = changé depuis la précédente mise en production) :
  * nimbus-api 2.1.1 (mis à jour, précédemment 2.1.0)
    nimbus-web 2.2
  * nimbus-worker 1.6 (mis à jour, précédemment 1.5.1)
    nimbus-mobile 3.2.0
    postgresql 17.2

----- Notes de version : nimbus-api 2.1.1 -----

# Nimbus API 2.1.1

## Nouveautés
- Pagination des relevés

Releases en ligne : https://shiplog.example.com

--
Message automatique, merci de ne pas y répondre.
```

L'e-mail HTML contient les mêmes informations. Les lignes changées sont surlignées. Les patchnotes sont mises en forme par `public/markdown.js`, le même rendu que dans l'interface.

### Un e-mail par destinataire

Chaque adresse reçoit son propre e-mail, avec sa seule adresse dans `To:`. Pas de copie cachée (Bcc). Ainsi :

- aucun client ne voit l'adresse des autres ;
- un e-mail adressé nommément passe mieux les filtres anti-spam ;
- le résultat est connu pour chaque adresse. Une adresse refusée n'empêche pas les autres envois.

Tous les e-mails partent sur une seule connexion SMTP.

## E-mail (SMTP)

ShipLog contient son propre client SMTP. Il n'a besoin d'aucune bibliothèque.

La configuration passe uniquement par des variables d'environnement (fichier `.env` avec Docker Compose). Elle n'est jamais écrite dans `data/` ni renvoyée par l'API.

Sans `SMTP_HOST`, l'e-mail est désactivé. Webhooks, Teams et Slack fonctionnent quand même.

| Variable | Rôle | Défaut |
| --- | --- | --- |
| `SMTP_HOST` | Serveur SMTP. Vide = e-mail désactivé. | vide |
| `SMTP_PORT` | Port | `587` |
| `SMTP_SECURE` | `true` : TLS dès la connexion (port 465). `false` : STARTTLS. | `true` si port 465 |
| `SMTP_REQUIRE_TLS` | Exiger STARTTLS. Sans STARTTLS, rien n'est envoyé. `false` seulement pour un relais interne sans TLS. | `true` |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | Vérifier le certificat du serveur. `false` seulement pour un relais interne à certificat autosigné. | `true` |
| `SMTP_USER` | Identifiant. Vide = pas d'authentification. | vide |
| `SMTP_PASSWORD` | Mot de passe | vide |
| `SMTP_AUTH_METHOD` | `PLAIN` ou `LOGIN`. Vide = choix automatique. | vide |
| `SMTP_FROM` | Adresse d'expédition. Obligatoire avec `SMTP_HOST`. | — |
| `SMTP_FROM_NAME` | Nom affiché de l'expéditeur | vide |
| `SMTP_REPLY_TO` | Adresse de réponse | vide |
| `SMTP_EHLO_NAME` | Nom annoncé au serveur (`EHLO`) | nom de la machine |
| `SMTP_TIMEOUT_MS` | Délai d'attente par étape, en millisecondes | `15000` |
| `PUBLIC_URL` | Adresse publique de ShipLog, pour le lien des messages | vide (pas de lien) |

Si la configuration est incohérente, le serveur l'affiche au démarrage (`[warn] Configuration SMTP ignorée : …`) et l'e-mail reste désactivé.

### Exemples

Ce sont des points de départ. Vérifiez la documentation de votre fournisseur.

**Microsoft 365** : `smtp.office365.com`, port 587. SMTP AUTH doit être autorisé pour la boîte d'envoi. Il est souvent désactivé par défaut.

```env
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_USER=shiplog@company.example
SMTP_PASSWORD=...
SMTP_FROM=shiplog@company.example
SMTP_FROM_NAME=ShipLog
```

**Gmail / Google Workspace** : `smtp.gmail.com`, port 465 ou 587. Avec la validation en deux étapes, utilisez un mot de passe d'application.

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=shiplog@company.example
SMTP_PASSWORD=app-password
SMTP_FROM=shiplog@company.example
```

**OVHcloud** : le serveur est indiqué dans l'espace client (par exemple `ssl0.ovh.net`). Port 465 ou 587. L'identifiant est l'adresse e-mail complète.

```env
SMTP_HOST=ssl0.ovh.net
SMTP_PORT=465
SMTP_USER=shiplog@company.example
SMTP_PASSWORD=...
SMTP_FROM=shiplog@company.example
```

**Relais SMTP interne** : souvent sans authentification, sur le port 25 ou 587.

```env
SMTP_HOST=relay.internal.example
SMTP_PORT=25
SMTP_FROM=shiplog@company.example
# Only if the relay has no STARTTLS or uses a self-signed certificate:
# SMTP_REQUIRE_TLS=false
# SMTP_TLS_REJECT_UNAUTHORIZED=false
```

Pour que les e-mails arrivent chez les clients, le domaine de `SMTP_FROM` doit autoriser votre serveur SMTP (SPF, DKIM, DMARC).

### Détails techniques

Le client (`lib/smtp.js`) gère :

- TLS implicite (465) ou STARTTLS (587) ;
- AUTH PLAIN et AUTH LOGIN ;
- une transaction `MAIL FROM` / `RCPT TO` / `DATA` par destinataire, avec `RSET` après un refus ;
- les réponses sur plusieurs lignes et les délais d'attente ;
- le dot-stuffing (une ligne qui commence par un point) ;
- un message `multipart/alternative` texte + HTML en UTF-8 (quoted-printable) ;
- les en-têtes `Subject` et noms encodés (RFC 2047), `Date`, `Message-ID` et `Auto-Submitted: auto-generated` (pas de réponse des répondeurs automatiques).

## Créer un webhook Teams

Teams reçoit une carte adaptative. Utilisez l'application **Workflows** :

1. Dans Teams, ouvrez le canal, menu **…** puis **Workflows**.
2. Choisissez le modèle « Publier dans un canal lorsqu'une requête webhook est reçue ».
3. Nommez le workflow, choisissez l'équipe et le canal, validez.
4. Copiez l'URL affichée.
5. Dans ShipLog : **Notifications**, liste, type **Teams**, collez l'URL, puis **Tester**.

Une URL de connecteur « Incoming Webhook » (`https://….webhook.office.com/…`) fonctionne aussi.

Charge envoyée (abrégée) :

```json
{
  "type": "message",
  "attachments": [{
    "contentType": "application/vnd.microsoft.card.adaptive",
    "contentUrl": null,
    "content": {
      "type": "AdaptiveCard", "version": "1.4",
      "body": [
        { "type": "TextBlock", "text": "Nimbus 2.2.0 est en production", "weight": "Bolder", "size": "Large", "wrap": true },
        { "type": "FactSet", "facts": [{ "title": "nimbus-api", "value": "2.1.1 (précédemment 2.1.0)" }] }
      ],
      "actions": [{ "type": "Action.OpenUrl", "title": "Voir les releases en ligne", "url": "https://shiplog.example.com" }]
    }
  }]
}
```

Les patchnotes sont jointes en extrait (1 500 caractères par composant).

## Créer un webhook Slack

1. Sur https://api.slack.com/apps, cliquez **Create New App**, puis *From scratch*.
2. Ouvrez **Incoming Webhooks** et activez-les.
3. Cliquez **Add New Webhook to Workspace** et choisissez le canal.
4. Copiez l'URL `https://hooks.slack.com/services/…`.
5. Dans ShipLog : type **Slack**, collez l'URL, puis **Tester**.

Charge envoyée (abrégée) :

```json
{
  "text": "Mise en production : Nimbus 2.2.0 (release 2026.12.1)",
  "blocks": [
    { "type": "header", "text": { "type": "plain_text", "text": "Nimbus 2.2.0 est en production" } },
    { "type": "section", "text": { "type": "mrkdwn", "text": "*Composants*\n• *nimbus-api* `2.1.1` (précédemment `2.1.0`)\n• nimbus-web `2.2`" } },
    { "type": "context", "elements": [{ "type": "mrkdwn", "text": "<https://shiplog.example.com|Voir les releases en ligne>" }] }
  ]
}
```

`text` sert de résumé dans les notifications Slack. Les patchnotes sont jointes en extrait (3 000 caractères par composant).

## Webhook générique

Pour brancher un autre outil (n8n, Zapier, Power Automate, script maison).

- Méthode `POST`, en-tête `Content-Type: application/json; charset=utf-8`.
- Une réponse 2xx compte comme un succès.
- Les redirections ne sont pas suivies.

```json
{
  "evenement": "mise_en_production",
  "produit": "Nimbus",
  "version": "2.2.0",
  "release": "2026.12.1",
  "date": "2026-12-02",
  "releasePrecedente": "2026.11.2",
  "composants": [
    { "nom": "nimbus-api", "version": "2.1.1", "versionPrecedente": "2.1.0", "changement": "modifie" },
    { "nom": "nimbus-web", "version": "2.2", "versionPrecedente": "2.2", "changement": "inchange" },
    { "nom": "nimbus-export", "version": "1.0", "versionPrecedente": null, "changement": "nouveau" }
  ],
  "composantsRetires": [{ "nom": "module-x", "versionPrecedente": "0.9" }],
  "patchnotes": [{ "composant": "nimbus-api", "version": "2.1.1", "markdown": "# Nimbus API 2.1.1\n…", "extrait": false }],
  "url": "https://shiplog.example.com",
  "sujet": "Mise en production : Nimbus 2.2.0 (release 2026.12.1)",
  "texte": "Nimbus 2.2.0 est en production\n\n…"
}
```

- `evenement` vaut `"test"` pour un message de test.
- `changement` vaut `modifie`, `nouveau` ou `inchange`.
- Les noms de champs et ces valeurs sont les mêmes dans toutes les langues. Seuls `sujet` et `texte` sont traduits.
- `url` vaut `null` sans `PUBLIC_URL`.

La requête n'est pas signée. Gardez l'URL secrète et ne déclenchez rien d'irréversible à sa seule réception.

## API et fichier de données

Toutes les routes demandent une session (sinon 401). Les routes `listes` et `tester` demandent un administrateur (sinon 403). Pour un éditeur, les listes arrivent sans adresse ni libellé, et les adresses e-mail des résultats sont masquées. `POST` et `PUT` demandent `Content-Type: application/json` (sinon 415).

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET | `/api/notifications` | `{ listes, historique, email, lienPublic }` |
| POST | `/api/notifications/listes` | Crée une liste `{ nom, destinataires: [{ type, valeur, libelle? }] }` |
| PUT | `/api/notifications/listes/:id` | Remplace une liste |
| DELETE | `/api/notifications/listes/:id` | Supprime une liste |
| POST | `/api/notifications/apercu` | `{ release }` → `{ sujet, texte, html }` |
| POST | `/api/notifications/envoyer` | `{ release, listes: [id…] }` → `{ sujet, succes, echecs, resultats }` |
| POST | `/api/notifications/tester` | `{ type, valeur, libelle? }` → résultat pour ce destinataire |

`email` indique si l'e-mail est configuré. `historique` contient les 50 derniers envois, du plus récent au plus ancien. `envoyer` répond 409 si un envoi est déjà en cours.

Les listes et l'historique sont dans `data/notifications.json` :

```json
{
  "listes": [
    {
      "id": "6f1c2a52-0d6b-4c55-9d0e-1a2b3c4d5e02",
      "nom": "Clients",
      "destinataires": [
        { "type": "email", "valeur": "contact@client-a.example.com", "libelle": "Client A" },
        { "type": "webhook", "valeur": "https://webhook.example.com/releases", "libelle": "Portail client" }
      ],
      "maj": "2026-12-02T09:00:00.000Z"
    }
  ],
  "historique": [
    { "date": "2026-12-02T10:15:00.000Z", "release": "2026.12.1", "version": "2.2.0", "listes": ["Clients"], "succes": 3, "echecs": 0 }
  ]
}
```

L'historique garde les 200 derniers envois. Ce fichier contient des adresses de clients et des URL secrètes : sauvegardez-le et protégez-le comme le reste de `data/`.

```bash
docker compose cp shiplog:/app/data/notifications.json ./backup-notifications.json
```

## Sécurité et limites

### Accès

- Tout est réservé aux personnes connectées, et les adresses complètes aux administrateurs. Aucune route publique ne montre une adresse ou une URL.
- Écritures et envois demandent une session et du JSON, comme le reste de l'API.
- Un seul envoi à la fois, 500 destinataires distincts au plus par envoi.
- Les URL de webhook sont masquées dans l'interface et dans les résultats. Un administrateur peut tout de même les lire via l'API.

### Validation

- E-mail : format strict, ASCII, 254 caractères au plus. Les retours à la ligne (CR/LF) sont refusés. On ne peut donc pas injecter d'en-tête SMTP.
- Les en-têtes construits avec des données saisies (sujet, noms) sont aussi nettoyés et encodés.
- Webhooks : `https://` uniquement, 2 048 caractères au plus, sans identifiants dans l'URL.
- Noms et libellés : longueur limitée, pas de caractère de contrôle.
- Toute valeur affichée passe par `esc()`. L'aperçu HTML s'affiche dans un cadre isolé (`iframe sandbox`) sans script.

### Webhooks et SSRF

Un webhook fait appeler une URL par le serveur. Pour éviter qu'il serve à atteindre le réseau interne :

- `https://` est obligatoire ;
- les adresses locales et privées sont refusées : `localhost`, `127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16` (métadonnées cloud), `100.64/10`, `::1`, `fc00::/7`, `fe80::/10`, etc. ;
- le contrôle porte aussi sur l'adresse obtenue après résolution DNS, au moment de la connexion ;
- chaque requête a 10 secondes au plus ;
- la réponse est lue sur 64 Ko au plus ;
- les redirections ne sont pas suivies.

Limites :

- un webhook hébergé sur le réseau privé est refusé ;
- pas de proxy sortant configurable ;
- les requêtes ne sont pas signées.

### Variable réservée aux tests

`NOTIFY_ALLOW_INSECURE_LOCAL=true` autorise les webhooks en `http://` et vers les adresses locales. Elle sert aux tests automatisés avec de faux serveurs sur `127.0.0.1`.

Elle est désactivée par défaut. Elle n'est pas dans `docker-compose.yml`. Le serveur affiche un avertissement au démarrage si elle est active. Ne l'activez jamais en production.

### Autres limites

- Pas de nouvelle tentative automatique. Après un échec, renvoyez avec **Notifier…**. Le renvoi repart vers toutes les listes cochées.
- L'envoi se fait pendant la requête : comptez quelques secondes pour quelques dizaines de destinataires.
- Les adresses e-mail avec accents (SMTPUTF8) ne sont pas prises en charge.
- Pas de lien de désinscription : retirez l'adresse de la liste.

## Dépannage

| Message ou symptôme | Cause probable | Que faire |
| --- | --- | --- |
| « E-mail non configuré sur le serveur » | `SMTP_HOST` vide ou configuration ignorée | Renseigner les variables, redémarrer, lire les avertissements (`docker compose logs`) |
| « Le serveur SMTP ne propose pas STARTTLS » | Pas de TLS sur ce port | Utiliser 587 ou 465. Pour un relais interne de confiance : `SMTP_REQUIRE_TLS=false` |
| Erreur de certificat | Certificat autosigné ou nom différent | Mettre le nom exact du certificat dans `SMTP_HOST`. Relais interne : `SMTP_TLS_REJECT_UNAUTHORIZED=false` |
| « Authentification refusé : 535 » | Identifiants faux, SMTP AUTH désactivé, mot de passe d'application requis | Vérifier le compte chez le fournisseur |
| « Destinataire refusé : 550 » | Adresse inexistante ou envoi externe interdit | Corriger l'adresse ou la configuration du serveur |
| « Délai dépassé » (SMTP) | Port bloqué, mauvais réglage de `SMTP_SECURE` | 465 avec `SMTP_SECURE=true`, ou 587 avec `false` ; vérifier le pare-feu |
| E-mail accepté mais jamais reçu | Anti-spam, SPF/DKIM/DMARC | Vérifier les indésirables et le DNS du domaine d'envoi |
| « Seules les URL https:// sont acceptées » | URL `http://` | Utiliser l'URL `https://` fournie par l'outil |
| « adresse privée ou locale refusée » | L'URL pointe vers le réseau interne | Utiliser une URL publique |
| « HTTP 400 » ou « HTTP 404 » (Teams) | Workflow supprimé ou URL incomplète | Recréer le workflow et recopier toute l'URL |
| « HTTP 403 » ou « HTTP 404 » (Slack) | Webhook révoqué | Recréer le webhook |
| « redirection non suivie » | L'URL redirige ailleurs | Utiliser l'URL finale |
| « Un envoi est déjà en cours » | Un autre envoi tourne | Attendre la fin |
| La fenêtre ne s'ouvre pas après « Mettre en prod » | Aucune liste | Créer une liste, puis utiliser **Notifier…** |
