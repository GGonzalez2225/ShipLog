# Paramètres du produit

[English](../configuration.md)

Le nom du produit, ses composants, ses environnements, son apparence et la numérotation suggérée sont des réglages. On les modifie dans la fenêtre **Paramètres**. Ils sont enregistrés dans `data/settings.json`.

## Modifier les paramètres

1. Se connecter avec un compte administrateur.
2. Dans le formulaire de saisie, cliquer **Paramètres**.
3. Modifier, puis cliquer **Enregistrer les paramètres**.

Les changements s'appliquent à tout le monde. Les autres navigateurs ouverts les reprennent sous 30 secondes.

## Produit

| Réglage | Rôle | Contraintes |
| --- | --- | --- |
| Nom du produit | Affiché partout : titre, onglet, bandeau prod, « Version Nimbus », messages, clé YAML `version_<nom>` | 1 à 60 caractères |
| Composants par défaut | Préremplissent une nouvelle release quand l'historique est vide. Un par ligne, dans l'ordre d'affichage. | 50 au plus, 1 à 80 caractères chacun, sans doublon |

On peut toujours ajouter d'autres composants dans le formulaire.

## Langue

L'interface existe en français et en anglais. Elle suit la langue du navigateur. Les boutons **FR** / **EN**, en haut à droite, la changent, et le navigateur retient ce choix.

La langue des notifications ne dépend pas de l'interface, car elles peuvent partir chez des clients. Elle se choisit dans **Paramètres**, **Langue des messages envoyés**. Par défaut : français.

## Apparence

| Réglage | Rôle | Contraintes |
| --- | --- | --- |
| Couleur principale | Bandeau, boutons, badge prod, liens | `#rrggbb` |
| Logo | Affiché à gauche du titre | vide, URL `https://…`, chemin du site `/…`, ou image importée |

- Le texte posé sur la couleur principale passe en blanc ou en ardoise, selon le meilleur contraste.
- **Image importée** : PNG, JPEG ou WebP, 200 Ko au plus. Elle est enregistrée dans `data/logo` dès l'import. Le type est détecté d'après le contenu du fichier. Le SVG est refusé, car il peut contenir du script.
- **URL https** : la politique de sécurité (CSP) autorise seulement l'origine de ce logo. L'aperçu d'une URL externe n'apparaît qu'après l'enregistrement.
- La couleur d'accent et les polices ne sont pas réglables.

## Numérotation suggérée

Ce sont des suggestions. Aucun format n'est imposé à la saisie : `1.2` ou `4.3.1.9PE-2` sont acceptés.

### Numéro de release

Un gabarit composé de jetons et de caractères littéraux :

| Jeton | Remplacé par |
| --- | --- |
| `{AAAA}` | année en cours (`2026`) |
| `{MM}` | mois en cours sur deux chiffres (`12`) |
| `{N}` | compteur : le plus grand N des releases qui suivent le même gabarit, plus un. Obligatoire, une seule fois. |
| `{ENV}` | suffixe de l'environnement de la release. Au plus une fois. |

Caractères littéraux permis : lettres, chiffres, `.`, `_`, `+`, `-`. 60 caractères au total.

Avec `{ENV}`, chaque environnement a son propre compteur. Sans `{ENV}`, tous partagent le même.

Exemples avec le gabarit par défaut `{AAAA}.{MM}.{N}{ENV}` en décembre 2026 :

| Environnement | Suffixe | Suggestion |
| --- | --- | --- |
| dev | `-dev` | `2026.12.3-dev` |
| staging | `-staging` | `2026.12.1-staging` |
| prod | (aucun) | `2026.12.2` |

Autres gabarits : `R{AAAA}{MM}-{N}{ENV}` donne `R202612-4-dev` ; `{N}{ENV}` donne `57-dev` (compteur sans remise à zéro mensuelle).

### Première version du produit

Proposée quand l'historique est vide (par exemple `1.0.0`). Ensuite, une nouvelle release reprend la version de la précédente. Peut rester vide.

## Environnements

| Champ | Rôle | Contraintes |
| --- | --- | --- |
| Identifiant | Valeur stockée dans le `statut` des releases. Ne change plus une fois créé. | minuscules, chiffres, tirets ; commence par une lettre ; 30 caractères au plus ; unique |
| Libellé | Texte affiché (badges, listes, bouton « Mettre en … ») | 1 à 40 caractères, unique sans tenir compte de la casse |
| Suffixe | Remplace `{ENV}` dans le numéro suggéré | lettres, chiffres, `. _ + -` ; 20 caractères au plus ; peut être vide ; unique |

Règles :

