# JobJourney

A full-stack web application for tracking job applications during your job search. Built with React, Express, TypeScript, and PostgreSQL.

The [JobJourney Chrome extension](jobjourney-extension/README.md) saves postings to your dashboard directly from a job page.

## Tech Stack

**Frontend**
- React 19 with TypeScript
- Vite (build tool)
- Recharts (analytics/charting)
- Lucide React (icons)

**Backend**
- Express 5 with TypeScript
- Prisma ORM
- PostgreSQL
- JWT authentication (with optional Google OAuth)
- Rate limiting

**Testing**
- Jest (unit/integration tests)
- Playwright (end-to-end tests)

## Prerequisites

- Node.js (v18 or higher recommended)
- PostgreSQL database
- npm

## Project Structure

```
job-tracking-app/
├── jobjourney/          # React frontend
├── jobjourney-api/      # Express backend
├── jobjourney-extension/ # Chrome extension for capturing job postings
└── e2e/                 # Playwright end-to-end tests
```

## Installation

Clone the repository and install dependencies for each package:

```bash
# Install frontend dependencies
cd jobjourney
npm install

# Install backend dependencies
cd ../jobjourney-api
npm install

# Install e2e test dependencies (optional)
cd ../e2e
npm install
```

## Environment Setup

### Backend

Create a `.env` file in the `jobjourney-api/` directory:

```bash
cp jobjourney-api/.env.example jobjourney-api/.env
```

Configure the following variables:

```env
NODE_ENV=development
PORT=4000
DATABASE_URL=postgresql://user:password@localhost:5432/jobjourney
JWT_SECRET=your-secure-jwt-secret-change-me
CORS_ORIGINS=http://localhost:3000
FRONTEND_URL=http://localhost:3000

# Optional: Google OAuth (leave empty to disable)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://localhost:4000/auth/google/callback
```

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `DATABASE_URL` | Yes | - | PostgreSQL connection string |
| `JWT_SECRET` | Production only | `dev-secret-change-me` | Secret for JWT signing |
| `PORT` | No | `4000` | API server port |
| `NODE_ENV` | No | `development` | Environment mode |
| `CORS_ORIGINS` | No | `http://localhost:3000` | Allowed CORS origins (comma-separated) |
| `FRONTEND_URL` | No | `http://localhost:3000` | Frontend URL for redirects |

For production, set `NODE_ENV=production`, supply a unique random `JWT_SECRET` and use HTTPS. Configure SMTP to deliver password resets. Only development mode prints a reset link when SMTP is missing.

Optional Google sign-in requires the frontend and API on the same site. Use the same hostname for both during local development, even if the ports differ. Register the API's exact `GOOGLE_CALLBACK_URL` with Google and include the origin of `FRONTEND_URL` in `CORS_ORIGINS`.

The API verifies the browser's OAuth state and uses PKCE. A successful callback sets a one-use, HTTP-only cookie and redirects to `?google=complete`. The frontend exchanges it for a dashboard session within 60 seconds. Keep the callback and exchange on the same API process. If the process restarts during sign-in, start sign-in again. Deploy the API and frontend together. Links containing a session token no longer sign users in.

### Frontend

Create a `.env.local` file in the `jobjourney/` directory:

```bash
cp jobjourney/.env.example jobjourney/.env.local
```

Configure the API URL:

```env
VITE_API_BASE_URL=http://localhost:4000
```

## Database Setup

1. Create a PostgreSQL database:

```bash
createdb jobjourney
```

2. Run Prisma migrations:

```bash
cd jobjourney-api
npx prisma migrate deploy
```

3. Generate the Prisma client:

```bash
npx prisma generate
```

## Running the Application

You'll need two terminal windows to run both servers.

### Start the Backend

```bash
cd jobjourney-api
npm run dev
```

The API will be available at `http://localhost:4000`.

### Start the Frontend

```bash
cd jobjourney
npm run dev
```

