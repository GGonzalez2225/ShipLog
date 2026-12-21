# Production notifications

[Français](fr/notifications.md)

When a release goes to production, ShipLog can notify recipient lists:

- email addresses;
- generic webhooks (JSON POST);
- Microsoft Teams channels;
- Slack channels.

Nothing is sent automatically. A logged-in person picks the lists, reviews the message and confirms.

## Contents

1. [Usage](#usage)
2. [Recipient lists](#recipient-lists)
3. [Message content](#message-content)
4. [Email (SMTP)](#email-smtp)
5. [Create a Teams webhook](#create-a-teams-webhook)
6. [Create a Slack webhook](#create-a-slack-webhook)
7. [Generic webhook](#generic-webhook)
8. [API and data file](#api-and-data-file)
9. [Security and limits](#security-and-limits)
10. [Troubleshooting](#troubleshooting)

## Usage

```
Promote ──► new release in production ──► "Announce the production release" dialog
                                            ├─ select the lists to notify
                                            ├─ review the preview (text or HTML email)
                                            ├─ "Send", then "Confirm sending (N recipients)"
                                            │     └─► result for each recipient
                                            └─ "Don't notify anyone": nothing is sent
```

The dialog opens in three cases:

- after **Promote to prod**;
- after saving a release with the prod status in the form;
- with the **Notify…** button of the production release, for example to send again after a failure.

In the first two cases, it opens only if at least one list exists.

Only the release in production can be notified. A former production release (status `retirée`) cannot.

Steps:

1. Select one or more lists.
2. Review the subject and message. The **HTML email** tab shows the email as it will be received.
3. Click **Send**, then **Confirm sending** within 3 seconds.
4. Read the result: sent or failed, with details (SMTP server response, HTTP code or error).

Only one send can run at a time on the server.

## Recipient lists

Once logged in, the **Notifications** button opens the recipient lists. Only an administrator can see the addresses, create or change a list, and send a test. An editor sees the name of each list and the number of recipients.

A list has:

- a unique name of 60 characters at most, for example "Internal team" or "Customers";
- up to 200 recipients.

You can create up to 50 lists.

Each recipient has a type, a value and an optional label:

| Type | Value | Label |
| --- | --- | --- |
| Email | an address, lowercased | display name in the `To:` header |
| Webhook | `https://` URL that receives a JSON POST | reminder in the interface |
| Teams | `https://` URL of the Teams workflow | reminder in the interface |
| Slack | `https://hooks.slack.com/…` URL | reminder in the interface |

Good to know:

- **Test** sends a test message to that recipient only. The subject starts with `[Test]`. Tests are not counted in the history.
- Webhook URLs are secrets: anyone who knows one can post to the channel. Once saved, they are masked and cannot be edited. To change one, remove the line and add a new one.
- Someone in two selected lists gets only one message.
- **Recent sends** shows the history: date, author, release, lists, number of successes and failures.

## Message content

The message may go to customers. It therefore contains no internal information: no release notes, no dev or staging releases.

It contains:

- the product name and version;
- the release number and date;
- the components and their versions;
- changes since the previous production release: "updated, previously 2.1.0", "new", "removed";
- patch notes of new or changed components, 20,000 characters at most per component;
- a link to ShipLog if `PUBLIC_URL` is set.

The previous production release is the last `prod` or `retirée` release before this one, in history order.

If there is no previous production release, nothing is marked as changed and all available patch notes are included.

Messages are in English or French, depending on **Settings**, **Language of sent messages** (French by default). The language of the person who sends does not matter. Patch notes are sent as they were written.

### Example

```
Subject: Released to production: Nimbus 2.2.0 (release 2026.12.1)

Nimbus 2.2.0 is in production

Nimbus 2.2.0 was released to production on 2 Dec 2026 (release 2026.12.1).

Components (* = changed since the previous production release):
  * nimbus-api 2.1.1 (updated, previously 2.1.0)
    nimbus-web 2.2
  * nimbus-worker 1.6 (updated, previously 1.5.1)
    nimbus-mobile 3.2.0
    postgresql 17.2

----- Release notes: nimbus-api 2.1.1 -----

# Nimbus API 2.1.1

## New
- Paginated readings

Releases online: https://shiplog.example.com

--
Automatic message, please do not reply.
```

The HTML email contains the same information. Changed lines are highlighted. Patch notes are rendered by `public/markdown.js`, the same renderer as the interface.

### One email per recipient

Each address gets its own email, with only its own address in `To:`. No blind copy (Bcc). This way:

- no customer sees the others' addresses;
- an email addressed by name passes spam filters more easily;
- the result is known for each address. A refused address does not block the others.

All emails go out over a single SMTP connection.

## Email (SMTP)

ShipLog includes its own SMTP client. It needs no library.

Configuration is done only through environment variables (the `.env` file with Docker Compose). It is never written to `data/` nor returned by the API.

Without `SMTP_HOST`, email is disabled. Webhooks, Teams and Slack still work.

| Variable | Purpose | Default |
| --- | --- | --- |
| `SMTP_HOST` | SMTP server. Empty: email disabled. | empty |
| `SMTP_PORT` | Port | `587` |
| `SMTP_SECURE` | `true`: TLS from the start (port 465). `false`: STARTTLS. | `true` if port 465 |
| `SMTP_REQUIRE_TLS` | Require STARTTLS. Without STARTTLS, nothing is sent. `false` only for an internal relay without TLS. | `true` |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | Check the server certificate. `false` only for an internal relay with a self-signed certificate. | `true` |
| `SMTP_USER` | Username. Empty: no authentication. | empty |
| `SMTP_PASSWORD` | Password | empty |
| `SMTP_AUTH_METHOD` | `PLAIN` or `LOGIN`. Empty: automatic. | empty |
| `SMTP_FROM` | Sender address. Required with `SMTP_HOST`. | — |
| `SMTP_FROM_NAME` | Sender display name | empty |
| `SMTP_REPLY_TO` | Reply-to address | empty |
| `SMTP_EHLO_NAME` | Name sent to the server (`EHLO`) | host name |
| `SMTP_TIMEOUT_MS` | Timeout per step, in milliseconds | `15000` |
| `PUBLIC_URL` | Public address of ShipLog, for the link in messages | empty (no link) |

If the configuration is inconsistent, the server logs it at startup (`[warn] Configuration SMTP ignorée : …`) and email stays disabled.

### Examples

These are starting points. Check your provider's documentation.

**Microsoft 365**: `smtp.office365.com`, port 587. SMTP AUTH must be allowed for the sending mailbox. It is often disabled by default.

```env
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_USER=shiplog@company.example
SMTP_PASSWORD=...
SMTP_FROM=shiplog@company.example
SMTP_FROM_NAME=ShipLog
```

**Gmail / Google Workspace**: `smtp.gmail.com`, port 465 or 587. With 2-step verification, use an app password.

```env
SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=shiplog@company.example
SMTP_PASSWORD=app-password
SMTP_FROM=shiplog@company.example
```

**OVHcloud**: the server is shown in the customer area (for example `ssl0.ovh.net`). Port 465 or 587. The username is the full email address.

```env
SMTP_HOST=ssl0.ovh.net
SMTP_PORT=465
SMTP_USER=shiplog@company.example
SMTP_PASSWORD=...
SMTP_FROM=shiplog@company.example
```

**Internal SMTP relay**: often without authentication, on port 25 or 587.

```env
SMTP_HOST=relay.internal.example
SMTP_PORT=25
SMTP_FROM=shiplog@company.example
# Only if the relay has no STARTTLS or uses a self-signed certificate:
# SMTP_REQUIRE_TLS=false
# SMTP_TLS_REJECT_UNAUTHORIZED=false
```

For emails to reach customers, the `SMTP_FROM` domain must authorize your SMTP server (SPF, DKIM, DMARC).

### Technical details

The client (`lib/smtp.js`) handles:

- implicit TLS (465) or STARTTLS (587);
- AUTH PLAIN and AUTH LOGIN;
- one `MAIL FROM` / `RCPT TO` / `DATA` transaction per recipient, with `RSET` after a refusal;
- multi-line responses and timeouts;
- dot-stuffing (a line starting with a dot);
- a `multipart/alternative` text + HTML message in UTF-8 (quoted-printable);
- encoded `Subject` and names (RFC 2047), `Date`, `Message-ID` and `Auto-Submitted: auto-generated` (no replies from auto-responders).

## Create a Teams webhook

Teams receives an Adaptive Card. Use the **Workflows** app:

1. In Teams, open the channel, **…** menu, then **Workflows**.
2. Choose the template "Post to a channel when a webhook request is received".
3. Name the workflow, choose the team and channel, confirm.
4. Copy the URL shown.
5. In ShipLog: **Notifications**, list, type **Teams**, paste the URL, then **Test**.

An "Incoming Webhook" connector URL (`https://….webhook.office.com/…`) also works.

Payload sent (abridged):

```json
{
  "type": "message",
  "attachments": [{
    "contentType": "application/vnd.microsoft.card.adaptive",
    "contentUrl": null,
    "content": {
      "type": "AdaptiveCard", "version": "1.4",
      "body": [
        { "type": "TextBlock", "text": "Nimbus 2.2.0 is in production", "weight": "Bolder", "size": "Large", "wrap": true },
        { "type": "FactSet", "facts": [{ "title": "nimbus-api", "value": "2.1.1 (previously 2.1.0)" }] }
      ],
      "actions": [{ "type": "Action.OpenUrl", "title": "View releases online", "url": "https://shiplog.example.com" }]
    }
  }]
}
```

Patch notes are included as an excerpt (1,500 characters per component).

## Create a Slack webhook

1. On https://api.slack.com/apps, click **Create New App**, then *From scratch*.
2. Open **Incoming Webhooks** and turn them on.
3. Click **Add New Webhook to Workspace** and choose the channel.
4. Copy the `https://hooks.slack.com/services/…` URL.
5. In ShipLog: type **Slack**, paste the URL, then **Test**.

Payload sent (abridged):

```json
{
  "text": "Released to production: Nimbus 2.2.0 (release 2026.12.1)",
  "blocks": [
    { "type": "header", "text": { "type": "plain_text", "text": "Nimbus 2.2.0 is in production" } },
    { "type": "section", "text": { "type": "mrkdwn", "text": "*Components*\n• *nimbus-api* `2.1.1` (previously `2.1.0`)\n• nimbus-web `2.2`" } },
    { "type": "context", "elements": [{ "type": "mrkdwn", "text": "<https://shiplog.example.com|View releases online>" }] }
  ]
}
```

`text` is used as the summary in Slack notifications. Patch notes are included as an excerpt (3,000 characters per component).

## Generic webhook

To connect another tool (n8n, Zapier, Power Automate, your own script).

- Method `POST`, header `Content-Type: application/json; charset=utf-8`.
- A 2xx response counts as a success.
- Redirects are not followed.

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
  "sujet": "Released to production: Nimbus 2.2.0 (release 2026.12.1)",
  "texte": "Nimbus 2.2.0 is in production\n\n…"
}
```

- `evenement` is `"test"` for a test message.
- `changement` is `modifie` (changed), `nouveau` (new) or `inchange` (unchanged).
- Field names and these values are the same in every language. Only `sujet` and `texte` are translated.
- `url` is `null` without `PUBLIC_URL`.

The request is not signed. Keep the URL secret and do not trigger anything irreversible on receipt alone.

## API and data file

All routes require a session (otherwise 401). The `listes` and `tester` routes require an administrator (otherwise 403). For an editor, lists come without addresses or labels, and email addresses in results are masked. `POST` and `PUT` require `Content-Type: application/json` (otherwise 415).

| Method | Route | Purpose |
| --- | --- | --- |
| GET | `/api/notifications` | `{ listes, historique, email, lienPublic }` |
| POST | `/api/notifications/listes` | Create a list `{ nom, destinataires: [{ type, valeur, libelle? }] }` |
| PUT | `/api/notifications/listes/:id` | Replace a list |
| DELETE | `/api/notifications/listes/:id` | Delete a list |
| POST | `/api/notifications/apercu` | `{ release }` → `{ sujet, texte, html }` |
| POST | `/api/notifications/envoyer` | `{ release, listes: [id…] }` → `{ sujet, succes, echecs, resultats }` |
| POST | `/api/notifications/tester` | `{ type, valeur, libelle? }` → result for that recipient |

`email` tells whether email is configured. `historique` holds the last 50 sends, newest first. `envoyer` returns 409 if a send is already running.

Lists and history are stored in `data/notifications.json`:

```json
{
  "listes": [
    {
      "id": "6f1c2a52-0d6b-4c55-9d0e-1a2b3c4d5e02",
      "nom": "Customers",
      "destinataires": [
        { "type": "email", "valeur": "contact@client-a.example.com", "libelle": "Customer A" },
        { "type": "webhook", "valeur": "https://webhook.example.com/releases", "libelle": "Customer portal" }
      ],
      "maj": "2026-12-02T09:00:00.000Z"
    }
  ],
  "historique": [
    { "date": "2026-12-02T10:15:00.000Z", "release": "2026.12.1", "version": "2.2.0", "listes": ["Customers"], "succes": 3, "echecs": 0 }
  ]
}
```

The history keeps the last 200 sends. This file contains customer addresses and secret URLs: back it up and protect it like the rest of `data/`.

```bash
docker compose cp shiplog:/app/data/notifications.json ./backup-notifications.json
```

## Security and limits

### Access

- Everything is restricted to logged-in users, and full addresses to administrators. No public route shows an address or URL.
- Writes and sends require a session and JSON, like the rest of the API.
- One send at a time, 500 distinct recipients at most per send.
- Webhook URLs are masked in the interface and in results. An administrator can still read them through the API.

### Validation

- Email: strict format, ASCII, 254 characters at most. Line breaks (CR/LF) are refused, so no SMTP header can be injected.
- Headers built from user input (subject, names) are also cleaned and encoded.
- Webhooks: `https://` only, 2,048 characters at most, no credentials in the URL.
- Names and labels: limited length, no control characters.
- Every displayed value goes through `esc()`. The HTML preview is shown in an isolated frame (`iframe sandbox`) without scripts.

### Webhooks and SSRF

A webhook makes the server call a URL. To prevent it from reaching the internal network:

- `https://` is required;
- local and private addresses are refused: `localhost`, `127.0.0.0/8`, `10/8`, `172.16/12`, `192.168/16`, `169.254/16` (cloud metadata), `100.64/10`, `::1`, `fc00::/7`, `fe80::/10`, etc.;
- the check also applies to the address resolved by DNS, at connection time;
- each request has 10 seconds at most;
- the response is read up to 64 KB;
- redirects are not followed.

Limits:

- a webhook hosted on the private network is refused;
- no configurable outgoing proxy;
- requests are not signed.

### Test-only variable

`NOTIFY_ALLOW_INSECURE_LOCAL=true` allows `http://` webhooks and local addresses. It is used by automated tests with fake servers on `127.0.0.1`.

It is off by default. It is not in `docker-compose.yml`. The server logs a warning at startup if it is on. Never turn it on in production.

### Other limits

- No automatic retry. After a failure, send again with **Notify…**. It goes to all selected lists again.
- Sending happens during the request: allow a few seconds for a few dozen recipients.
- Email addresses with accents (SMTPUTF8) are not supported.
- No unsubscribe link: remove the address from the list.

## Troubleshooting

| Message or symptom | Likely cause | What to do |
| --- | --- | --- |
| "Email is not configured on the server" | `SMTP_HOST` empty or configuration ignored | Set the variables, restart, read the warnings (`docker compose logs`) |
| "The SMTP server does not offer STARTTLS" | No TLS on this port | Use 587 or 465. For a trusted internal relay: `SMTP_REQUIRE_TLS=false` |
| Certificate error | Self-signed certificate or different name | Put the exact certificate name in `SMTP_HOST`. Internal relay: `SMTP_TLS_REJECT_UNAUTHORIZED=false` |
| "Authentication refused: 535" | Wrong credentials, SMTP AUTH disabled, app password required | Check the account with your provider |
| "Recipient refused: 550" | Unknown address or external sending forbidden | Fix the address or the server configuration |
| "Timed out" (SMTP) | Port blocked, wrong `SMTP_SECURE` | 465 with `SMTP_SECURE=true`, or 587 with `false`; check the firewall |
| Email accepted but never received | Spam filter, SPF/DKIM/DMARC | Check the spam folder and the sending domain's DNS |
| "Only https:// URLs are accepted" | `http://` URL | Use the `https://` URL given by the tool |
| "private or local address refused" | The URL points to the internal network | Use a public URL |
| "HTTP 400" or "HTTP 404" (Teams) | Workflow deleted or incomplete URL | Recreate the workflow and copy the whole URL |
| "HTTP 403" or "HTTP 404" (Slack) | Webhook revoked | Recreate the webhook |
| "redirect not followed" | The URL redirects elsewhere | Use the final URL |
| "A send is already running" | Another send is running | Wait for it to finish |
| The dialog does not open after "Promote to prod" | No list | Create a list, then use **Notify…** |
