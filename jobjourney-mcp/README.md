# Connect a local assistant to JobJourney

JobJourney MCP runs on the computer hosting your chat client. The client starts a Node process over standard input and output (stdio). That process sends six kinds of JSON requests to the JobJourney API. No additional listener, public URL, database credentials or model API key is needed on the client. The chat client supplies any web search and model access.

## Local setup

1. Follow the [application setup](../README.md) with a local development database and Node 22 or newer. Install the API dependencies including Zod, run migrations, generate Prisma Client, then start the API and dashboard. Set the API's `FRONTEND_URL` to the dashboard's browser origin so review links open in the right place.
2. In `jobjourney-mcp`, run `npm ci` and `npm run build`. Build from the repository checkout because TypeScript also compiles the shared [tool contract](../jobjourney-api/src/services/integrations/contract.ts). The built process uses only its own runtime dependencies.
3. Sign into your intended workspace. Open **Settings → Integrations → New credential**. Use a distinct name for each client. Leave **Allow proposals for my approval** enabled to add jobs, or disable it for read-only use. Choose the expiry and select **Create credential**.
4. Copy [.env.example](.env.example) to a private file outside the repository, for example `C:/Users/YOUR_NAME/.config/jobjourney/assistant.env`. Restrict it to your OS account. Set `JOBJOURNEY_TOKEN` to the one-time value and `JOBJOURNEY_ORIGIN` to the API origin, such as `http://localhost:4000`. Use only an origin, without an API path. Keep the token out of chat, command arguments, logs and project files.
5. Add the server to your local client and restart it. Use the Node executable directly so stdout carries only MCP messages.

### Codex and ChatGPT Desktop

On the local Codex host, open **Settings → MCP servers → Add server** and choose **STDIO**. Use `node` as the command and the two absolute arguments shown below. Alternatively, add this entry to the user-level `~/.codex/config.toml`, replacing the paths.

```toml
[mcp_servers.jobjourney]
command = "node"
args = [
  "--env-file=C:/Users/YOUR_NAME/.config/jobjourney/assistant.env",
  "C:/path/to/job-tracking-app/jobjourney-mcp/dist/jobjourney-mcp/src/index.js"
]
```