The app will be available at `http://localhost:3000`.

## AI assistant

After applying the database migrations and generating the Prisma client, run the setup command once on the API host and restart the API.

```bash
cd jobjourney-api
npm run assistant:setup
```

This generates a private `ASSISTANT_ENCRYPTION_KEY` in the API's ignored `.env` file. You can also supply a 32-byte, base64-encoded secret through the server environment. Keep the key stable across releases and API instances, and store a protected backup separately from the database. Losing the key means users must reconnect. Use HTTPS outside localhost and only connect keys to a server you trust. The API can decrypt keys to contact the chosen provider.

Open **Assistant** (under **More** on mobile) and choose OpenAI, Anthropic or Groq + Tavily. Each workspace member has one active connection and search plan. Click the current provider in the toolbar to switch. Saving keys makes no external request. The first chat or search checks access. Messages and searches, including scheduled runs, can incur charges on paid accounts.

**Using Groq and Tavily on their free tiers**

1. Select **Groq + Tavily**, choose GPT-OSS 20B or 120B and enter a [Groq API key](https://console.groq.com/keys). Groq alone supports career chat and résumé feedback.
2. For job discovery, enter a [Tavily API key](https://app.tavily.com/) and click **Save connection**. You can also use **Add Tavily key** from Job search later. Leave a saved key's field blank to keep it when updating the other key. Saving a key clears chat and pauses the schedule. Switching providers removes the previous keys.
3. Enter your search criteria and select **Search and save**. Each manual or scheduled run sends the title and location to [Tavily Basic Search](https://docs.tavily.com/documentation/api-credits) once. Groq receives the matching snippets and search criteria, including preferences. JobJourney uses the links returned by Tavily. Chat and résumé text stay out of search requests.

Keep both accounts on their free tiers to avoid paid usage. Check [Groq rate limits](https://console.groq.com/docs/rate-limits) and [Tavily usage](https://app.tavily.com/) if requests fail. A shorter chat or résumé can help with token limits. There is no automatic retry or paid fallback.

Choose a **Model** when connecting, or switch it in the Assistant toolbar. The toolbar saves your choice immediately for your membership in this workspace. Career chat, manual job searches and scheduled runs use the same model. Switching keeps your key, conversation and schedule intact. The list is curated for each provider. Access and pricing depend on your account, and picking a model makes no provider request.

The **Server default** option follows the API server's setting. Restart the API after changing a default. Remove any override that still points to [the retired `gpt-5-mini`](https://developers.openai.com/api/docs/deprecations/).

| Provider | Setting | Default | Required capability |
| --- | --- | --- | --- |
| OpenAI | `OPENAI_ASSISTANT_MODEL` | `gpt-5.4-mini` | [Web search](https://developers.openai.com/api/docs/guides/tools-web-search/) |
| Anthropic | `ANTHROPIC_ASSISTANT_MODEL` | `claude-haiku-4-5` | [Web search](https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool) |
| Groq | `GROQ_ASSISTANT_MODEL` | `openai/gpt-oss-20b` | [Strict structured outputs](https://console.groq.com/docs/structured-outputs) and GPT-OSS reasoning options |

If OpenAI reports that the organization has run out of credits, check [API billing](https://platform.openai.com/account/billing/overview) for the organization that issued your key. [ChatGPT subscriptions and API usage are billed separately](https://help.openai.com/en/articles/9039756-managing-billing-for-chatgpt-and-the-api-platform). Once the balance is restored, retry with the same key.

- **Job search** sends your title, location and preferences to the provider. **Search and save** saves the plan and imports up to 10 matches as **Interested** in your shared workspace. JobJourney checks posting links against provider search sources and skips previously tracked links or matching company, role and location combinations, including archived jobs. Check the source before applying. Listings can be outdated or inaccurate. The assistant never submits applications.
- **Automatic search** is off by default. Select days, a local time and a time zone, then choose **Save settings**. Keep the API running. It checks schedules every minute and can catch up later that same day if restarted. A scheduled search is attempted once per selected date. Failed runs appear in **Latest search**. A manual search after the scheduled time counts toward that day's run if still due.
- **Career chat** offers résumé feedback, interview practice and career suggestions. When you send, the provider receives your question, up to five prior exchanges, any pasted résumé and the selected job's title, company, location and description. Remove sensitive details first. JobJourney keeps the conversation in tab memory and does not send it or the résumé in job searches. The provider's own data policies apply.
- To pause searches, turn off **Automatic search** and save. Use the provider menu to replace the key or disconnect. Replacing a key pauses the schedule. Disconnecting removes the saved key and plan while keeping jobs already added.

## Local AI integrations

Connect a compatible local MCP client under **Settings → Integrations**. A scoped credential can read your own current and archived jobs and optionally propose new opportunities. Review the proposals in JobJourney before saving selected jobs as **Interested**. The same review flow accepts JSON when no MCP client is available.

See [local assistant setup, privacy, tools, testing and LAN deployment](jobjourney-mcp/README.md).

## Smart Inbox

Open **Smart Inbox** on desktop or **More → Smart Inbox** on mobile. Choose **Paste email** for a single message, or connect a mailbox to check for job updates while the API is running. The paste option works without a provider account, OAuth credentials or an AI subscription.

**Review** shows suggestions for applications, coding challenges, interviews, offers, rejections and recruiter outreach. Check the proposed match, status and date. Use **Edit** to correct a match or **Review details** to choose an existing job or create one. Add the interview time or coding challenge deadline to create a round visible on the calendar. A blank time changes the stage only. The parser recognizes English phrases and some dates with explicit time zones. Short previews can omit details. Confirm dates against the original message.

**History** lets you restore a dismissal or undo an accepted change. Undo protects later edits and will not remove a new job with linked events. Notifications already sent to other members cannot be recalled.

### Enable mailbox sync

1. In `jobjourney-api`, run `npx prisma migrate deploy`, `npx prisma generate` and `npm run assistant:setup`. The last command creates the server's encryption key if needed. Preserve that key across releases. No AI provider is required.
2. Set `FRONTEND_URL` in the API environment to the browser-facing dashboard origin. Use that exact origin with a trailing slash as the registered web redirect URI, for example `http://localhost:3000/` in development or `https://jobs.example.com/` for a hosted installation. Keep the provider authorization return on the same origin and browser tab. Avoid recording callback query strings in access logs.
3. Configure either or both providers in the API's private environment. Restart the API after making changes. Never put client secrets into frontend or extension builds.

| Mailbox | App registration | Server variables |
| --- | --- | --- |
| Gmail | Enable the Gmail API and configure a [Google web OAuth client](https://developers.google.com/identity/protocols/oauth2/web-server) with the read-only Gmail scope. Add test users during development. | `INBOX_GOOGLE_CLIENT_ID`, `INBOX_GOOGLE_CLIENT_SECRET` |
| Outlook | Register a [Microsoft web application](https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow) supporting work, school and personal accounts. Use delegated `Mail.Read` and `offline_access`. | `INBOX_MICROSOFT_CLIENT_ID`, `INBOX_MICROSOFT_CLIENT_SECRET` |

Google's [redirect URI rules](https://developers.google.com/identity/protocols/oauth2/web-server#uri-validation) require a qualifying HTTPS hostname outside localhost. A LAN-only `.local` name cannot be registered for Gmail. Review [Google's restricted scope requirements](https://developers.google.com/workspace/gmail/api/auth/scopes) before offering Gmail access publicly.

### What gets stored

Each workspace membership supports one Gmail and one Outlook connection. Consent is read-only and separate from JobJourney sign-in. The API uses encrypted refresh tokens to check the last seven days on first sync, then checks for new inbox mail about every 15 minutes. Large backlogs continue a page at a time. **Sync now** checks manually. Gmail uses a [filtered message search](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list). Outlook reads [inbox message previews](https://learn.microsoft.com/en-us/graph/api/resources/message) in the time window and filters them on the server.

The API evaluates subjects, sender headers and short previews locally. It stores matching subjects, suggested job fields, timestamps, hashed message IDs, decisions and data needed to undo changes. It does not save full email bodies or attachments, send mail to AI, mark messages as read or write to a mailbox. The review queue is private to the member. Accepted changes use normal workspace visibility, analytics and notifications.

**Disconnect** removes that provider's local token, suggestions and undo history. **Clear pasted emails** removes manually pasted suggestions and their history. Both keep accepted applications. To withdraw the provider's access grant too, remove the app in your Google or Microsoft account settings. Removing workspace membership deletes the linked connections and review history.

## Running Tests

### Unit & Integration Tests (Backend)

```bash
cd jobjourney-api

# Run tests once
npm run test

# Run tests in watch mode
npm run test:watch

# Run tests with coverage
npm run test:coverage
```

### End-to-End Tests

Make sure both frontend and backend servers are stopped before running e2e tests (Playwright will start them automatically).

```bash
cd e2e

# Run tests
npm run test

# Run with UI
npm run test:ui

# Run in headed mode (visible browser)
npm run test:headed

# Debug mode
npm run test:debug
```

## Building for Production

### Frontend

```bash
cd jobjourney
npm run build
```

Build output will be in `jobjourney/dist/`.

### Backend

```bash
cd jobjourney-api
npm run build
npm start
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/auth/signup` | Register a new user |
| POST | `/auth/login` | Log in |
| POST | `/auth/forgot-password` | Request password reset |
| POST | `/auth/reset-password` | Set a password using a reset token |
| GET | `/auth/google` | Google OAuth login |
| POST | `/auth/google/session` | Redeem a completed Google sign-in |
| GET | `/auth/ping` | Health check |
| GET | `/api/applications` | List job applications |
| POST | `/api/applications` | Create application |
| PUT | `/api/applications/:id` | Update application |
| DELETE | `/api/applications/:id` | Delete application |
| GET | `/api/settings` | Get user settings |
| PUT | `/api/settings` | Update user settings |

## Features

- Track job applications with status (Applied, Interview, Offer, Rejected, etc.)
- Dashboard with application statistics
- Analytics and charts
- Search and filter applications
- Dark/light theme
- Multi-tenant architecture
- Live one-to-one messages with typing, presence, read receipts and searchable conversations
- Rate limiting for API protection
- Opt-in daily email report: applications, rejections and pace for the day before

## Live chat on a self-hosted server

Install the locked dependencies in both apps and deploy the API and frontend together.
Socket.IO shares the API's port at `/api/socket.io/`. Set `VITE_API_BASE_URL` to the API
origin when building the frontend and include the frontend origin in `CORS_ORIGINS`.
One Node.js process handles all connections. No separate chat service or database
migration is required.

The example Caddyfile already forwards this path. If you use Nginx, add a location
inside the existing HTTPS server alongside the usual `/api/` location. Keep the
original request path and adjust the upstream port if needed.

```nginx
location /api/socket.io/ {
    proxy_pass http://127.0.0.1:4000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 75s;
    proxy_buffering off;
}
```

Socket.IO can also use HTTP long polling. If the live connection is unavailable,
the inbox periodically refreshes from the API while the tab is visible.
Messages are stored in PostgreSQL. Typing and online status are temporary.
Online status is shared within the workspace. Messages and read receipts go only
to conversation participants.

## Web push notifications on a self-hosted server

Web push has no subscription fee. JobJourney can stay on your home network. The server
and phones need internet access to contact the browser's push service (Apple's APNs
on iPhone). For email, see [Daily email report](#daily-email-report) below.

The examples use `jobjourney.local`. Replace it with your server's hostname
in the local configuration files and in the deployed copy of the Caddyfile.

### Configure the backend

Install dependencies, apply the database migration, and generate the Prisma client:

```bash
cd jobjourney-api
npm ci
npx prisma migrate deploy
npx prisma generate
npm run push:keys
```

If your existing database was created with `prisma db push` and has no migration
history, `migrate deploy` reports P3005. Baseline that database against its existing
schema before deploying migrations; do not reset a database containing your jobs.
For a disposable test database, `prisma db push` can synchronize the test schema.

Copy the generated keys into the backend `.env` and set a real contact email:

```env
WEB_PUSH_PUBLIC_KEY=<generated publicKey>
WEB_PUSH_PRIVATE_KEY=<generated privateKey>
WEB_PUSH_SUBJECT=mailto:your-email@example.com
FRONTEND_URL=https://jobjourney.local
CORS_ORIGINS=https://jobjourney.local
```

Keep the same key pair across restarts and deployments. The private key stays on
the backend. If you rotate keys, each phone must enable notifications again.
Restart the backend after configuring these values. The reminder worker runs in
the API process every minute. Keep that process running on the server.

### Enable trusted HTTPS

iPhone web push requires HTTPS. Use
`https://jobjourney.local/` with a certificate your devices trust. A free local
option is [Caddy's internal certificate authority](https://caddyserver.com/docs/automatic-https#local-https).
The example [Caddyfile](deployment/Caddyfile) serves the frontend and proxies API,
auth, and avatar requests to port 4000 on the same origin.

1. Install Caddy on the server using its [installation instructions](https://caddyserver.com/docs/install).
   Integrate the example into your current web server setup. Ports 80 and 443 may
   already be occupied by the server currently serving JobJourney.
2. Set `VITE_API_BASE_URL=https://jobjourney.local` in `jobjourney/.env.local`, then
   run `npm ci` and `npm run build` in `jobjourney/`.
3. Copy the contents of `jobjourney/dist/` to `/srv/jobjourney/dist/`, or change the
   `root` path in the Caddyfile. Ensure the Caddy service can read that directory.
4. Use the example as Caddy's configuration and start/reload Caddy. Preserve its
   data directory so the local certificate authority survives restarts.
5. Transfer Caddy's **public** `pki/authorities/local/root.crt` from its data
   directory to each iPhone and install the certificate profile. Never transfer
   the CA private key. Then open **Settings → General → About → Certificate Trust
   Settings** and enable full trust for that root certificate, as described in
   [Apple's instructions](https://support.apple.com/en-us/102390).
6. Confirm Safari opens `https://jobjourney.local/` without a certificate warning.
   You can keep the service on your LAN without router port forwarding.

Both the frontend and API must use HTTPS from the phone's perspective; an HTTPS
page cannot call the old HTTP API URL. The same-origin proxy above handles this.
HTTP and HTTPS also have separate login storage, so sign in again after switching.

### Enable each iPhone

On iOS 16.4 or later:

1. In Safari, visit `https://jobjourney.local/` and choose **Share → Add to Home Screen**.
2. Open JobJourney from its Home Screen icon and sign in.
3. Open **Settings → Notifications → Enable on this device**, then allow notifications.
4. Use **Send test notification** and confirm the phone receives it.

Repeat on the other phone. Subscriptions belong to the signed-in account. Two
phones signed into the same account both receive that account's reminders;
separate accounts in the same workspace receive job-added and job-updated alerts
for that workspace, while scheduled reminders remain for their own applications.
Signing out or choosing **Disable on this device** stops future delivery to that device.

### Notification behavior

- Job added/updated: enabled accounts in the same workspace receive an alert,
  including the person making the change. Each account can turn these two alert
  types off independently. Each subscribed phone receives its own copy.
- Bulk imports and status changes send one summary per device. Unchanged saves
  do not send an alert. Failed or unauthorized writes do not queue alerts.
- Change alerts are queued in the same database transaction as the saved jobs.
  Delivery starts after commit without delaying the response. Temporary failures
  retry through the background worker; membership and preferences are checked
  again before retrying. Undelivered change alerts expire after 24 hours.
- Follow-ups: one reminder per device when an application's enabled follow-up
  date is due. Changing that date makes it a new reminder.
- Interviews: one reminder per device for each enabled, pending interview round
  within the next 24 hours. Past rounds and completed outcomes are skipped.
- Closed applications (Offer, Rejected, Ghosted), inactive accounts, and users who
  no longer belong to the job's workspace do not receive reminders.
- Account preferences apply across that account's enabled devices. The per-job
  reminder checkboxes still control which applications qualify.
- Delivery history persists in PostgreSQL. Temporary failures retry after five
  minutes; expired browser subscriptions are removed. Delivery means the push
  service accepted the message, not that a person read it. In the rare case of a
  server crash between sending and recording success, a retry may occur.
- Notification taps open Applications or Calendar. Opening those views still
  requires connectivity to the server. iPhone Focus settings can delay visible alerts.

Without VAPID configuration, notification settings explain that setup is needed,
and the worker stays disabled. No external push service is contacted by the tests.

## Daily email report

Users can turn on a morning email that summarizes the previous day for each workspace
they belong to (current job search only; archived searches are left out):

- **Applied, Rejected, Total applied:** jobs applied to that day, jobs moved to Rejected
  that day, and all applications up to that day.
- **Application pace:** this week and this month against the average since the first
  application, the same numbers as the dashboard's Application Pace card.
- **Lists:** the jobs applied to (with their current status), the rejections, and other
  status moves such as Interviewing or Offer. In shared workspaces each says who made it.

"Applied" goes by each job's applied date, so applications logged a day late still count
for the right day. Rejections and status moves go by when they were recorded.

### Configure SMTP

Any SMTP provider works. Gmail is free (about 500 emails a day):

1. Turn on 2-Step Verification for the Google account, then create an app password
   under Google Account > Security > App passwords.
2. Set the following values in `jobjourney-api/.env` on the server.

   ```env
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_USER=you@gmail.com
   SMTP_PASS=your-16-character-app-password
   ```

3. Apply the migration (`npx prisma migrate deploy`) and restart the API. The startup
   log shows `Email (SMTP): Configured`.

To switch to Brevo, Amazon SES or another provider later, change only these values.
`EMAIL_FROM` sets the sender address (it defaults to `SMTP_USER`). Unsubscribe links
point at `API_PUBLIC_URL`, which defaults to `FRONTEND_URL` in production because
Caddy serves the API on the same address.

### Report behavior

- Off by default. Users turn it on under **Settings > Daily email report**, choose a
  send time (9:30 AM by default), and can send themselves a test email.
- Times use the browser's time zone, saved with the setting. "Yesterday" means the
  user's local calendar day.
- Days with nothing applied to and no status changes send no email. Edits to other
  details, and jobs saved as Interested, don't trigger one.
- Each user gets at most one report a day. If the server is down at the send time,
  the report goes out once it's back, as long as it's still the same day. A failed
  send retries every 15 minutes.
- Turning the report on after today's send time starts it tomorrow.
- Status changes are read from the `JobActivity` table, written in the same
  transaction as each job create, edit, import and bulk status change. Saves that
  change nothing aren't logged. Deleting a job removes its activity.
- Every email has an unsubscribe link and one-click unsubscribe headers (RFC 8058),
  which Gmail and Yahoo show next to the sender. Opening the link asks for
  confirmation first, so inbox link scanners can't unsubscribe anyone.

Without `SMTP_HOST`, the settings card explains that email isn't set up and the
worker stays off. The tests mock Nodemailer and never send email.