- `dev` et `prod` sont obligatoires. Leur libellé reste modifiable (par exemple « Production »).
- 2 à 10 environnements. Les autres se créent, se renomment, se réordonnent et se suppriment librement.
- Un environnement utilisé par au moins une release ne peut pas être supprimé (erreur `409`). Changer d'abord le statut de ces releases, ou les supprimer.
- L'ordre des environnements est celui des listes de statuts.
- Le statut `retirée` (ancienne prod) existe toujours. Il n'est pas configurable et compte comme `prod` pour les comparaisons.
- Une release dont le statut n'est ni un environnement configuré ni `retirée` est refusée.

Pour chaque environnement, y compris personnalisé :

- la suggestion de numéro a son propre compteur ;
- les composants changés sont surlignés par rapport à la release précédente du même environnement ;
- **Mettre en prod** crée une release `prod` identique. L'ancienne prod passe en `retirée`.

## Fichier `data/settings.json`

```json
{
  "produit": "Nimbus",
  "composants": ["nimbus-api", "nimbus-web", "postgresql"],
  "couleur": "#7c3aed",
  "logo": "",
  "langue": "en",
  "numerotation": { "release": "{AAAA}.{MM}.{N}{ENV}", "version": "1.0.0" },
  "environnements": [
    { "id": "dev", "libelle": "dev", "suffixe": "-dev" },
    { "id": "staging", "libelle": "staging", "suffixe": "-staging" },
    { "id": "prod", "libelle": "prod", "suffixe": "" }
  ],
  "maj": "2026-12-14T10:00:00.000Z"
}
```

- `logo` vaut `/api/logo?v=<horodatage>` après l'import d'une image. Le paramètre `v` force le rechargement.
- `langue` est la langue des messages envoyés : `fr` ou `en`. Si elle manque, `fr` est utilisé.
- `maj` est la date de dernière modification, renseignée par le serveur.
- Les champs inconnus sont ignorés. Les espaces autour des textes sont retirés. La couleur est mise en minuscules.
- Si le fichier est illisible ou invalide au démarrage, le serveur refuse de démarrer. Il ne l'écrase pas.

## Premier démarrage

Si `data/settings.json` n'existe pas au démarrage :

1. il est copié depuis `seed/settings.json` (ou depuis le dossier indiqué par `SEED_DIR`) ;
2. sans seed, des réglages génériques sont utilisés : produit « Mon produit », composants `api`, `web`, `base-de-donnees`, environnements `dev`, `staging`, `prod`.

`releases.json` suit la même règle avec `seed/releases.json`.

Pour démarrer avec votre propre produit, au choix :

- remplacer `seed/settings.json` (l'exemple Nimbus) et `seed/releases.json` (vide) avant le premier démarrage ;
- indiquer un autre dossier avec `SEED_DIR=/chemin/vers/mon-seed`. Un dossier vide donne une instance vierge avec les réglages génériques ;
- démarrer, puis tout régler dans **Paramètres**.

## API

| Méthode | Route | Auth | Rôle |
| --- | --- | --- | --- |
| GET | `/api/settings` | non | Réglages courants |
| PUT | `/api/settings` | administrateur, JSON | Remplace tous les réglages. `base` est le `maj` des réglages lus ; `409` s'ils ont changé depuis. `400` si invalide, `409` si un environnement utilisé disparaît, `413` au-delà de 20 Ko. |
| GET | `/api/logo` | non | Image importée (`404` s'il n'y en a pas) |
| PUT | `/api/logo` | administrateur, JSON | `{ "data": "<base64>", "base": "<maj>" }` : PNG, JPEG ou WebP, 200 Ko au plus. Renvoie les réglages. |
| DELETE | `/api/logo?base=<maj>` | administrateur | Supprime l'image. Renvoie les réglages. |

L'image est servie avec son type exact, `X-Content-Type-Options: nosniff` et une CSP `default-src 'none'; sandbox`.

```bash
curl -s http://localhost:8080/api/settings     # ajouter "base" dans settings.json, avec la valeur de "maj"
curl -s -c cj -H "Content-Type: application/json" -d '{"identifiant":"admin","password":"…"}' http://localhost:8080/api/login
curl -s -b cj -X PUT -H "Content-Type: application/json" -d @settings.json http://localhost:8080/api/settings
```

## Pour les développeurs

- `server.js` : la variable `settings` contient les réglages validés. `envIds()` donne les identifiants d'environnements, `envLabel(id)` leur libellé. La validation est dans `validSettings()`.
- `public/app.js` : la variable `S` contient les réglages. `applySettings()` les applique à la page. `envLabel`, `nextNum`, `suggest` et `tplShape` gèrent libellés et numérotation.
- `public/i18n.js` : traductions. La clé est le texte français. Dans le code, écrire le texte en français dans `tr("…")`, puis ajouter l'anglais dans ce fichier. `test/i18n.test.js` échoue si une traduction manque.
- Les erreurs de l'API suivent l'en-tête `Accept-Language` de la requête. Sans lui, elles sont en français.
- Le serveur injecte le nom du produit dans `<title>` et la couleur dans `<style id="theme">`. Le titre de `public/index.html` doit donc rester exactement `<title>Releases</title>`.
