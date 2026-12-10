# Xpense Trak: briefing for Claude

Xpense Trak is Pravin's expense and receipt app, a web app (PWA) for his iPhone and Windows browser, served from
this repository (GitHub `PShingadia/XpenseTrak`). Its sister apps are Momentum (`PShingadia/Momentum`) and
Milestone (`PShingadia/Milestone`). All three share one Supabase project and sign-in, but each has its own tables
and storage. The build spec is *Expense Manager Requirements v1.4*; `docs/phase0-audit.md` covers the decisions
taken and what's still open.

## Working with Pravin
- Plain English, short answers; he reads on his phone. Lead with the answer. Screenshots are how he reports issues.
- Don't start a larger change until he says "Go". For anything bigger than a tweak, explain the idea first.
- Keep the code clean, small and documented. Remove old code rather than hide it. Format with Prettier
  (`npm run format`, or `node /opt/node-tools/node_modules/prettier/bin/prettier.cjs --write <files>`).
- Before a big change, note the current commit as the restore point.
- After a change: run the checks and look at the screens (320–430 px and 1280 px, light and dark). Then bump
  `VERSION` in `sw.js`, commit, push to `main`, and tell him to close and reopen the app.

## Rules from the spec that must hold
- Money is in pennies; unknown VAT stays null (never zero); refunds are negative; only `confirmed` expenses count.
- Never overwrite or delete an original file. Never show "Saved" before the file has been uploaded and its SHA-256
  checked (`Files.upload`).
- Archived logs are hidden from Current Logs and pickers, are read-only, and still count in Analytics. Archiving and
  moving never delete anything; moving changes `logId` only.
- The Claim CSV (`Csv.claimCsv`) must match the reclaim workbook exactly: rows 1–6 and the column headings on row 6.
  Pravin pastes it into his workbook, so don't change its layout without asking.
  Cost is Amount − VAT (Pravin, 10 Dec), even where his old workbook's Amount ÷ 1.2 differs by a penny.
- `Exports.select()` is the one query behind exports, analytics and drill-downs. Keep it that way, so totals agree.
- All UI text is in Title Case (VAT, CSV, PDF, GBP and names stay as they are).
- Every change goes through `Store.put(col, id, data, action, reason)`, which writes the audit trail. Delete or
  replace only after `XT.confirmBox()`.
- Business expenses only: Personal was removed at Pravin's request (5 Dec 2026). Old Personal records are archived
  and voided, not deleted. Several businesses are still supported.
- Out of scope: recurring expenses, mileage, bank import/matching, unpaid-invoice tracking. Budgets, split
  categories, XLSX/PDF reports are P1.
