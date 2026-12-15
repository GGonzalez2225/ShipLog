# API de la prod

[English](../prod-api.md)

ShipLog expose la release en production au format JSON. On peut l'afficher dans un dashboard (Grafana, ThingsBoard, page d'équipe), un script ou un autre outil.

- **Publique** : aucune authentification.
- **CORS ouvert** : une page hébergée sur un autre domaine peut l'appeler depuis le navigateur.
- **Lecture seule.**
- **Cache HTTP** : `ETag` et réponse `304`.

Dans l'interface, le bandeau « En production » propose le lien **API JSON de la prod** et un bouton **Copier l'URL**.

Dans les exemples, `https://shiplog.example.com` est l'adresse de ShipLog. En local : `http://localhost:8080` avec Docker Compose, `http://localhost:3000` sans Docker, `http://localhost:3001` avec `npm run demo`.

## Routes

| Méthode | Route | Rôle |
| --- | --- | --- |
| GET, HEAD | `/api/prod` | La release en prod et ses composants. Toujours `200`. |
| GET, HEAD | `/api/prod/composants/:composant` | Un composant de la prod. `404` si pas de prod ou composant absent. |
| OPTIONS | `/api/prod`, `/api/prod/…` | Préflight CORS : `204`. |
| autres | `/api/prod`, `/api/prod/…` | `405` (`Allow: GET, HEAD, OPTIONS`). |

## `GET /api/prod`

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8
Access-Control-Allow-Origin: *
Access-Control-Expose-Headers: ETag
Cache-Control: no-cache
ETag: "4rwIcYCe3QKuY5hmcaGxcqdCGrJ"
X-Content-Type-Options: nosniff
```

```json
{
  "produit": "Nimbus",
  "prod": {
    "release": "2026.12.1",
    "version": "2.2.0",
    "date": "2026-12-02",
    "notes": "",
    "maj": "2026-12-02T10:00:00.000Z",
    "composants": {
      "nimbus-api": "2.1.1",
      "nimbus-web": "2.2",
      "postgresql": "17.2"
    },
    "liste": [
      { "composant": "nimbus-api", "version": "2.1.1", "patchnote": "/api/patchnotes/nimbus-api/2.1.1" },
      { "composant": "nimbus-web", "version": "2.2", "patchnote": null },
      { "composant": "postgresql", "version": "17.2", "patchnote": null }
    ]
  }
}
```

| Champ | Type | Contenu |
| --- | --- | --- |
| `produit` | texte | Nom du produit (Paramètres). Toujours présent. |
| `prod` | objet ou `null` | La release en prod, ou `null` s'il n'y en a pas. |
| `prod.release` | texte | Numéro de release. |
| `prod.version` | texte | Version du produit. |
| `prod.date` | texte | Date de la release, `AAAA-MM-JJ`. |
| `prod.notes` | texte | Notes de la release (peut être vide). |
| `prod.maj` | texte ou `null` | Dernière modification (ISO 8601, UTC). |
| `prod.composants` | objet | `{ "<composant>": "<version>" }`, dans l'ordre de saisie. Accès direct : `prod.composants["postgresql"]`. |
| `prod.liste` | tableau | Les mêmes composants en lignes : d'abord ceux des composants par défaut (dans leur ordre), puis les autres. Pratique pour un tableau. |
| `prod.liste[].composant` | texte | Nom du composant. |
| `prod.liste[].version` | texte | Version du composant. |
| `prod.liste[].patchnote` | texte ou `null` | Chemin relatif de la patchnote de ce composant dans cette version, ou `null`. Le contenu n'est pas inclus. |

Les chemins de patchnote sont relatifs. Ajoutez devant l'adresse de ShipLog. Le serveur ne construit pas d'URL absolue : derrière un reverse proxy, il ne connaît pas son adresse publique de façon fiable.

Il n'y a pas de champ `statut` : c'est toujours la prod. Si des données importées à la main contiennent plusieurs releases en prod, l'API renvoie la plus récente (date, puis numéro).

### Aucune release en prod

```json
{ "produit": "Nimbus", "prod": null }
```

La réponse est un `200`, pas un `404`. « Pas de prod » est un état normal, et beaucoup d'outils de dashboard affichent une erreur sur un `404`. Testez `prod === null`.

## `GET /api/prod/composants/:composant`

Pour un dashboard qui n'affiche qu'une valeur. Encodez le nom du composant dans l'URL (`encodeURIComponent`).

```bash
curl -s https://shiplog.example.com/api/prod/composants/postgresql
```

```json
{
  "produit": "Nimbus",
  "release": "2026.12.1",
  "composant": "postgresql",
  "version": "17.2",
  "patchnote": null
}
```

Ici, `version` est la version du composant, pas celle du produit.

| Statut | Cas |
| --- | --- |
| `404` | Aucune release en prod (`"Aucune release en prod."`) |
| `404` | Composant absent de la release en prod |
| `400` | Nom de composant mal encodé |

Les erreurs sont en JSON : `{ "error": "…" }`, en français. Pour un dashboard tolérant, préférez `/api/prod` et lisez `prod.composants[...]`.

## CORS

Les routes `/api/prod…`, et elles seules, renvoient :

```http
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, HEAD, OPTIONS
Access-Control-Allow-Headers: If-None-Match
Access-Control-Expose-Headers: ETag
Access-Control-Max-Age: 86400
```

- Pas de `Access-Control-Allow-Credentials` : le cookie de session n'est jamais envoyé depuis un autre site. Ces routes ne renvoient que des données publiques.
- Les autres routes n'ont aucun en-tête CORS. Un site tiers ne peut ni lire leurs réponses, ni utiliser la session d'un utilisateur connecté.
- Un simple `fetch(url)` ne déclenche pas de préflight. Un en-tête ajouté à la main (par exemple `If-None-Match`) en déclenche un : réponse `204`, mise en cache 24 h.
- Les liens `patchnote` pointent vers `/api/patchnotes/…`, qui n'a pas CORS. Un dashboard dans un navigateur peut afficher le lien, mais pas lire le Markdown par `fetch` depuis un autre domaine. Un script côté serveur n'est pas concerné.

## Cache

- `Cache-Control: no-cache` : le client revalide à chaque utilisation. Une mise en prod est visible dès l'appel suivant.
- `ETag` : empreinte du corps JSON. Elle change dès que le contenu change.
- `If-None-Match` : si l'ETag correspond, réponse `304 Not Modified` sans corps.
- Pas de `Last-Modified` : aucune date unique ne résume le contenu de façon fiable.

Un navigateur gère tout cela seul avec `fetch(url)`. Les données sont en mémoire : interroger toutes les 10 à 60 secondes ne pose aucun problème.

## Exemples

### curl

```bash
# Everything
curl -s https://shiplog.example.com/api/prod

