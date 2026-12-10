# Xpense Trak

Receipts, invoices and monthly expense logs for one owner with several businesses and personal spending. It records
VAT for each business and exports CSV or ZIP files for the accountant. It is a web app (PWA) for the iPhone home
screen and a Windows browser, served by GitHub Pages at https://pshingadia.github.io/XpenseTrak/. Records and
original files are kept in the owner's own Supabase project, the same one Momentum and Milestone use. Each app has
its own table and bucket. The app works offline.

The build specification is *Expense Manager Requirements v1.4* (5 Dec 2026). `docs/phase0-audit.md` covers the
discovery work, the decisions taken and what isn't done yet.

## Setting it up (once)

1. **Supabase › SQL Editor**: paste `supabase/xpense-setup.sql` and click Run. It creates the `xpense_docs` table,
   the private `xpense` bucket and the daily limit for Read With Claude. It doesn't touch anything that belongs to
   Momentum or Milestone.
2. **Supabase › Edge Functions** (optional, for Read With Claude): deploy a new function named `xpense-read` with
   the code from `supabase/functions/xpense-read/index.ts`. It uses the `ANTHROPIC_API_KEY` secret that is already
   there.
3. **GitHub › Settings › Pages**: deploy from the `main` branch, root folder.
4. On the iPhone, open the address in Safari, then Share › Add to Home Screen. Sign in with the Momentum account.

## Files

| File | What it does |
| --- | --- |
| `index.html` | The page shell (sign-in, tabs or sidebar, screen area) and the script load order. |
| `styles.css` | All styling. Light and dark follow the device; touch targets are at least 44 px. |
| `sw.js` | Lets the app open offline. **Bump `VERSION` on every change**; list new files in `CORE`. |
| `404.html` | Turns permanent receipt links (`…/documents/<id>`) into `…/?doc=<id>`. |
| `config.js` | The Supabase address and public key. Data is protected by sign-in and row security. |
| `js/errors.js` | Keeps the last 30 problems on this device (More › App Problems). Loaded first. |
| `js/money.js` | Pennies, VAT (inclusive/exclusive, round half up), FX, totals, dates. Pure; unit-tested. |
| `js/store.js` | Data layer: a device copy in IndexedDB synced to `xpense_docs`, an offline queue and the audit trail. |
| `js/files.js` | Originals: SHA-256, kept on the device until uploaded and checked, permanent links, scaled copies for reading. |
| `js/core.js` | Page helpers, dialogs, panels, look-ups, the first-run lists, the monthly roll-over, the router helper. |
| `js/starter.js` | Starting lists from the 2026 reclaim workbooks (merchants, descriptions, clients, MasterCard), the category list, log names; added once without duplicates. |
| `js/safety.js` | Automatic copies of every record on the device (daily, and before a restore or import), restorable from Backup. |
| `js/pickers.js` | Selectors (Merchant, Category, Payment, Client, Description) and merchant defaults. |
| `js/vat.js` | The VAT editor: one or more rates, from the document or calculated. |
| `js/reading.js` | Read With Claude: opt-in, fills the form, checks the arithmetic and highlights uncertain values. |
| `js/expenserecord.js` | An expense as the form holds it and as it is saved: defaults, blank, to and from a record, copy. |
| `js/expenseactions.js` | Void (with Undo), restore, and Details & History for a saved expense. |
| `js/expense.js` | The one expense form (scan or manual): the rows, files, refund, save, and the More section. |
| `js/logs.js` | Current Logs, Archived Logs, a log's grouped list, new log, archive and restore, move. |
| `js/csv.js` | CSV formats from the spec, CSV reading, ZIP writing. Pure; unit-tested. |
| `js/exports.js` | `select()` (the one query behind exports and analytics), the Export screen, the ZIP with receipts. |
| `js/analytics.js` | Analytics: filters, KPIs, trend, breakdowns, VAT views, data quality, drill-through. |
| `js/settings.js` | Settings lists: merchants (merge), categories, descriptions, payments, clients, businesses, VAT rates. |
| `js/more.js` | The More tab: backup and restore, storage, activity, import from XpenseTracker, receipt-reading settings. |
| `js/crop.js` | Crop & Rotate for receipt photos: the full-screen editor (corner box, quarter turns, Reset) that makes an edited JPEG; the form keeps the original and links it (`editedFrom`). |
| `js/receipts.js` | More › Attach Receipts: adds receipt files (a ZIP or photos/PDFs) to saved expenses, matched by date and amount from names like `Receipt_2026-05-01_30.09`; reads deflated ZIPs. |
| `js/assistant.js` | The Ask tab: a quiet assistant that answers from your records and opens drafts or suggestions for you to confirm. |
| `js/gestures.js` | Swipe an expense row left for Move / Void, right for Copy; pull down to sync. |
| `js/main.js` | Start-up: sign-in, load and sync, first run, roll-over, routes, document links. Loaded last. |
| `supabase/xpense-setup.sql` | One-off database and storage setup (above). |
| `supabase/functions/xpense-read/index.ts` | The Claude function: Read With Claude (strict JSON schema) and the Ask assistant (one conversation step with tools); daily caps. |
| `tests/` | Checks only; the app never loads them (below). |

