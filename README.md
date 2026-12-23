# Weekly Work Status – QuickBooks → Gmail draft

This replaces the manual weekly routine of opening the Balance Sheet and the
Transaction Report in QuickBooks Online, copying the numbers into last week's
email and composing a new one. It:

1. Reads QuickBooks Online through the API (Balance Sheet + General Ledger, accrual basis, as of today).
2. Fills in the status table:
   - **Categorized/Completed Till**: for each task, the date of the latest transaction posted to its account(s) up to today. For example, First Citizen Clearing shows 12/10/2026 when the last entry is on 12/10, as in the walkthrough video. Bank Reconciliation uses the latest *reconciled* transaction and reports that month's end (the statement date).
   - **Balance as of today**: the Balance Sheet figure for First Citizen Clearing, Sezzle and Undeposited Funds.
3. Saves the email as a **Gmail draft**. It never sends; you review and send it from Gmail.

It runs on its own every Friday at 6:00 PM IST, and you can also run it any time from the review page, where every value can be corrected before the draft is created.

One dependency (`@neondatabase/serverless`, the Neon driver). Node 20+.

## Project layout

```
api/status.js          GET  numbers + email preview (review page)
api/draft.js           POST re-render edited values; save Gmail draft (or preview only)
api/cron.js            weekly scheduled run (vercel.json "crons")
api/auth/login|callback|logout|me   Google sign-in and session
api/audit.js           recent activity (admins)
api/qb/connect|callback       one-time QuickBooks authorization (admins)
api/google/connect|callback   one-time Gmail authorization (admins)
config/clients.js      per-client settings: accounts, tasks, recipients, subject, signature
lib/                   QuickBooks, Gmail, report parsing, email layout
public/index.html      review page
test/                  tests with fake QuickBooks data (npm test)
```

## Setup

### 1. QuickBooks app (developer.intuit.com)
- Use your existing app. Under **Keys & credentials (Production)**, add the redirect URI
  `https://<your-vercel-domain>/api/qb/callback`.
- Scope: `com.intuit.quickbooks.accounting`.
- Copy the Client ID and Client Secret into `QB_CLIENT_ID` and `QB_CLIENT_SECRET`.

### 2. Google: sign-in + Gmail (console.cloud.google.com)
One OAuth client handles both signing in to the app and creating the Gmail draft.
- Create (or reuse) a project, then **enable the Gmail API**.
- OAuth consent screen: if your team uses Google Workspace, choose **Internal**. Then only accounts in your
  Workspace can even reach the sign-in step, and no Google review is needed.
- Credentials → OAuth client ID → **Web application**. Add **both** redirect URIs:
  `https://<your-vercel-domain>/api/auth/callback` and `https://<your-vercel-domain>/api/google/callback`.
