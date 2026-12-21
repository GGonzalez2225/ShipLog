# Product settings

[Français](fr/configuration.md)

The product name, its components, its environments, its appearance and the suggested numbering are settings. You change them in the **Settings** dialog. They are saved in `data/settings.json`.

## Change the settings

1. Log in with an administrator account.
2. In the entry form, click **Settings**.
3. Make your changes, then click **Save settings**.

Changes apply to everyone. Other open browsers pick them up within 30 seconds.

## Product

| Setting | Purpose | Constraints |
| --- | --- | --- |
| Product name | Shown everywhere: title, tab, production banner, "Nimbus version", messages, YAML key `version_<name>` | 1 to 60 characters |
| Default components | Pre-fill a new release when the history is empty. One per line, in display order. | 50 at most, 1 to 80 characters each, no duplicates |

You can always add other components in the form.

## Language

The interface is available in English and French. It follows the browser language. The **FR** / **EN** buttons at the top right change it, and the browser remembers the choice.

Notifications do not depend on the interface language, because they may go to customers. Choose theirs in **Settings**, **Language of sent messages**. The default is French.

## Appearance

| Setting | Purpose | Constraints |
| --- | --- | --- |
| Main color | Banner, buttons, production badge, links | `#rrggbb` |
| Logo | Shown left of the title | empty, `https://…` URL, site path `/…`, or uploaded image |

- Text on the main color switches to white or slate, whichever contrasts best.
- **Uploaded image**: PNG, JPEG or WebP, 200 KB at most. It is saved to `data/logo` as soon as it is uploaded. The type is detected from the file content. SVG is refused, because it can contain scripts.
- **https URL**: the content security policy (CSP) allows only that logo's origin. The preview of an external URL appears only after saving.
- The accent color and the fonts cannot be changed.

## Suggested numbering

These are suggestions only. No format is enforced on input: `1.2` or `4.3.1.9PE-2` are accepted.

### Release number

A template made of tokens and literal characters:

| Token | Replaced by |
| --- | --- |
| `{AAAA}` | current year (`2026`) |
| `{MM}` | current month, two digits (`12`) |
| `{N}` | counter: the highest N among releases that follow the same template, plus one. Required, exactly once. |
| `{ENV}` | suffix of the release's environment. At most once. |

Allowed literal characters: letters, digits, `.`, `_`, `+`, `-`. 60 characters in total.

With `{ENV}`, each environment has its own counter. Without `{ENV}`, they all share one.

Examples with the default template `{AAAA}.{MM}.{N}{ENV}` in December 2026:

| Environment | Suffix | Suggestion |
| --- | --- | --- |
| dev | `-dev` | `2026.12.3-dev` |
| staging | `-staging` | `2026.12.1-staging` |
| prod | (none) | `2026.12.2` |

Other templates: `R{AAAA}{MM}-{N}{ENV}` gives `R202612-4-dev`; `{N}{ENV}` gives `57-dev` (counter never resets).

### First product version

Suggested when the history is empty (for example `1.0.0`). After that, a new release takes the version of the previous one. Can be empty.

## Environments

| Field | Purpose | Constraints |
| --- | --- | --- |
| Identifier | Value stored in the release `statut`. Cannot change once created. | lowercase letters, digits, hyphens; starts with a letter; 30 characters at most; unique |
| Label | Displayed text (badges, lists, "Promote to …" button) | 1 to 40 characters, unique ignoring case |
| Suffix | Replaces `{ENV}` in the suggested number | letters, digits, `. _ + -`; 20 characters at most; can be empty; unique |

Rules:

- `dev` and `prod` are required. Their label can change (for example "Production").
- 2 to 10 environments. Others can be created, renamed, reordered and deleted freely.
- An environment used by at least one release cannot be deleted (error `409`). Change the status of those releases first, or delete them.
- The order of environments is the order of the status lists.
- The `retirée` status (former production, shown as "retired" in English) always exists. It is not configurable and counts as `prod` for comparisons.
- A release whose status is neither a configured environment nor `retirée` is refused.

For each environment, including custom ones:

- the suggested number has its own counter;
- changed components are highlighted against the previous release of the same environment;
- **Promote to prod** creates an identical `prod` release. The previous production release becomes `retirée`.

## File `data/settings.json`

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

- `logo` is `/api/logo?v=<timestamp>` after an image upload. The `v` parameter forces a reload.
- `langue` is the language of sent messages: `fr` or `en`. If it is missing, `fr` is used.
- `maj` is the last change date, set by the server.
- Unknown fields are ignored. Spaces around text are trimmed. The color is lowercased.
- If the file is unreadable or invalid at startup, the server refuses to start. It does not overwrite it.

## First start

If `data/settings.json` does not exist at startup:

1. it is copied from `seed/settings.json` (or from the folder set by `SEED_DIR`);
2. without a seed, generic settings are used: product "Mon produit", components `api`, `web`, `base-de-donnees`, environments `dev`, `staging`, `prod`.

`releases.json` follows the same rule with `seed/releases.json`.

To start with your own product, either:

- replace `seed/settings.json` (the Nimbus example) and `seed/releases.json` (empty) before the first start;
- point `SEED_DIR=/path/to/my-seed` to another folder. An empty folder gives a blank instance with the generic settings;
- start, then set everything in **Settings**.

## API

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/settings` | no | Current settings |
| PUT | `/api/settings` | administrator, JSON | Replace all settings. `base` is the `maj` of the settings you read; `409` if they changed since. `400` if invalid, `409` if an environment in use disappears, `413` above 20 KB. |
| GET | `/api/logo` | no | Uploaded image (`404` if none) |
| PUT | `/api/logo` | administrator, JSON | `{ "data": "<base64>", "base": "<maj>" }`: PNG, JPEG or WebP, 200 KB at most. Returns the settings. |
| DELETE | `/api/logo?base=<maj>` | administrator | Delete the image. Returns the settings. |

The image is served with its exact type, `X-Content-Type-Options: nosniff` and a CSP `default-src 'none'; sandbox`.

```bash
curl -s http://localhost:8080/api/settings     # add "base" to settings.json, with the value of "maj"
curl -s -c cj -H "Content-Type: application/json" -d '{"identifiant":"admin","password":"…"}' http://localhost:8080/api/login
curl -s -b cj -X PUT -H "Content-Type: application/json" -d @settings.json http://localhost:8080/api/settings
```

## For developers

- `server.js`: the `settings` variable holds the validated settings. `envIds()` returns environment identifiers, `envLabel(id)` their label. Validation is in `validSettings()`.
- `public/app.js`: the `S` variable holds the settings. `applySettings()` applies them to the page. `envLabel`, `nextNum`, `suggest` and `tplShape` handle labels and numbering.
- `public/i18n.js`: translations. The key is the French text. In the code, write the text in French inside `tr("…")`, then add the English to this file. `test/i18n.test.js` fails if a translation is missing.
- API errors follow the request's `Accept-Language` header. Without it, they are in French.
- The server injects the product name into `<title>` and the color into `<style id="theme">`. The title in `public/index.html` must therefore stay exactly `<title>Releases</title>`.
