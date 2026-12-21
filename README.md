<p align="center">
  <img src="docs/images/promo-en.png" alt="ShipLog: know exactly what's running in production. Screenshot of the interface showing the release in production and the history by environment." width="100%">
</p>

<p align="center"><sub>Demo data (<code>npm run demo</code>) for a fictional product, Nimbus. The interface is in French.</sub></p>

# ShipLog

**Know exactly what's running in production.**

[Français](README.fr.md)

ShipLog tracks the releases of a product made of several components, each with its own version. For every release, it records the product version, the date, the environment and the exact version of each component. Anyone can read it; editing requires a password.

Everything is configurable: product name, components, environments, color, logo and release numbering.

## Features

- **Production banner**: the components running in production, always at the top.
- **History** by environment, with changed components highlighted.
- **Promote to production** in two clicks. The previous production release is retired automatically.
- **Patch notes** in Markdown, per component and version.
- **Suggested release numbers** from a configurable template (`2026.12.2`, `2026.12.3-dev`). No format is enforced.
- **Public JSON API** of the production release, for dashboards (Grafana, ThingsBoard…).
- **Notifications** when a release goes to production: email, webhook, Teams, Slack. Always confirmed before sending.
- **Edit log**: every change is recorded, with its author.
- **Personal accounts** with two roles: editor and administrator.
- **Edit conflicts detected**: two people cannot overwrite each other's changes without knowing.
- **English and French** interface.
- **Zero npm dependencies**, strict CSP, signed sessions, brute-force protection.

## Key concepts

| Concept | Meaning | Example |
| --- | --- | --- |
| Product version | Functional version, set by hand | `2.2.0` |
| Release | A frozen list of components and their versions. Create one each time a component changes. | `2026.12.1`, `2026.12.4-dev` |
| Status | A configured environment (`dev`, `staging`, `prod` by default) or `retirée` (shown as "retired": former production) | one release in `prod` at a time |
| Patch note | Markdown notes for one component in one version | `nimbus-api` `2.1.1` |

A component can change (new release) without changing the product version.

## Quick start

### Docker Compose

```bash
cp .env.example .env        # set ADMIN_PASSWORD and SESSION_SECRET
docker compose up -d --build
```

Open http://localhost:8080 and log in as `admin` with your `ADMIN_PASSWORD`. Change the port with `HOST_PORT` in `.env`.

Generate a `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Prebuilt image

Each version is published on GitHub Container Registry, for `amd64` and `arm64`. No need to clone the repository: create a `.env` file from [.env.example](.env.example), then run:

```bash
docker run -d --name shiplog --restart unless-stopped \
  -p 8080:3000 --env-file .env -v shiplog-data:/app/data \
  ghcr.io/ggonzalez2225/shiplog:1.1.0