# Product version in production (with jq)
curl -s https://shiplog.example.com/api/prod | jq -r '.prod.version // "none"'

# One component's version
curl -s https://shiplog.example.com/api/prod | jq -r '.prod.composants["postgresql"]'
curl -s https://shiplog.example.com/api/prod/composants/postgresql | jq -r .version

# Component / version table
curl -s https://shiplog.example.com/api/prod | jq -r '.prod.liste[] | "\(.composant)\t\(.version)"'

# Conditional request: 304 if nothing changed
ETAG=$(curl -s -D - -o /dev/null https://shiplog.example.com/api/prod | awk -F': ' 'tolower($1)=="etag"{print $2}' | tr -d '\r')
curl -s -o /dev/null -w "%{http_code}\n" -H "If-None-Match: $ETAG" https://shiplog.example.com/api/prod
```

### JavaScript (`fetch`) dans une page de dashboard

Insérez toujours les valeurs comme texte (`textContent`), jamais en HTML : ce sont des données saisies par des humains.

```html
<div id="prod">Loading…</div>
<table id="components"></table>
<script>
const SHIPLOG = "https://shiplog.example.com";

async function refresh() {
  const res = await fetch(SHIPLOG + "/api/prod"); // the browser handles ETag / 304
  if (!res.ok) throw new Error("ShipLog unreachable (" + res.status + ")");
  const { produit, prod } = await res.json();
  const title = document.getElementById("prod");
  const table = document.getElementById("components");
  table.replaceChildren();
  if (!prod) { title.textContent = produit + ": no release in production"; return; }
  title.textContent = `${produit} ${prod.version} (release ${prod.release}, ${prod.date})`;
  for (const c of prod.liste) {
    const tr = table.insertRow();
    tr.insertCell().textContent = c.composant;
    const td = tr.insertCell();
    if (c.patchnote) {
      const a = document.createElement("a");
      a.href = SHIPLOG + c.patchnote; a.textContent = c.version; a.target = "_blank"; a.rel = "noopener";
      td.append(a);
    } else td.textContent = c.version;
  }
}
refresh().catch(e => { document.getElementById("prod").textContent = e.message; });
setInterval(() => refresh().catch(() => {}), 30000);
</script>
```

Le lien de patchnote ouvre le JSON brut. Pour la lire mise en forme, ouvrez ShipLog.

### PowerShell

```powershell
$shiplog = "https://shiplog.example.com"
$r = Invoke-RestMethod "$shiplog/api/prod"

if ($null -eq $r.prod) { "$($r.produit): no release in production" }
else {
  "$($r.produit) $($r.prod.version) - release $($r.prod.release) ($($r.prod.date))"
  $r.prod.liste | Format-Table composant, version, patchnote
  # One component (name with a hyphen: use quotes)
  $r.prod.composants.'nimbus-api'
}

# One component; 404 => exception
try { (Invoke-RestMethod "$shiplog/api/prod/composants/postgresql").version }
catch { "Not in production: $($_.Exception.Message)" }
```

Requête conditionnelle (PowerShell 7) :

```powershell
$rep  = Invoke-WebRequest "$shiplog/api/prod"
$etag = $rep.Headers.ETag[0]
$rep2 = Invoke-WebRequest "$shiplog/api/prod" -Headers @{ "If-None-Match" = $etag } -SkipHttpErrorCheck
$rep2.StatusCode   # 304 if nothing changed
```

### ThingsBoard : widget personnalisé

Créez un widget statique personnalisé (Bibliothèque de widgets, nouveau type de widget, « Static widget »). Il s'exécute dans le navigateur, d'où l'utilité de CORS.

Onglet **HTML** :

```html
<div class="sl-prod"><div class="sl-title">Loading…</div><table class="sl-comp"></table></div>
```

Onglet **JavaScript** :

```javascript
var SHIPLOG = "https://shiplog.example.com";
var timer;

self.onInit = function () {
  var root = self.ctx.$container[0];
  function update() {
    fetch(SHIPLOG + "/api/prod")
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (d) {
        var title = root.querySelector(".sl-title"), table = root.querySelector(".sl-comp");
        table.replaceChildren();
        if (!d.prod) { title.textContent = d.produit + ": no release in production"; return; }
        title.textContent = d.produit + " " + d.prod.version + " (release " + d.prod.release + ")";
        d.prod.liste.forEach(function (c) {
          var tr = table.insertRow();
          tr.insertCell().textContent = c.composant;
          tr.insertCell().textContent = c.version;
        });
      })
      .catch(function (e) { root.querySelector(".sl-title").textContent = "ShipLog unreachable: " + e.message; });
  }
  update();
  timer = setInterval(update, 60000);
};