- Copy the values into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
- Scopes used: `openid email` (sign-in) and `gmail.compose` (create drafts only; it can't read the inbox).

### 3. Database: Neon Postgres (strongly recommended)
QuickBooks replaces its refresh token regularly, so the newest one has to be saved between runs. The
activity log is kept here too.
- In Vercel: **Storage → Create Database → Neon (Serverless Postgres)**, then connect it to this project
  (Production, plus Preview if you use it). Vercel adds `DATABASE_URL` for you.
- Nothing else to do: the app creates its two tables (`app_kv`, `audit_log`) on first use.
- The activity log keeps full history in Postgres, so you can query it in Neon's SQL editor, e.g.
  `SELECT at, email, action, detail FROM audit_log ORDER BY at DESC;`
- Upstash Redis still works as an alternative (`KV_REST_API_URL` + `KV_REST_API_TOKEN`). It's only used if `DATABASE_URL` is not set.

### 4. GitHub + Vercel
```bash
git init && git add . && git commit -m "Weekly status automation"
git remote add origin git@github.com:<you>/<repo>.git
git push -u origin main
```
In Vercel: **Add New → Project → import the repo**. Framework preset: **Other**, with no build command.
Add the environment variables from `.env.example`, then deploy.

### 5. Sign in and connect once
Set `ALLOWED_EMAILS`, `ADMIN_EMAILS` and `SESSION_SECRET` (see `.env.example`). Open your deployment and
click **Sign in with Google** as an admin. The **Connections** panel at the top shows each service:
- **QuickBooks Online → Connect**: sign in to Intuit, pick *LXP Enterprises, LLC*, and you're brought back to the
  app. The card shows the connected company. If it's the wrong one you get a warning; click **Reconnect**.
  The company is remembered in the database, so no `QB_REALM_ID_LXP` variable is needed.
- **Gmail → Connect**: sign in as the account that sends the status email. The card shows which account it is.
- **Reconnect / Disconnect** are always there for admins. Team members see the status only.

### 6. Use it
- **Fetch from QuickBooks**: shows each date, which account it came from, and the balances. Edit anything that looks off,
  check the preview, then **Create Gmail draft**.
- Every Friday the scheduled run creates the draft by itself. The schedule is `30 12 * * 5` (UTC) in `vercel.json`;
  change it there if needed.

## Login and security
- **Sign in with Google only.** There's no password to share or guess. Only addresses in `ALLOWED_EMAILS` get in
  (full addresses, or `@yourfirm.com` for a whole domain). Anyone else sees "Access denied", and the attempt is logged.
- **Removing someone** from `ALLOWED_EMAILS` (then redeploying) locks them out at once, even if they're signed in.
- **Admins** (`ADMIN_EMAILS`) are the only ones who can connect or reconnect QuickBooks and Gmail and see the activity log.
  Everyone else can only fetch numbers and create drafts.
- **Sessions** last 12 hours, in a signed, HttpOnly, Secure cookie. Changing `SESSION_SECRET` signs everyone out.
- **Activity log:** every sign-in, refused sign-in, fetch, draft (with recipients and subject), connection and scheduled run
  is recorded. Admins see the last 50 on the page under "Recent activity"; everything is also in Vercel's logs.
- **Limits by design:** the app can only *draft* email, never send it. The weekly run can only be started by Vercel's
  scheduler (`CRON_SECRET`), and all credentials stay in Vercel's environment variables.
- **Optional extra layer:** Vercel's own **Deployment Protection** can also hide preview deployments.

## Changing who can use it
Edit `ALLOWED_EMAILS` / `ADMIN_EMAILS` in Vercel → Settings → Environment Variables, then redeploy.

## Choosing what goes in the email (on the page)
Section **2 · What goes in the email** → **Change**:
- **Task rows** ("Categorized/Completed Till"): tick or untick rows, rename them, reorder them, add rows, and pick one or more
  QuickBooks accounts from a list. Each row has a date rule:
  - *Last positive entry*: clearing accounts (Sezzle, First Citizen, Onyx). Payouts to the bank are ignored.
  - *Last entry of any kind*: e.g. Bank Updation on First Citizen 8740.
  - *Last reconciled (statement month-end)*: Bank Reconciliation.
- **Clearing account balances**: tick or untick, rename, reorder, add rows, and pick the account.
- **Save**: the choice is stored in the database and used for every email, including the automatic Friday draft, until
  someone changes it. **Restore standard setup** goes back to the defaults in `config/clients.js` (which include Onyx).
- Rows are numbered 1, 2, 3… automatically. Every change is recorded in Recent activity.
- **Sign-off**: the closing line (default "Thank you,") and the name/company lines (default "GATP Solutions",
  one per line). A sign-off saved here wins over the `LXP_EMAIL_CLOSING` / `LXP_EMAIL_SIGNATURE` variables.

## NOTE for negative balances
If any balance in the email is negative, a note is added under the table automatically, worded like:

> NOTE-
> 1) Please note that the negative balance in the First Citizen Clearing account is due to deposits not being recorded after
> December 12, 2026. And similarly, the Onyx clearing account is negative due to deposits not being recorded after December 3, 2026.

The date for each account is that account's "Completed till" date from the task rows. If nothing is negative, there is
no note. On the page (section 5) the note can be edited before drafting; "Use the automatic note again" undoes edits.
The Friday automatic draft always uses the automatic note.

## Changing recipients and email wording (environment variables)
Set these in Vercel → Settings → Environment Variables, then **redeploy** (Vercel only picks up changed variables on a new deployment):

| Variable | Example | Notes |
|---|---|---|
| `LXP_EMAIL_TO` | `admin@clubhousedrops.com, owner@x.com` | comma-separated |
| `LXP_EMAIL_CC` | `team@yourfirm.com` | `none` = no CC |
| `LXP_EMAIL_SUBJECT` | `LXP- Weekly Work status _{MM}.{DD}.{YYYY}` | date placeholders filled in |
| `LXP_EMAIL_GREETING` | `Hi Cody,` | |
| `LXP_EMAIL_INTRO` | `Please review the tasks below:` | |
| `LXP_EMAIL_CLOSING` | `Thank you,` | |
| `LXP_EMAIL_SIGNATURE` | `Pooja Kasera` | `\n` for a second line |
| `GMAIL_FROM` | `Pooja Kasera <pooja@yourfirm.com>` | optional display name |

Anything not set uses the defaults in `config/clients.js`. A bad address stops the run with a clear error instead of drafting to the wrong person.
The To/CC/Subject can still be edited per email on the review page.

## Changing the email or adding clients
Everything else client-specific is in `config/clients.js`: task rows and the accounts behind them, and the balance rows. To add another client,
copy the `lxp` block, give it its own `realmIdEnv` (e.g. `QB_REALM_ID_ACME`) and `envPrefix` (e.g. `ACME`, giving `ACME_EMAIL_TO` etc.) and connect that company once.

Account names must match QuickBooks. If a name exists twice, use the full path, e.g.
`Payment Processor Clearing Accounts:Sezzle Clearing Account`. If a name doesn't match, the error lists similar accounts.

## Tests
```bash
npm test
```
The tests run the whole pipeline against fake QuickBooks responses built from the LXP screenshots
(Balance Sheet: Sezzle 2,220.16, First Citizen Clearing 0.00; First Citizen clearing transactions through 12/10/2026).