```

### Without Docker

Requires Node.js 20 or later. Nothing to install.

```bash
ADMIN_PASSWORD=my-password node server.js                # Linux / macOS
$env:ADMIN_PASSWORD="my-password"; node server.js        # PowerShell
```

The app listens on http://localhost:3000. The username is `admin`.

### Demo

```bash
npm run demo -- --lang en
```

Starts ShipLog on http://localhost:3001 with fictional data (product Nimbus, a custom `uat` environment, releases, patch notes, notification lists). Accounts: `admin` (administrator) and `alice` (editor), password `demo`. The data is regenerated on each run in `demo-data/`. Your real data (`data/`) is never touched.

Options: `node scripts/demo.js --no-start` (generate only), `--out <folder>`, `--port <port>`. Without `--lang en`, the data is in French. Set `DEMO_PASSWORD` to change the password.

## Configuration

### Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Creates the `admin` account on first start, then no longer used (see [Accounts](#accounts)). Without it or any account: read-only. | required with Compose |
| `SESSION_SECRET` | Key used to sign sessions | random at each start |
| `SESSION_HOURS` | Session lifetime in hours | `12` |
| `COOKIE_SECURE` | `true` when served over HTTPS | `false` |
| `TRUST_PROXY` | `true` behind a single trusted reverse proxy (see [Security](#security)) | `false` |
| `HOST_PORT` | Port on the host (Compose) | `8080` |
| `DATA_DIR` | Data folder | `/app/data` in the image |
| `SEED_DIR` | Initial data folder, copied on first start | `seed/` |
| `PUBLIC_URL` | Public address of the app, used for links in notifications | empty |
| `SMTP_*` | Email settings for notifications. Empty `SMTP_HOST`: email disabled. | empty |

SMTP details: [docs/notifications.md](docs/notifications.md#email-smtp).

### Product settings

Once logged in, click **Settings** in the entry form. You can set:

- the product name and default components;
- the main color and the logo;
- the release number template and the first product version;
- the environments (`dev` and `prod` are required);
- the language of notifications.

Details: [docs/configuration.md](docs/configuration.md).

The `seed/` folder holds the initial settings (the Nimbus example) and an empty release list, copied on first start. Replace them with your own before the first start, point `SEED_DIR` to another folder, or change everything later in **Settings**.

### Language

The interface is available in English and French. It follows the browser language. The **FR** / **EN** buttons at the top right change it, and the browser remembers the choice.

Notifications do not depend on the interface language, because they may go to customers. Choose theirs in **Settings**, **Language of sent messages**. The default is French.

## Accounts

Anyone who can reach ShipLog can read it. You need an account to make changes.

| | Editor | Administrator |
| --- | --- | --- |
| Releases, patch notes, edit log | yes | yes |
| Send notifications | yes, without seeing full addresses | yes |
| Settings, recipient lists, accounts | no | yes |

On first start, ShipLog creates the `admin` account with the password in `ADMIN_PASSWORD`. Changing this variable later has no effect.

1. Log in as `admin` and click **Accounts**.
2. Create one account per person, with a password of at least 10 characters.
3. Each person can then click **Change my password**.

When someone leaves, clear **Active account**. Their access stops immediately. Accounts are not deleted, so a username always refers to the same person in the edit log.

If no administrator can log in any more, reset the `admin` account with the current value of `ADMIN_PASSWORD`:

```bash
docker compose stop
docker compose run --rm shiplog node server.js reset-admin
docker compose up -d
```

## Notifications

When a release goes to production, ShipLog offers to notify recipient lists.

1. Log in and click **Notifications** to create lists (for example "Internal team", "Customers").
2. Add recipients: email address, webhook URL, Teams URL or Slack URL. **Test** sends a test message.
3. Promote a release. A dialog opens: select lists, review the preview, confirm. Or click **Don't notify anyone**.
4. The result is shown for each recipient. The **Notify…** button on the production release lets you send again.

Each email address gets its own email, so no customer sees the others.

Details, Teams and Slack setup, payloads, troubleshooting: [docs/notifications.md](docs/notifications.md).

## Edit log

Once signed in, click **Edit log** in the form to see every change made in ShipLog. The **Edit log** button on a release shows its changes only.

ShipLog records creations, edits, deletions, and production releases retired by a new one, with the person who made the change. Entries older than the accounts have no author. A deleted release keeps its full content in the log.

It also records changes to patch notes, settings, recipient lists and accounts. These entries are summaries: they never contain addresses, webhook URLs or passwords, and patch note text is not copied. Only administrators see changes to accounts.

The window shows the latest 200 entries; the file keeps them all.

If someone changes a release, a patch note, the settings, a recipient list or an account while you are editing it, ShipLog refuses to save and says who changed it. Your input is kept. You can then replace the current version or start again from it.

## Production API

`GET /api/prod` returns the release in production as JSON. It is public, read-only, with open CORS and ETag caching.

```bash
curl -s http://localhost:8080/api/prod
```

Format, CORS, caching and integration examples (curl, `fetch`, PowerShell, ThingsBoard, Grafana): [docs/prod-api.md](docs/prod-api.md).

## Data and backup

Data is stored as JSON files in `DATA_DIR`, in the Docker volume `shiplog-data`:

| File | Content |
| --- | --- |
| `releases.json` | Releases |
| `patchnotes.json` | Patch notes |
| `settings.json` | Product settings |
| `comptes.json` | Accounts. Passwords are hashed (scrypt), never stored in clear text. |
| `notifications.json` | Recipient lists and send history. Contains customer addresses and secret URLs: protect it. |
| `journal.jsonl` | Edit log, one JSON object per line. Keeps the content of deleted releases. |
| `logo` | Uploaded logo, if any |

Files are written atomically. This is enough for a few hundred releases and a small team.

Backup:

```bash
docker compose cp shiplog:/app/data ./backup
```

The `./backup` folder must not exist yet. It contains customer addresses and secret URLs: protect it.

Restore:

```bash
docker compose cp ./backup/. shiplog:/app/data
docker compose restart
```

## Security

Read this before exposing the service.

- **Use HTTPS outside a local network.** Without it, passwords travel in clear text. Put the service behind a reverse proxy (Traefik, Nginx, Caddy, a cloud load balancer) and set `COOKIE_SECURE=true`.
- **One account per person.** Do not share accounts, or the edit log loses its meaning. Disabling an account or changing its password ends its open sessions immediately. Names of authors are only visible to logged-in people.
- **Brute-force protection.** 5 failed logins on an account from one IP block that IP for this account for 15 minutes. 20 failures from one IP, all accounts included, block it completely. Behind a proxy, every request seems to come from the proxy: set `TRUST_PROXY=true`. Do not set it if the service port can also be reached without the proxy, or anyone could fake their IP with `X-Forwarded-For`.

## API

ShipLog has two public routes. Neither needs authentication.

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Health check: `{"ok": true}` |
| GET | `/api/prod` | Everything about the release in production, as JSON. Open CORS, `ETag` caching. See [docs/prod-api.md](docs/prod-api.md) |


## Project layout

```
server.js          Node.js HTTP server (API and static files)
lib/               Accounts, edit log, and notifications (SMTP client, webhooks, routes)
public/            Interface in plain HTML, CSS and JavaScript
seed/              Initial settings and releases, copied on first start
docs/              Detailed documentation (English, French in docs/fr/)
scripts/demo.js    Demo data
test/              Tests (node:test)
```

Run the tests with `npm test`.

## License

[MIT](LICENSE)