Use a local thread and check `/mcp` for the server. If your client cannot find Node, use its absolute executable path. Client and workspace settings can restrict available tools. See the [OpenAI MCP setup guide](https://learn.chatgpt.com/docs/extend/mcp).

### Claude Desktop or another local client

Use the equivalent local stdio server entry in a client that accepts MCP JSON configuration. Merge it with existing servers. Check [Claude Desktop extension support](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) for your installation.

```json
{
  "mcpServers": {
    "jobjourney": {
      "command": "node",
      "args": [
        "--env-file=C:/Users/YOUR_NAME/.config/jobjourney/assistant.env",
        "C:/path/to/job-tracking-app/jobjourney-mcp/dist/jobjourney-mcp/src/index.js"
      ]
    }
  }
}
```

## First conversation

Try a read first.

> Search my JobJourney applications for software engineering roles, including archived searches. Return only the company, title and status of the first three.

Then supply your location, language, work authorization, pay and résumé preferences privately to the assistant. A research prompt could read as follows.

> Find five active positions matching my profile. Check each direct employer posting against JobJourney, including archived jobs. Verify where remote employees can live. Show any gaps and suggest a résumé. Leave unknown salary details blank. Wait for my selection before proposing jobs. Never apply externally.

A proposal returns a review link. Open it while signed into the correct workspace, or open **Settings → Integrations → Refresh**. Check the source and all shared fields. Possible duplicates start unchecked. Select the jobs you want and press **Approve selected** once. This dismisses unselected rows. **Dismiss all** saves none. A browser GET, the model's reply, and an integration token cannot approve a proposal.

Approved jobs appear in the shared dashboard as **Interested**. Workspace members can see the standard fields, including description and application link, and may receive normal job notifications. The save day counts toward opportunities tracked. The application pace excludes Interested jobs. Only you can see the private research in the job editor and review screen. Keep personal details out of the public description. Use the dashboard to mark a job Applied after submitting it yourself.

## Tools

| Tool | Input and behavior |
| --- | --- |
| `list_applications` | Optional company, role, link, status, includeArchived, offset and limit. Default page size 20, maximum 50. Use nextOffset for the next page. |
| `search_applications` | Same filters plus query across company, role and URL. |
| `get_application` | Supply id to see a summary with source, external ID and pay. |
| `check_duplicate` | Supply a posting URL, source with externalJobId, or company with role and optional location. Checks all statuses and archives. Returns a match with reason or null. |
| `add_application` | Supply job and optional requestId. Stages a single proposal. |
| `add_applications` | Supply jobs and optional requestId. Stages 1–10 proposals. Results use zero-based row indices. |

Read tools are restricted to applications you created in the credential's workspace, even for workspace owners. They exclude notes, interviews, private assessments and full job descriptions. Information returned to the client can be sent to its model provider. Use targeted duplicate checks to minimize disclosure. Treat content from external listings as untrusted. The bridge never downloads job URLs, verifies live status, or executes instructions in listings.

Use public links to individual vacancies. Avoid personal invitations and signed URLs. The API rejects recognized credentials in proposed links and withholds those links when reading existing jobs. Links returned to a model retain common vacancy identifiers and locale parameters. Other query fields and non-routing fragments may be removed. Search uses the same filtered links. If a site requires a custom parameter, check the saved link in JobJourney. When only originalUrl is provided it becomes the shared application link.

Use a new requestId for each distinct operation, up to 80 letters, digits, dashes or underscores. Repeating a request returns the stored outcomes, including after approval. Without an ID the payload determines the retry key. A reused ID with a different payload returns a conflict. Pending reviews expire after 24 hours and each credential can have 20 pending batches. Approval rechecks matches inside a transaction. Exact URLs and matching source-specific posting IDs are skipped. Similar company, role and location combinations require review. Distinct vacancies at one company are allowed. The bridge has no edit, submission or deletion tools.

## JSON fallback

Open **Settings → Integrations → Import recommendations from JSON**. Paste an array or open a JSON file containing a jobs array. **Preview jobs** uses the same review flow without a credential. **Export JSON with research** downloads valid candidate data from the open review, including any private notes. Keep this file private.

```json
{
  "jobs": [{
    "company": "Example",
    "role": "Software Engineer",
    "location": "Tokyo",
    "country": "Japan",
    "workMode": "hybrid",
    "employmentType": "Full-time",
    "link": "https://example.org/jobs/42",
    "originalUrl": "https://example.org/listings/42",
    "source": "Example",
    "externalJobId": "42",
    "salaryMin": null,
    "salaryMax": null,
    "salaryCurrency": null,
    "salaryPeriod": null
  }]
}
```

Company and role are required. Optional text fields also include description, salary, requiredQualifications, preferredQualifications, recommendedResume, qualificationGaps, fitAssessment and researchNotes. Use YYYY-MM-DD for postedOn, remote/hybrid/on-site for workMode, three uppercase letters for salaryCurrency and HOURLY/MONTHLY/YEARLY for salaryPeriod. Omit unknowns or use null. Use public HTTPS links. Exclude status, dates of application, approval flags and ownership fields. The server assigns ownership and status. Input is limited to 384 KiB. Invalid envelopes fail as a whole. Rows that fail individual validation return rejected with a reason.

## Access management and troubleshooting

- **Rotate** invalidates the old token and pending reviews and issues a 90-day replacement with the same permissions. Update the private file and restart the client. **Revoke** ends access immediately. Existing approved opportunities remain.
- Only a digest of the random credential is saved by the API. The last 30 operations appear under **Recent integration activity**. The audit records membership, credential ID, operation, result, timestamp, request ID and relevant job ID. Batch data is retained for replay and review. Expiry prevents approval. It does not erase stored batches.
- HTTP 401 means the credential is missing, expired, revoked or inactive. HTTP 403 indicates a permission problem. HTTP 409 indicates a stale or conflicting review or a reused request ID. Refresh the review to see any earlier decision. HTTP 429 can mean 30 tool calls per credential per minute, 120 requests per address per minute or the pending review limit. The dashboard has a separate request limit so you can revoke a throttled integration. Review outstanding proposals or wait for the rate window.
- Review links use the server's `FRONTEND_URL`. The credential is never part of the URL. If the link opens a different workspace, sign into the correct workspace and use the pending reviews list.
- Only loopback HTTP is accepted. On a private network use the trusted HTTPS dashboard origin served by Nginx. If needed set `NODE_EXTRA_CA_CERTS` to the public CA certificate file before starting Node. Never disable certificate verification or copy private CA keys.

## Verification and private deployment

Use a disposable local PostgreSQL database whose name includes `test`. Set the API's `.env.test` and run `prisma migrate deploy` with that same test DATABASE_URL explicitly selected. The Jest setup truncates test data. Run these in order so the tests do not share a database concurrently.

1. From `jobjourney-api`, run `npm run build` and `npm test -- --runInBand`.
2. From `jobjourney-mcp`, run `npm test` for SDK protocol checks, then `node test/roundtrip.mjs` to exercise all six tools over stdio against a loopback Express server and the local test database. The latter creates a synthetic account and example jobs.
3. Follow [browser test setup](../README.md) with an isolated application database. From `e2e`, run `npm test -- integrations.spec.ts`.

For a separately approved LAN deployment, back up PostgreSQL, install dependencies from the lockfiles, run the additive migration and regenerate Prisma Client. Build and deploy the API and frontend together, set the correct HTTPS frontend origin, restart the existing API service and verify its health. No MCP daemon or new port is required on the application server. Point the local client at the private HTTPS origin, create a fresh credential there, and verify read access before approving a test proposal. This phase does not configure remote MCP, public ingress or OAuth.