The scripts are plain JavaScript with no build step. Each one adds a single global object (`Money`, `Store`,
`Files`, `XT`, `Starter`, `Safety`, `Pickers`, `VatForm`, `Reading`, `ExpenseRecord`, `ExpenseActions`, `Expense`, `Logs`, `Csv`, `Exports`, `Analytics`, `Settings`,
`More`, `Receipts`, `Crop`, `Assistant`) and starts with a comment saying what it does.

## Where to look, by what's on screen

- **Current Logs, Archived Logs, a log's list, Move to Log:** `js/logs.js`.
- **New Expense / Edit Expense:** `js/expense.js`. VAT row: `js/vat.js`. Scan › Read With Claude:
  `js/reading.js`. Merchant, Category, Description and other selectors: `js/pickers.js`.
- **Export:** `js/exports.js` (screen and ZIP) and `js/csv.js` (column formats).
- **Analytics:** `js/analytics.js`.
- **Ask:** `js/assistant.js` (screen, tools, conversation) and mode `ask` in the Claude function.
- **More:** `js/more.js`; the settings lists are in `js/settings.js`; Attach Receipts is `js/receipts.js`.

## How some things work

- **Money:** whole pennies throughout, and rates in basis points (20% = 2000). Gross = net + VAT. Unknown VAT stays
  `null` and is never counted as zero. Refunds and credit notes are negative. Spend counts confirmed expenses only:
  drafts, uploads still pending and voided expenses are left out.
- **Defaults:** each business has a default VAT rate (Standard 20% unless changed), payment method, client and
  category, set in More › Businesses & Personal or by ticking *Make My Choice the Default* in a selector. New
  expenses start with them. VAT is worked out from the amount at the default rate until you change it or a
  receipt's printed VAT is read.
- **Ask (the assistant):** Claude never sees the whole database. It asks the app to run tools on the device
  (`query_expenses` uses `Exports.select()`, so figures match Analytics), and anything that would change a record is
  only a draft form or a suggestion you accept. Photos are sent only with the request they're attached to.
- **Saving an expense:** the file is uploaded first, then downloaded again and its SHA-256 compared. Only then is the
  expense saved as confirmed. If that can't happen (offline, say), the expense waits as *Uploading* and finishes by
  itself later. It doesn't count in totals until then.
- **Logs:** on the first launch in a new month, each business with monthly logs gets the new month's log. The id is
  fixed (`log-<entity>-<YYYY-MM>`), so two devices can't create two copies. Nothing is archived without being asked.
  Archiving only changes the status. Moving an expense changes its `logId` and nothing else.
- **Claim CSV:** the Export screen's CSV has exactly the layout of the reclaim workbooks (rows 1–3 title, period and
  total; row 6 headings Date … Cost; a totals row), so it pastes straight in. Receipt links are Excel `HYPERLINK`
  formulas to the permanent document link. The full 35-column accountant CSV is in the ZIP.
- **Two report bases:** *Log basis* takes everything in a log, including expenses moved in with their original dates.
  *Date basis* goes by transaction date across every log, so nothing is counted twice.
- **Safety:** every change is written to the `audit` collection with what it was before and after. Deleting asks
  first. Records in use are archived, never deleted. The storage policies have no update or delete rule, so an
  original file can't be overwritten or removed from the app.

## Checks

```
npm test        # CHROME_PATH=/usr/bin/google-chrome NODE_PATH=$(npm root -g) npm test
```

`tests/unit.test.mjs` checks the money, VAT and CSV rules against the spec's own figures (VAT-04, AT-03, FIN-01).
`tests/run.js` opens the real app at phone size with a stand-in Supabase (`tests/fakes.js`) and made-up data, never
a real account. It checks:

- AT-01 to AT-04: capture, duplicates, offline and retry, totals, CSV and ZIP
- AT-LOG-01 to AT-LOG-03: roll-over, archive and restore, move
- AT-UX-01 to AT-UX-05: selectors, Title Case, 44 px targets
- New Expense goes to an active log; Pravin's December 2026 typed in through the form agrees with Analytics and the Claim CSV
- Crop & Rotate: a new photo and a saved receipt in an archived log; the original kept; Reset
- Attach Receipts: a ZIP matched by date and amount, a choice where unclear, nothing attached twice
- Read With Claude, document links, backup and restore, import, VAT rate versions
- light and dark, at 320 px, 430 px and 1280 px

`node tests/run.js move` runs the matching checks only, and `--shots <dir>` saves screenshots.

Code style: `npm run format` (Prettier, the same settings as Momentum and Milestone). Then bump `VERSION` in `sw.js`,
commit and push to `main`. Phones pick up the new version when the app is closed and reopened.
