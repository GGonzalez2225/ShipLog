# Production API

[Français](fr/prod-api.md)

ShipLog exposes the release in production as JSON. You can show it in a dashboard (Grafana, ThingsBoard, a team page), a script or another tool.

- **Public**: no authentication.
- **Open CORS**: a page hosted on another domain can call it from the browser.
- **Read-only.**
- **HTTP caching**: `ETag` and `304` responses.

In the interface, the production banner ("En production") offers the **API JSON de la prod** link and a **Copier l'URL** (copy URL) button.

In the examples, `https://shiplog.example.com` is the ShipLog address. Locally: `http://localhost:8080` with Docker Compose, `http://localhost:3000` without Docker, `http://localhost:3001` with `npm run demo`.

## Routes

| Method | Route | Purpose |
| --- | --- | --- |
| GET, HEAD | `/api/prod` | The release in production and its components. Always `200`. |
| GET, HEAD | `/api/prod/composants/:composant` | One component of the production release. `404` if there is no production release or the component is missing. |
| OPTIONS | `/api/prod`, `/api/prod/…` | CORS preflight: `204`. |
| others | `/api/prod`, `/api/prod/…` | `405` (`Allow: GET, HEAD, OPTIONS`). |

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

| Field | Type | Content |
| --- | --- | --- |
| `produit` | string | Product name (settings). Always present. |
| `prod` | object or `null` | The release in production, or `null` if there is none. |
| `prod.release` | string | Release number. |
| `prod.version` | string | Product version. |
| `prod.date` | string | Release date, `YYYY-MM-DD`. |
| `prod.notes` | string | Release notes (can be empty). |
| `prod.maj` | string or `null` | Last change (ISO 8601, UTC). |
| `prod.composants` | object | `{ "<component>": "<version>" }`, in input order. Direct access: `prod.composants["postgresql"]`. |
| `prod.liste` | array | The same components as rows: default components first (in their order), then the others. Handy for a table. |
| `prod.liste[].composant` | string | Component name. |
| `prod.liste[].version` | string | Component version. |
| `prod.liste[].patchnote` | string or `null` | Relative path of the patch note for this component and version, or `null`. The content is not included. |

Patch note paths are relative. Prefix them with the ShipLog address. The server does not build absolute URLs: behind a reverse proxy, it cannot reliably know its public address.

There is no `statut` field: it is always production. If hand-imported data contains several production releases, the API returns the most recent one (date, then number).

### No release in production

```json
{ "produit": "Nimbus", "prod": null }
```

The response is `200`, not `404`. "No production release" is a normal state, and many dashboard tools show an error on a `404`. Test for `prod === null`.

## `GET /api/prod/composants/:composant`

For a dashboard that shows a single value. Encode the component name in the URL (`encodeURIComponent`).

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

Here, `version` is the component version, not the product version.

| Status | Case |
| --- | --- |
| `404` | No release in production (`"Aucune release en prod."`) |
| `404` | Component not in the production release |
| `400` | Badly encoded component name |

Errors are JSON: `{ "error": "…" }`, in French. For a tolerant dashboard, prefer `/api/prod` and read `prod.composants[...]`.

## CORS

The `/api/prod…` routes, and only those, return:

```http
Access-Control-Allow-Origin: *
Access-Control-Allow-Methods: GET, HEAD, OPTIONS
Access-Control-Allow-Headers: If-None-Match
Access-Control-Expose-Headers: ETag
Access-Control-Max-Age: 86400
```

- No `Access-Control-Allow-Credentials`: the session cookie is never sent from another site. These routes only return public data.
- Other routes have no CORS headers. A third-party site can neither read their responses nor use a logged-in user's session.
- A plain `fetch(url)` triggers no preflight. A header added by hand (for example `If-None-Match`) does: the response is `204`, cached for 24 hours.
- `patchnote` links point to `/api/patchnotes/…`, which has no CORS. A dashboard in a browser can show the link, but cannot read the Markdown with `fetch` from another domain. Server-side scripts are not affected.

## Caching

- `Cache-Control: no-cache`: the client revalidates on each use. A promotion is visible on the next call.
- `ETag`: a hash of the JSON body. It changes as soon as the content changes.
- `If-None-Match`: if the ETag matches, the response is `304 Not Modified` with no body.
- No `Last-Modified`: no single date reliably sums up the content.

A browser handles all this on its own with `fetch(url)`. Data is held in memory: polling every 10 to 60 seconds is fine.

## Examples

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

### JavaScript (`fetch`) in a dashboard page

Always insert values as text (`textContent`), never as HTML: this data is typed by humans.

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

The patch note link opens the raw JSON. To read it formatted, open ShipLog.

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

Conditional request (PowerShell 7):

```powershell
$rep  = Invoke-WebRequest "$shiplog/api/prod"
$etag = $rep.Headers.ETag[0]
$rep2 = Invoke-WebRequest "$shiplog/api/prod" -Headers @{ "If-None-Match" = $etag } -SkipHttpErrorCheck
$rep2.StatusCode   # 304 if nothing changed
```

### ThingsBoard: custom widget

Create a custom static widget (Widgets library, new widget type, "Static widget"). It runs in the browser, which is why CORS matters.

**HTML** tab:

```html
<div class="sl-prod"><div class="sl-title">Loading…</div><table class="sl-comp"></table></div>
```

**JavaScript** tab:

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

If ThingsBoard uses HTTPS, ShipLog must too, or the browser blocks the call. A CSP in front of ThingsBoard must allow the ShipLog address in `connect-src`.

### Grafana

With the **Infinity** plugin:

1. Add an Infinity data source. Allow the ShipLog URL in its security settings.
2. **Table** panel: type `JSON`, source `URL`, URL `https://shiplog.example.com/api/prod`, method `GET`.
3. Root selector ("Rows / Root"): `prod.liste`. Columns: `composant` and `version`.
4. **Stat** panel for the product version: same URL, root selector `prod`, column `version`.

Infinity queries the URL from the Grafana server: CORS does not apply, but that server must be able to reach ShipLog. Without a production release, the panel shows "No data".

## Status codes

| Status | When |
| --- | --- |
| `200` | `GET /api/prod` (always); component found |
| `204` | `OPTIONS` (CORS preflight) |
| `304` | `If-None-Match` matches the current ETag |
| `400` | Badly encoded component name |
| `404` | Component missing, no production release (component route), unknown sub-route |
| `405` | Method other than `GET`, `HEAD`, `OPTIONS` |

## For developers

In `server.js`, section "API publique de la prod": `handleProd()`, `currentProd()`, `prodBody()`, `sendCached()` and the `CORS` constant. Tests: `test/prod-api.test.js`. Adding a field is safe. Removing or renaming one breaks the dashboards that use it.
