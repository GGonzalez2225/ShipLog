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
- **Zero npm dependencies**, strict CSP, signed sessions, brute-force protection.

## Key concepts

| Concept | Meaning | Example |
| --- | --- | --- |
| Product version | Functional version, set by hand | `2.2.0` |
| Release | A frozen list of components and their versions. Create one each time a component changes. | `2026.12.1`, `2026.12.4-dev` |
| Status | A configured environment (`dev`, `staging`, `prod` by default) or `retirée` (former production) | one release in `prod` at a time |
| Patch note | Markdown notes for one component in one version | `nimbus-api` `2.1.1` |

A component can change (new release) without changing the product version.

## Quick start

### Docker Compose

```bash
cp .env.example .env        # set ADMIN_PASSWORD and SESSION_SECRET
docker compose up -d --build
```

Open http://localhost:8080. Change the port with `HOST_PORT` in `.env`.

Generate a `SESSION_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Without Docker

Requires Node.js 20 or later. Nothing to install.

```bash
ADMIN_PASSWORD=my-password node server.js                # Linux / macOS
$env:ADMIN_PASSWORD="my-password"; node server.js        # PowerShell
```

The app listens on http://localhost:3000.

### Demo

```bash
npm run demo
```

Starts ShipLog on http://localhost:3001 with fictional data (product Nimbus, a custom `recette` environment, releases, patch notes, notification lists). Password: `demo`. The data is regenerated on each run in `demo-data/`. Your real data (`data/`) is never touched.

Options: `node scripts/demo.js --no-start` (generate only), `--out <folder>`, `--port <port>`. Set `DEMO_PASSWORD` to change the password.

## Configuration

### Environment variables

| Variable | Purpose | Default |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Password for editing. Empty: read-only. | required with Compose |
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

Once logged in, click **Paramètres** (Settings) in the entry form. You can set:

- the product name and default components;
- the main color and the logo;
- the release number template and the first product version;
- the environments (`dev` and `prod` are required).

Details: [docs/configuration.md](docs/configuration.md).

The `seed/` folder holds the initial settings (the Nimbus example) and an empty release list, copied on first start. Replace them with your own before the first start, point `SEED_DIR` to another folder, or change everything later in **Paramètres**.

## Notifications

When a release goes to production, ShipLog offers to notify recipient lists.

1. Log in and click **Notifications** to create lists (for example "Internal team", "Customers").
2. Add recipients: email address, webhook URL, Teams URL or Slack URL. **Tester** sends a test message.
3. Promote a release. A dialog opens: select lists, review the preview, confirm. Or click **Ne notifier personne** (notify no one).
4. The result is shown for each recipient. The **Notifier…** button on the production release lets you send again.

Each email address gets its own email, so no customer sees the others.

Details, Teams and Slack setup, payloads, troubleshooting: [docs/notifications.md](docs/notifications.md).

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
| `notifications.json` | Recipient lists and send history. Contains customer addresses and secret URLs: protect it. |
| `logo` | Uploaded logo, if any |

Files are written atomically. This is enough for a few hundred releases and a small team.

Backup:

```bash
docker compose cp shiplog:/app/data/releases.json ./backup-releases.json
docker compose cp shiplog:/app/data/patchnotes.json ./backup-patchnotes.json
docker compose cp shiplog:/app/data/settings.json ./backup-settings.json
docker compose cp shiplog:/app/data/notifications.json ./backup-notifications.json
```

Restore: copy the file back to the same path in the container, then run `docker compose restart`.

## Upgrading from suivi-release

ShipLog was previously named suivi-release. The new version stores its data in a new Docker volume, `shiplog-data`. Copy your data into it before the first start, otherwise ShipLog starts empty.

1. Stop the old version, from its folder:

   ```bash
   docker compose down
   ```

2. Find the old volume. Its name ends with `releases-data`, for example `suivirelease_releases-data`:

   ```bash
   docker volume ls --filter name=releases-data
   ```

3. Get the new version, then create the container and its volume without starting it:

   ```bash
   git pull
   docker compose build
   docker compose create
   ```

4. Copy the data from the old volume to the new one (replace `OLD_VOLUME`):

   ```bash
   docker run --rm -v OLD_VOLUME:/from:ro -v shiplog-data:/to alpine cp -a /from/. /to/
   ```

   In Git Bash on Windows, run `export MSYS_NO_PATHCONV=1` first, otherwise the paths `/from` and `/to` are rewritten.

5. Start ShipLog and check that your releases are there:

   ```bash
   docker compose up -d
   ```

The session cookie has a new name: everyone has to log in again once.

Keep the old volume until you have checked everything. Then you can remove it with `docker volume rm OLD_VOLUME`, and remove the old image with `docker image rm suivi-release:1.0.0`.

## Security

Read this before exposing the service.

- **Use HTTPS outside a local network.** Without it, the password travels in clear text. Put the service behind a reverse proxy (Traefik, Nginx, Caddy, a cloud load balancer) and set `COOKIE_SECURE=true`.
- **One shared password.** ShipLog does not record who changed what. Change the password when someone leaves the team: after a restart, all open sessions are invalidated.
- **Brute-force protection.** 5 failed logins from one IP block that IP for 15 minutes. Behind a proxy, every request seems to come from the proxy: set `TRUST_PROXY=true`. Do not set it if the service port can also be reached without the proxy, or anyone could fake their IP with `X-Forwarded-For`.

## API

| Method | Route | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/releases` | no | List releases |
| PUT | `/api/releases/:release` | yes | Create (`create: true`) or update a release |
| DELETE | `/api/releases/:release` | yes | Delete a release |
| GET | `/api/prod` | no, CORS | Release in production. See [docs/prod-api.md](docs/prod-api.md) |
| GET | `/api/prod/composants/:composant` | no, CORS | One component of the production release |
| GET | `/api/patchnotes` | no | Patch note index `[{ composant, version, maj }]` |
| GET | `/api/patchnotes/:composant/:version` | no | One patch note `{ composant, version, markdown, maj }` |
| PUT | `/api/patchnotes/:composant/:version` | yes | `{ markdown }`: create or replace (200 KB max) |
| DELETE | `/api/patchnotes/:composant/:version` | yes | Delete a patch note |
| GET | `/api/settings` | no | Product settings |
| PUT | `/api/settings` | yes | Replace settings. See [docs/configuration.md](docs/configuration.md) |
| GET, PUT, DELETE | `/api/logo` | PUT, DELETE | Uploaded logo |
| GET, POST, PUT, DELETE | `/api/notifications…` | yes | Notifications. See [docs/notifications.md](docs/notifications.md) |
| GET | `/api/me` | no | `{ authenticated, writable }` |
| POST | `/api/login` | no | `{ password }` → session cookie |
| POST | `/api/logout` | no | Clear the session cookie |
| GET | `/api/health` | no | Health check |

Writes (PUT, POST) require a session and `Content-Type: application/json`. A release status must be a configured environment or `retirée`. Only `/api/prod…` routes send CORS headers.

## Project layout

```
server.js          Node.js HTTP server (API and static files)
lib/               Notifications: SMTP client, webhooks, /api/notifications routes
public/            Interface in plain HTML, CSS and JavaScript
seed/              Initial settings and releases, copied on first start
docs/              Detailed documentation (English, French in docs/fr/)
scripts/demo.js    Demo data
test/              Tests (node:test)
```

Run the tests with `npm test`.
