# Save jobs to JobJourney

## Install in Chrome

1. Open your JobJourney dashboard in Chrome and sign in with the account you want to use. If you're building from source, follow [Build and test](#build-and-test) first.
2. Open `chrome://extensions`, turn on **Developer mode**, and choose **Load unpacked**. Select the `jobjourney-extension/dist` folder. If you have the ZIP, extract it first and select the folder containing `manifest.json`.
3. Pin JobJourney in Chrome's Extensions menu. Click its icon, then **Connect to JobJourney**. Check the account email shown at the top.
4. Refresh any job pages that were open before installation. After upgrading, click **Reload** on the extension card and refresh those pages again.

If Chrome shows a certificate warning, resolve it before signing in. For a self-hosted dashboard with a local certificate authority, install its public root certificate on this computer. Leave the private key on the issuing machine.

## Capture a posting

**Save to JobJourney** on a supported posting reads the current job and saves it as **Interested** with today's local date. The button is available on selected job pages including LinkedIn, Indeed, Glassdoor, Greenhouse, Lever, Ashby, We Work Remotely, Y Combinator, GitTap, GaijinPot, Japan Dev and TokyoDev. You can hide it under **Settings**.

**Click the toolbar icon** on a company careers page or whenever you want to review the details first. The extension reads the active page, including structured JobPosting data when available. Check the title, company, source, location, salary and status. Expand **Posting link, description & follow-up** for the URL, description, notes, date and reminder. Fill in any missing fields, then click **Save to JobJourney**. Pages with multiple listings work best when you open a single job first. Browser-internal pages and some embedded listings may need manual entry.

Both save methods read company, job title, location and pay from the posting's metadata, job board fields, and labeled details in English or Japanese. Missing details can be filled in from the toolbar.

**Salary** uses the same currencies, range and pay periods as JobJourney. For example, `$120–160K per year` fills in USD 120,000–160,000 yearly and `月給 ３０万円～４０万円` fills in JPY 300,000–400,000 monthly. The toolbar accepts shorthand such as `120k`, `9.5m` and `900万`. Use **Clear** to remove captured pay.

The extension treats a bare dollar sign as USD and defaults to yearly for amounts without a period. Check the preview when a posting is ambiguous. Daily and weekly rates and pay without a recognized currency are kept as text, outside salary analytics.

**Recent** lists jobs and pay from the connected workspace. If a dashboard tab was already open, refresh it to see new entries. The extension checks the posting URL and available external job ID before creating an application. If a connection breaks during a save, check Recent before retrying.

## How the connection works

The extension uses your existing sign-in in the same Chrome profile. It makes requests through a tab on the configured JobJourney site and can reopen the dashboard in the background for a user action. It stores the connected account identity and preferences. The password and session token stay out of extension storage. Job postings are sent to JobJourney only on save. The extension checks reminders only while a dashboard tab is available.

Use **Settings → Disconnect extension** to unlink the extension. This leaves the dashboard signed in. Sign in again and reconnect after changing accounts or when a session expires.

## Build and test

For a self-hosted dashboard, copy `jobjourney-extension/.env.example` to `jobjourney-extension/.env.local` and set `VITE_APP_URL` to the dashboard's HTTPS origin. The API uses the same origin. Git ignores this local file. The generated extension includes the address in its host permissions and code, so only share builds intended for the recipient's server.

With no overrides, the extension uses the development dashboard at `http://localhost:3000` and API at `http://localhost:4000`.

Run the following commands from `jobjourney-extension`.

```sh
npm ci
npm run type-check
npm test
npm run build
```

After changing the address, run `npm run build` again and reload the extension in Chrome.

Run the browser tests from `e2e` after installing the extension dependencies.

```sh
npm ci
npx playwright install chromium --no-shell
npm run test:extension
```

The suite builds a separate extension with test addresses and runs it in temporary Chromium profiles with synthetic postings and API responses. Toolbar tests use a loopback dashboard and a temporary permission for the fixture page to simulate Chrome's active-tab grant.