- The Ask assistant (built early at Pravin's request) is quiet: no voice, no check-ins. Its tools never change
  records themselves: drafts open the form, edits are suggestions accepted one by one.

## Lessons from Momentum (keep them for anything new)
- Swipe an expense row left for Move and Void (Restore when voided), right for Copy (`js/gestures.js`,
  `Logs.swipeRow`). Every swipe action is also in the expense's More section for the computer.
- Anything that removes, voids, archives, moves or overwrites asks first (`XT.confirmBox`) and offers Undo in the
  toast where it can. Records are voided or archived, never deleted, if anything uses them.
- Safety net: a daily copy of every record on the device, and one before a restore or import (`js/safety.js`,
  More › Backup & Restore); plus the downloadable backup and its 7-day reminder.
- Clean screens: no underlined links, Title Case, 44 px targets; cards, groups and section titles fold away
  (`XT.applyFolds`, remembered on the device).
- Every selector (merchants, descriptions, categories, payments, clients) is one simple list, like a dropdown:
  type to filter, tap to choose, swipe left to Edit or Delete (asks first, Undo), ＋ New (`Pickers.list`). No tabs
  or stars. The VAT row shows the amount only.
- Add a browser check for each new feature.

## How it's built
- No build step: plain scripts in `js/`, loaded in the order at the bottom of `index.html`. Each adds one global
  object. The README has the file table and where to look by what's on screen.
- Data: `xpense_docs` (user_id, col, id, data) with row security. Files: private bucket `xpense` at
  `<user id>/<document id>.<ext>`. Setup SQL: `supabase/xpense-setup.sql`.
- Read With Claude and the Ask assistant: Edge Function `xpense-read` (`supabase/functions/xpense-read/index.ts`). Its only copy is here.
  To change it, send Pravin the file to paste into Supabase › Edge Functions › xpense-read › Deploy. It is separate
  from the shared `coach` function in the Milestone repo; don't change `coach` for this app.
- Checks: `CHROME_PATH=/usr/bin/google-chrome NODE_PATH=$(npm root -g) npm test` runs the unit tests and the
  browser checks, which use a stand-in Supabase (`tests/fakes.js`) and never his account. Add a check for anything
  new.

## Where things stand (updated 10 Dec 2026)
- v24: Claim CSV fixes from his workbook (10 Dec): lines end in LF only (CR LF became CR CR LF on the way to his
  PC, so Excel showed an empty row after every line and the headings on row 11); file named after the title, e.g.
  `AM Ltd - November 2026.csv`; the title uses the business when only one is in the list. Receipts in the ZIP are
  named as in the Receipt column (`Csv.receiptNames`: Receipt_<date>_<amount>, `_2` for a same-date same-amount
  expense, `-2` for an expense's second file) so each row traces to its photo.
- v23: Crop & Rotate (`js/crop.js`): a Crop button under each photo in the expense form, for new and saved receipts
  (archived logs too: saved at once). The edited JPEG is a new document with `editedFrom` (the original's id) and
  `edit` ({rot, x, y, w, h}); it replaces the original in `docIds`, so it is shown, read and exported. The original is
  never changed, stays in `documents` and the backup, and is uploaded with it (`Files.commitDocs`). Editing again starts
  from the original; Reset puts it back.
- v22: More › Attach Receipts (`js/receipts.js`): pick the old app's ZIP (or files); `Receipt_<date>_<amount>`
  names match an expense without a receipt by date and gross; unclear ones are chosen by hand; each file is uploaded
  and SHA-256 checked, then only docIds, docType and evidence change (works on archived logs too); files already
  attached are skipped by hash. Tried on his real 2026.zip: 100 receipts read, 13 other files skipped.
- v21: compact expense rows as in his old app: category in bold, merchant below in grey, one line each; the
  heading's own value is left out (by category the merchant leads; by merchant the date shows). A tap opens the detail.
- v20: receipts shown as in his old app (a camera on rows with a receipt, nothing otherwise; Analytics counts "Without a Receipt" for information only, not as a warning). v19 split the expense form into expenserecord.js, expenseactions.js and expense.js. Restore points: `694c2d0` (v23), `6518b47` (v22), `97d8f8b` (v21), `0c3a35c` (v20), `7716ccf` (v19), `c2a5f4d` (v18), `55c9a79` (v17). Tabs: Logs, Analytics,
  Ask, More. 17 unit tests and 22 browser checks pass.
- Removed at Pravin's request: Personal (5 Dec), the Receipt type box, Ask's suggestion buttons, Receipt Numbers and
  Quick Templates. Don't bring them back without asking.
- His 2026 expenses (137, £14,272.95) were imported from his old app, XpenseTracker. His December (5 expenses,
  £822.73) is still in the old app; a browser check types it in and checks the totals.
- Not every expense has a receipt; that's normal (Pravin, 6 Dec), so don't flag it as a problem.
- **Next:** P1 items if he wants them (budgets, split categories, XLSX/PDF reports). Receipts: Pravin ran More ›
  Attach Receipts (93 attached on 7 Dec; 5 September ones and 2 PDFs were left to finish) with his 2026.zip (98 `Receipt_` photos, Jan–Nov, plus 2 PDFs
  without a date in the name, to choose by hand). Sep–Nov photos are small 480×640 copies padded with zeros; they
  open fine and are kept exactly as they are. December's receipts weren't in the ZIP.
- The shared handover note for all three apps is `claude/handover.md` in the claude.ai project "App Development".

## Git
- Commit as `-c user.name=Claude -c user.email=noreply@anthropic.com`; push with `git -c push.negotiate=true push`.
- Use commit hashes as restore points.
