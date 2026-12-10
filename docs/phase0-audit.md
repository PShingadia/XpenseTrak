# Phase 0: discovery, decisions and status

*5 December 2026. Spec: Expense Manager Requirements v1.4 (section 09, Phase 0 – Discovery; ST-06).*

## 1. Existing apps (ST-06 inventory)

| | Momentum | Milestone |
| --- | --- | --- |
| What it is | Food and fitness tracker | Walk and ride planner |
| Front end | PWA: plain JavaScript, no build step | PWA: plain JavaScript plus TypeScript bundled into `js/planner.js` |
| Hosting | GitHub Pages (`PShingadia/Momentum`), £0 | GitHub Pages (`PShingadia/Milestone`), £0 |
| Data | Supabase project "Momentum Coach", table `docs` (user_id, col, id, data), row security | The same project and table (cols `exercise`, `milestone`) |
| Sign-in | Supabase email and password | The same account |
| Files / storage | None (no Supabase Storage use found) | None |
| Server code | Shares the Edge Function `coach` | Holds the only copy of `coach` (`supabase/functions/coach`) |
| Outside services | Open Food Facts, Claude (via `coach`) | BRouter, OSRM, Overpass, Photon, Open-Meteo, RainViewer, postcodes.io, Claude |
| Tests | About 75 browser checks with a stand-in Supabase | About 180 browser checks plus model tests |
| Cost | £0 apart from Claude API use | £0 apart from Claude API use |

Record counts, storage bytes and deployment usage come from the Supabase dashboard and were not read here, because
there's no access to the live account. They stay open discovery items, as the spec asks.

## 2. Decision: keep both apps as they are; build Xpense Trak beside them

Migrating Momentum and Milestone isn't needed. Both run at £0, and nothing in this spec needs them changed.
Xpense Trak follows the same pattern, so the three apps work and are maintained the same way.

| Spec preference | Chosen | Why |
| --- | --- | --- |
| React Native / Expo | PWA (plain JS, like the sister apps) | An Expo app on the iPhone needs Apple's developer programme (about $99 a year) or TestFlight. That breaks the £0 target and the "no app-store deployment without approval" rule. One web address serves both the iPhone and Windows from the same data. |
| Cloudflare Workers / D1 / private R2 | The existing Supabase project: new table `xpense_docs` and private bucket `xpense` | No new account, and the same sign-in as the other apps. Row security plus storage policies give each user access to their own records and files only, and per-app separation (ST-01). The spec allows "if suitable". |
| Device OCR first | Opt-in Read With Claude (Edge Function `xpense-read`) plus manual entry | A web app can't reach iOS text recognition. CAP-02 allows paid extraction with consent and a usage cap: the cap is 1–50 a day, 10 by default. |
| `https://<host>/documents/<uuid>` | `https://pshingadia.github.io/XpenseTrak/documents/<uuid>` (via `404.html`) | Static hosting has no server routes, so `404.html` hands the id to the app. The app checks sign-in, then opens a 2-minute signed link. CSVs never contain a token. |

### Free-tier position (checked 5 Dec 2026)

Supabase Free gives 500 MB of database per project and 1 GB of file storage. Projects pause after a week of
inactivity, which daily use of Momentum prevents. At 20 receipts a month of about 1 MB each, that's about 0.24 GB a
year: roughly four years of originals. The Storage screen warns at 70%, 85% and 95%. Nothing upgrades or deletes
itself. Beyond the free plan, Supabase Pro costs $25 a month for 100 GB. Moving the originals to Cloudflare R2 later
is possible without breaking CSV links: the link format holds only the document id, and the base address can be
changed in settings.

## 3. Phase 1 (P0) status

Done and covered by automated checks:

- Monthly logs: automatic roll-over, Close Month banner, archive, restore, move, overlap warning.
- One expense form for scanned and manual entries, in the spec's field order.
- Capture: camera, photos, PDF and files, including email attachments saved to Files. On Windows, the file picker or
  drag and drop. Several pages or files per expense.
- Originals: SHA-256 and a permanent id for each file. Uploaded files are read back and verified. Files can't be
  overwritten or deleted. Duplicate checks cover exact files and likely matches (with a reason to override).
- Offline: drafts and a queue that survives restarts. Expenses wait as *Uploading* until their files are verified.
- VAT: seeded UK codes with effective-dated versions; several rates per expense; inclusive or exclusive entry;
  printed, calculated and manual sources kept apart; recoverable VAT % per expense; VAT registration per entity,
  with an optional start date.
- Merchants (favourites, recent, aliases, defaults, merge), descriptions (replace or append, by category), categories
  (icon, colour, order, subcategories), payment methods, clients and projects. (Quick Templates and Receipt Numbers were removed on 5 Dec at Pravin's request.)
- Analytics: filters, KPIs, previous-period change, monthly trend, category, merchant, scope, payment and weekday
  breakdowns, VAT by rate and by entity, data quality, drill-through and export of a selection.
- Exports: the CSV contract (35 columns, BOM, RFC 4180, formula injection neutralised). The ZIP adds
  `documents.csv`, `vat_breakdown.csv`, `expense_lines.csv`, `category_summary.csv`, `manifest.json` (hashes) and
  the originals. Log and date bases, a check-before-download summary, an export record, and a revision count after
  moves.
- Backup: records as JSON, or a full ZIP with files, checked by hash. The restore wizard previews first, keeps ids
  and puts back missing files. A banner appears when the last backup is more than 7 days old.
- Historical import from an XpenseTracker CSV: column mapping, preview, duplicates, receipts matched by file name,
  missing evidence flagged, and "Void All" for a whole import.
- Audit trail of every change (More › Activity, exportable). Light and dark modes, safe areas, 44 px targets, Title
  Case.

Not done yet, or done differently:

| Item | Status |
| --- | --- |
| Crop and rotate before saving (CAP-01) | Done (v23), for new photos and saved receipts alike. The edited JPEG is a new file linked to the original (`editedFrom`), which is kept unchanged and stays in the backup; the edited copy is what's shown, read and exported. |
| iOS share sheet into the app (CAP-01) | Not possible for a home-screen web app on iOS. Save the attachment to Files, then Scan › Choose File. |
| Separate optimised preview copies (ST-04) | Thumbnails are made on the device when shown, and nothing extra is stored. The original is never changed. |
| Daily automatic backup to OneDrive (ST-05) | This needs a machine that runs on a schedule, so the fallback in the spec is used: one-tap backup plus a stale-backup warning. |
| Three-app usage summary (S05 Storage) | Shows Xpense Trak's own files and records. Momentum and Milestone store no files. |
| Quarterly restore test (ST-05) | A manual task: restore a full backup into a test account. |
| Optimistic concurrency (LOG-04) | Every record carries a version, but the last write wins. There is a single owner, and the per-device queue keeps order. |
| Default VAT rate (VAT-02 says never infer VAT from a gross amount unless the owner sets the rate) | The owner chose a default of 20% per business, so new expenses work VAT out from the amount at that rate. VAT printed on a receipt always wins, and the rate can be changed on any expense or per business. |
| XLSX with hyperlinks, budgets, split categories, PDF reports | P1, as planned. |
| Personal spending (spec scope) | Removed at the owner's request: the app records business expenses only. Records made before are archived and voided, never deleted. |
| AI assistant | Built early at the owner's request (the Ask tab): quiet, on request only, read-only tools plus drafts and suggestions that need confirmation. Monthly narratives and voice not built. |
