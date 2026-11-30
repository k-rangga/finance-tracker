# Personal Spending Tracker (Maxie)

Tracks spending per pay cycle (customizable payday, default 25th moved to Friday when it falls on a weekend), compares it to category budgets, shows a savings plan and keeps an investment journal. Transactions are imported from receipts in one Gmail label.

It runs on **Vercel + Supabase** (`api/`, `server/`, `supabase/`): a hosted web app with email + PIN sign-in, Google OAuth for Gmail/Drive, and an hourly sync via `api/cron.ts` (see [docs/vercel-setup.md](docs/vercel-setup.md)).

The server code lives in `apps-script/*.js`. It started as a Google Apps Script web app backed by a Google Sheet; that deployment is retired, and `server/engine.ts` now runs the same files on Vercel with Supabase in place of the Sheet. The Apps Script project and its Sheet remain in Drive as an archive (`.clasp.json`, `Export.js` copied the data to Supabase).

## Files

| Path | What it is |
|---|---|
| `src/` | React + TypeScript UI (Vite, CSS modules). Talks to `/api/rpc` (`src/lib/gas.ts`). |
| `api/` & `server/` | Vercel API endpoints (`/api/rpc`, `/api/cron`, `/api/google/callback`) and Supabase/Google engine. |
| `apps-script/Code.js` | `api(action, payload)`: every server action |
| `apps-script/Sheets.js` | Table definitions and storage calls (backed by Supabase on Vercel, see `server/store.ts`) |
| `apps-script/Gmail.js` | Label list, chosen label, sync |
| `apps-script/Parse.js` | Turns a receipt email into amount, currency, category, source and merchant |
| `apps-script/Gemini.js` | Ask Maxie and the other Gemini calls |

## Data

Data lives in Supabase (`supabase/schema.sql`), one table per tab of the original spreadsheet:

| Tab | Columns |
|---|---|
| `transactions` | id (Gmail message id), occurred_at, title, category, amount, currency, source, sender, subject, imported_at |
| `overrides` | tx_id, category, updated_at — your re-categorisations; the original parse is kept |
| `trades` | the investment journal (one row per entry, exit fields filled when closed) |
| `snapshots` | day, value, contributed — one portfolio value per day for the Progress chart |

Settings, the latest prices and the Gmail sync status are stored in `props` (`settings`, `prices`, `gmail`).

## Gmail sync

Choose the label in the app (header chip → Gmail sync). Choosing it imports the last 62 days immediately; **Sync now** imports new mail immediately; automatic sync runs from the hourly `api/cron.ts` job, at the usual sync hours in Asia/Jakarta time. Mail is only read (`gmail.readonly`).

## Develop and deploy

```bash
npm install
npm run dev        # local UI with a browser-storage stand-in for the server (no Gmail)
npm run typecheck  # TypeScript check for UI and server
npm test           # parse/dedupe, server engine, and installment plan tests
npm run build:web  # Vercel production build
```

Release: push to `main`. Vercel builds and deploys production automatically.

- **Logo:** inline SVG Siberian husky mark in `src/components/Logo.tsx`.
- **Settings** (sidebar → Settings): name, city, Maxie language, income, payday, currency, warning threshold, savings/invest %, market caps, USD rate.

## Tone & UI copy guidelines

Keep all user-facing copy **warm, calm, and conversational** — like a helpful companion rather than a technical dashboard:

- **Never use middots (`·`)** to join UI text or metadata. Separate related details with clean left/right alignment, line breaks, natural commas, or a soft em-dash (`—`) instead.
- **Speak in plain, everyday language.** Keep technical terms (such as OAuth scope names like `gmail.readonly`, cipher names like `AES-256`, or raw error codes) tucked inside optional privacy or log disclosures rather than in everyday views.
- **Keep layouts tidy with clear lines and margins.** Separate distinct sections with subtle horizontal hairlines and consistent padding rather than stacking bordered boxes inside boxes.