self.onDestroy = function () { clearInterval(timer); };
```

Si ThingsBoard est en HTTPS, ShipLog doit l'être aussi, sinon le navigateur bloque l'appel. Une éventuelle CSP devant ThingsBoard doit autoriser l'adresse de ShipLog dans `connect-src`.

### Grafana

Avec le plugin **Infinity** :

1. Ajoutez une source de données Infinity. Autorisez l'URL de ShipLog dans ses réglages de sécurité.
2. Panneau **Table** : type `JSON`, source `URL`, URL `https://shiplog.example.com/api/prod`, méthode `GET`.
3. Sélecteur racine (« Rows / Root ») : `prod.liste`. Colonnes : `composant` et `version`.
4. Panneau **Stat** pour la version du produit : même URL, sélecteur racine `prod`, colonne `version`.

Infinity interroge l'URL depuis le serveur Grafana : CORS n'intervient pas, mais ce serveur doit pouvoir joindre ShipLog. Sans prod, le panneau affiche « No data ».

## Codes de retour

| Statut | Quand |
| --- | --- |
| `200` | `GET /api/prod` (toujours) ; composant trouvé |
| `204` | `OPTIONS` (préflight CORS) |
| `304` | `If-None-Match` correspond à l'ETag courant |
| `400` | Nom de composant mal encodé |
| `404` | Composant absent, pas de prod (route composant), sous-route inconnue |
| `405` | Méthode autre que `GET`, `HEAD`, `OPTIONS` |

## Pour les développeurs

Dans `server.js`, section « API publique de la prod » : `handleProd()`, `currentProd()`, `prodBody()`, `sendCached()` et la constante `CORS`. Tests : `test/prod-api.test.js`. Ajouter un champ est sans risque. En retirer ou en renommer un casse les dashboards qui l'utilisent.
