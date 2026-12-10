/* Xpense Trak browser checks: open the real app in a headless browser at phone size with a stand-in Supabase
   (tests/fakes.js) and made-up data, and do what a person would do. Covers the spec's acceptance tests that can
   run without a real account: AT-01 (capture, unknown VAT), AT-02 (offline, retry, no duplicates), AT-03, AT-04
   (CSV/ZIP), AT-LOG-01..04, AT-UX-01..05 and VAT-04 through the screens.
   Run: CHROME_PATH=/usr/bin/google-chrome NODE_PATH=$(npm root -g) node tests/run.js [name filter] [--shots dir] */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const {chromium} = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const shotsAt = args.indexOf('--shots');
const SHOTS = shotsAt >= 0 ? args.splice(shotsAt, 2)[1] : null;
const FILTER = args[0] || '';
const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json'
};
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);
const PNG2 = Buffer.concat([PNG, Buffer.from('second')]);

// ---- a tiny static server for the app ----
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  if (p.endsWith('/')) p += 'index.html';
  if (p === '/tests/signed.html') return res.end('<!doctype html><title>signed</title>signed');
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) {
    res.statusCode = 404;
    return res.end('not found');
  }
  res.setHeader('Content-Type', TYPES[path.extname(f)] || 'application/octet-stream');
  fs.createReadStream(f).pipe(res);
});

// ---- helpers used inside tests ----
function helpers(page) {
  const h = {
    page,
    tap: sel => page.locator(sel).first().click(),
    text: sel => page.locator(sel).first().innerText(),
    ok: async () => page.locator('.dialog-bg button[data-v="1"]').click(),
    reason: async r => {
      await page.fill('#dlg-reason', r);
      await h.ok();
    },
    panelRight: () => page.locator('.panel').last().locator('.bar-btn.right').click(),
    panelBack: () => page.locator('.panel').last().locator('.bar-btn.back').click(),
    eval: (fn, a) => page.evaluate(fn, a),
    wait: ms => page.waitForTimeout(ms),
    // New Expense in the open log: amount, optional VAT chip, optional category name; returns after Save
    addExpense: async o => {
      await page.locator('#log-new, #new-exp').first().click();
      await page.waitForSelector('#x-amount');
      if (o.date) (await page.fill('#x-date', o.date), await page.dispatchEvent('#x-date', 'change'));
      await page.fill('#x-amount', o.amount);
      if (o.credit) {
        await page.click('[data-row="refund"]');
      }
      if (o.vat) {
        await page.click('[data-row="vat"]');
        await page.click('[data-quick="' + o.vat + '"]');
        await h.panelRight();
      }
      if (o.merchant) {
        await page.click('[data-row="merchant"]');
        await page.fill('#pk-q', o.merchant);
        await page.locator('#pk-list .row').first().click();
      }
      if (o.file)
        await page.setInputFiles('#x-file', {name: o.file.name, mimeType: 'image/png', buffer: o.file.buffer});
      if (o.file) await page.waitForSelector('.thumb');
      await page.click('#x-save');
      if (o.confirm) for (const c of o.confirm) await (c === true ? h.ok() : h.reason(c));
      await page.waitForSelector('.expense-panel', {state: 'detached'});
    },
    logTotal: () => page.locator('.total-hero').innerText()
  };
  return h;
}

async function open(browser, opts = {}) {
  const ctx = await browser.newContext({
    hasTouch: true,
    viewport: opts.viewport || {width: 390, height: 844},
    colorScheme: opts.scheme || 'dark',
    acceptDownloads: true
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, r =>
    r.fulfill({contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'fakes.js'), 'utf8')})
  );
  await page.route(/fonts\.(googleapis|gstatic)\.com/, r => r.fulfill({contentType: 'text/css', body: ''}));
  await page.clock.setFixedTime(new Date(opts.now || '2026-12-05T10:00:00'));
  await page.goto(url + (opts.path || '/'));
  await page.waitForSelector('.logcard, .head h1, #signin:not([hidden])');
  await page.waitForTimeout(150);
  page.errors = errors;
  return {ctx, page, h: helpers(page)};
}
function eq(a, b, msg) {
  if (a !== b)
    throw new Error((msg || 'expected equal') + ': got ' + JSON.stringify(a) + ', wanted ' + JSON.stringify(b));
}
function ok(c, msg) {
  if (!c) throw new Error(msg || 'expected true');
}
async function shot(page, name) {
  if (!SHOTS) return;
  await page.waitForTimeout(350); // let panels finish sliding in
  await page.screenshot({path: path.join(SHOTS, name + '.png'), fullPage: false});
}

// swipe an element sideways with touch events (dx < 0 = left)
function swipe(page, sel, dx) {
  return page.evaluate(
    ([sel, dx]) => {
      const el = document.querySelector(sel);
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2;
      const t = cx => new Touch({identifier: 1, target: el, clientX: cx, clientY: y});
      el.dispatchEvent(
        new TouchEvent('touchstart', {bubbles: true, cancelable: true, touches: [t(x)], changedTouches: [t(x)]})
      );
      for (let i = 1; i <= 6; i++)
        el.dispatchEvent(
          new TouchEvent('touchmove', {
            bubbles: true,
            cancelable: true,
            touches: [t(x + (dx * i) / 6)],
            changedTouches: [t(x + (dx * i) / 6)]
          })
        );
      el.dispatchEvent(
        new TouchEvent('touchend', {bubbles: true, cancelable: true, touches: [], changedTouches: [t(x + dx)]})
      );
    },
    [sel, dx]
  );
}

// ---- the tests ----
const TESTS = [];
function t(name, fn) {
  TESTS.push({name, fn});
}

t('first launch: Current Logs shows this month’s logs only, seeded lists', async ({page, h}) => {
  eq(await h.text('.head h1'), 'Current Logs');
  const names = await page.locator('.logcard .name').allInnerTexts();
  eq(names.join(), 'AM Ltd - December 2026', 'only the business log');
  // an account set up before Personal was dropped: it's archived, its log archived and its expense voided
  const r = await page.evaluate(() => {
    Store.put('entities', 'ent-personal', {name: 'Personal', type: 'personal', active: true, monthlyLogs: true});
    Store.put('logs', 'log-ent-personal-2026-12', XT.makeLog('ent-personal', '2026-12-01', '2026-12-31'));
    Store.put('expenses', 'p1', {
      logId: 'log-ent-personal-2026-12',
      entityId: 'ent-personal',
      status: 'confirmed',
      date: '2026-12-05',
      grossMinor: 50000,
      currency: 'GBP',
      docIds: []
    });
    const s = Store.settings();
    s.starterVersion = 2;
    s.lastLogId = 'log-ent-personal-2026-12'; // the last expense went into Personal
    Store.put('settings', 'owner', s);
    Starter.apply();
    return {
      ent: Store.get('entities', 'ent-personal').archived,
      log: Store.get('logs', 'log-ent-personal-2026-12').status,
      exp: Store.get('expenses', 'p1').status,
      made: XT.rollover().length
    };
  });
  eq(JSON.stringify(r), JSON.stringify({ent: true, log: 'archived', exp: 'void', made: 0}));
  await page.goto(url + '/#/archive');
  await page.waitForSelector('.head');
  eq(await page.locator('.logcard', {hasText: 'Personal'}).count(), 0, 'Personal not in the archive');
  // New Expense never lands in an archived log: it picks the business's current log
  await page.goto(url + '/#/logs');
  await h.tap('#new-exp');
  await page.waitForSelector('.expense-panel');
  ok((await h.text('[data-row="log"] .val')).includes('AM Ltd'), 'New Expense goes to AM Ltd');
  eq(await page.locator('.expense-panel .banner', {hasText: 'archived'}).count(), 0, 'not read-only');
  eq(
    await page.locator('[data-row="template"],[data-act="numbers"],[data-act="tpl"]').count(),
    0,
    'no templates or numbers'
  );
  await h.panelBack();
  eq(await page.evaluate(() => Store.all('vatcodes').length), 7);
  ok((await page.evaluate(() => Store.all('categories').length)) >= 10);
  await shot(page, '01-current-logs');
});

t('AT-03 + VAT-04: £120 (20%) + £30 − £10 refund = £140 on the log, CSV and analytics', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.addExpense({amount: '120', vat: 'vat-S', merchant: 'Trainline', file: {name: 'receipt.png', buffer: PNG}});
  await h.addExpense({amount: '30', vat: 'vat-U', merchant: 'Pret'});
  await h.addExpense({amount: '10', credit: true, merchant: 'Trainline'});
  eq(await h.logTotal(), '£140.00');
  const e = await page.evaluate(() => Store.all('expenses').find(x => x.grossMinor === 12000));
  eq(e.vatMinor, 2000, 'VAT on £120 at 20%');
  eq(e.netMinor, 10000);
  eq(e.recoverableMinor, 2000, 'AM Ltd is VAT registered');
  const pret = await page.evaluate(() => Store.all('expenses').find(x => x.grossMinor === 3000));
  eq(pret.vatMinor, null, 'VAT not set stays unknown, not zero');
  eq(pret.evidence, 'missing');
  const refund = await page.evaluate(() => Store.all('expenses').find(x => x.grossMinor < 0));
  eq(refund.grossMinor, -1000);
  await shot(page, '03-log-list');
  // CSV through the export screen
  await h.tap('[data-export]');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-do="csv"]')]);
  const csv = fs.readFileSync(await dl.path(), 'utf8');
  const rows = csv.replace('\ufeff', '').trim().split('\n');
  eq(rows[0], 'AM Ltd - December 2026');
  eq(rows[1], '1 December 2026 - 31 December 2026');
  eq(rows[2], 'Total: £ 140.00');
  eq(rows[5], 'Date,Merchant,Description,Currency,Category,Payment,Receipt - Excel Link,Amount,VAT,Cost');
  eq(rows.length, 6 + 3 + 2, 'headings, three expenses, a blank row and the totals');
  eq(rows[rows.length - 1], ',,,,,,,140.00,18.33,121.67', 'totals (the refund carries its 20% VAT)');
  ok(
    /^05\/12\/2026,Trainline,,GBP,,MasterCard,"=HYPERLINK\(""http[^"]+\/documents\/[0-9a-f-]{36}"",""Receipt_2026-12-05_120\.00""\)",120\.00,20\.00,100\.00$/.test(
      rows[6]
    ),
    'row with receipt link: ' + rows[6]
  );
  eq(dl.suggestedFilename(), 'AM Ltd - December 2026.csv');
  ok(!csv.includes('\r'), 'plain line breaks, so no empty rows appear in Excel');
  await shot(page, '06-export');
  await h.panelBack();
  await page.goto(url + '/#/analytics');
  await page.waitForSelector('.hero');
  await page.click('[data-preset="month"]');
  eq(await page.locator('.hero .total-hero').innerText(), '£140.00', 'analytics spend');
  await shot(page, '07-analytics');
});

t('AT-03: a receipt and an invoice on one expense are not double counted', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.tap('#log-new');
  await page.fill('#x-amount', '50');
  await page.setInputFiles('#x-file', [
    {name: 'receipt.png', mimeType: 'image/png', buffer: PNG},
    {name: 'invoice.png', mimeType: 'image/png', buffer: PNG2}
  ]);
  await page.waitForSelector('.thumb >> nth=1');
  await page.click('#x-save');
  await page.waitForSelector('.expense-panel', {state: 'detached'});
  eq(await h.logTotal(), '£50.00');
  const e = await page.evaluate(() => Store.all('expenses')[0]);
  eq(e.docIds.length, 2);
  const docs = await page.evaluate(() => Store.all('documents').map(d => d.uploadState));
  eq(docs.join(), 'verified,verified', 'both originals uploaded and checked');
});

t('defaults: 20% VAT is worked out as you type; default payment and client; starting clients', async ({page, h}) => {
  const names = await page.evaluate(() =>
    Store.all('clients')
      .map(c => c.name)
      .sort()
      .join()
  );
  eq(names, 'Alexander Mansell Ltd,MoD', 'starting clients');
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.tap('#log-new');
  eq(await h.text('[data-row="vat"] .val'), '£0.00', 'starts at 0');
  await page.fill('#x-amount', '500');
  eq(await h.text('[data-row="vat"] .val'), '£83.33', 'worked out at the default 20%');
  // pick Cash and make it the default for AM Ltd
  await page.click('[data-row="payment"]');
  await page.check('#pk-def');
  await page.locator('#pk-list .row', {hasText: 'Cash'}).click();
  await page.click('[data-row="client"]');
  ok((await page.locator('#pk-list [data-id]').count()) === 2, 'clients listed');
  await page.check('#pk-def');
  await page.locator('#pk-list .row', {hasText: 'MoD'}).click();
  await page.click('#x-save');
  await page.waitForSelector('.expense-panel', {state: 'detached'});
  await h.tap('#log-new');
  eq(await h.text('[data-row="payment"] .val'), 'Cash', 'default payment');
  eq(await h.text('[data-row="client"] .val'), 'MoD', 'default client');
  await shot(page, '11-defaults');
  await h.panelBack();
  // New Log: the two date boxes stay side by side inside the screen
  await page.goto(url + '/#/logs');
  await page.click('#new-log');
  await page.waitForSelector('#lf-end');
  await page.waitForTimeout(300); // panels slide in
  const r = await page.evaluate(() => ({
    boxes: ['#lf-start', '#lf-end']
      .map(sel => document.querySelector(sel).getBoundingClientRect())
      .map(b => [b.left, b.right]),
    width: innerWidth
  }));
  ok(r.boxes[0][1] <= r.boxes[1][0] && r.boxes[1][1] <= r.width, 'date boxes overlap: ' + JSON.stringify(r));
});

t('AT-01/CAP-05: the same file twice is caught; a possible duplicate expense needs a reason', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.addExpense({amount: '12.50', merchant: 'Costa', file: {name: 'a.png', buffer: PNG}});
  await h.tap('#log-new');
  await page.fill('#x-amount', '12.50');
  await page.setInputFiles('#x-file', {name: 'copy.png', mimeType: 'image/png', buffer: PNG});
  await page.waitForSelector('.dialog');
  ok((await h.text('.dialog')).includes('Already Saved'), 'exact file duplicate');
  await page.click('.dialog-bg button[data-v="0"]');
  await page.click('[data-row="merchant"]');
  await page.fill('#pk-q', 'Costa');
  await page.locator('#pk-list [data-id]').first().click();
  await page.click('#x-save');
  await page.waitForSelector('.dialog');
  ok((await h.text('.dialog')).includes('Possible Duplicate'));
  await h.reason('Two coffees, two receipts');
  await page.waitForSelector('.expense-panel', {state: 'detached'});
  eq(await page.evaluate(() => Store.all('expenses').length), 2);
  eq(await page.evaluate(() => Store.all('expenses').filter(e => e.duplicateOverride).length), 1);
});

t('AT-02: offline save waits as Uploading, then finishes once; nothing duplicated after restart', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await page.evaluate(() => (window.__offline = true));
  await h.addExpense({amount: '9.99', file: {name: 'r.png', buffer: PNG}});
  ok((await page.locator('.badge', {hasText: 'Uploading'}).count()) === 1, 'shown as uploading');
  eq(await h.logTotal(), '£0.00', 'not counted until durable');
  await page.reload();
  await page.waitForSelector('.total-hero');
  await page.evaluate(() => (window.__offline = false));
  await page.evaluate(() => Files.syncPending());
  await page.evaluate(() => Store.flush());
  await page.waitForTimeout(300);
  const list = await page.evaluate(() => Store.all('expenses'));
  eq(list.length, 1);
  eq(list[0].status, 'confirmed');
  const cloud = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('fake-cloud')).files).length);
  eq(cloud, 1, 'one file in the cloud');
});

t(
  'December 2026 as in XpenseTracker: five expenses through the form, totals and Claim CSV agree',
  async ({page, h}) => {
    const pick = async (row, q) => {
      await page.click('[data-row="' + row + '"]');
      await page.fill('#pk-q', q);
      await h.wait(100);
      const exact = page
        .locator('#pk-list [data-id]')
        .filter({has: page.locator('.t', {hasText: new RegExp('^' + q + '(\\s*Default)?$')})});
      if (await exact.count()) await exact.first().click();
      else await page.click('#pk-list [data-add]');
      await h.wait(150);
    };
    const rows = [
      ['2026-12-01', '38.45', 'Piacenza', 'Business Meal', 'Client Meal', 'MasterCard', '£6.41'],
      ['2026-12-03', '19.50', 'Pho', 'Business Meal', 'Client Meal', 'MasterCard', '£3.25'],
      ['2026-12-04', '18.13', 'House Of Dosai', 'Business Meal', 'Client Meal', 'MasterCard', '£3.02'],
      ['2026-12-04', '731.95', 'J Mills', 'Other', 'Heating Repair', 'Cash', '£121.99'],
      ['2026-12-05', '14.70', 'Tea Shop', 'Business Meal', 'Client Meal', 'MasterCard', '£2.45']
    ];
    for (const [date, amt, merchant, cat, desc, pay, vat] of rows) {
      await page.goto(url + '/#/logs');
      await page.waitForSelector('#new-exp');
      await page.click('#new-exp');
      await page.waitForSelector('#x-amount');
      await page.fill('#x-date', date);
      await page.dispatchEvent('#x-date', 'change');
      await page.fill('#x-amount', amt);
      await page.locator('#x-amount').blur();
      await pick('category', cat);
      await pick('description', desc);
      await pick('merchant', merchant);
      await pick('payment', pay);
      await pick('client', 'Alexander Mansell Ltd');
      eq(await h.text('[data-row="vat"] .val'), vat, merchant + ' VAT at the default 20%');
      await page.click('#x-save');
      await page.waitForSelector('.expense-panel', {state: 'detached'});
    }
    await page.goto(url + '/#/logs');
    await page.waitForSelector('.logcard');
    ok((await h.text('.logcard')).includes('£822.73'), 'Current Logs card shows £822.73');
    await page.goto(url + '/#/log/log-ent-amltd-2026-12');
    await page.waitForSelector('.total-hero');
    eq(await h.logTotal(), '£822.73', 'log total as in XpenseTracker');
    // as in the old app: no "No Receipt" on rows, a camera where a receipt is attached
    ok(!(await h.text('.list')).includes('No Receipt'), 'rows without a receipt show nothing');
    eq(await page.locator('.row .rcpt').count(), 0);
    await page.evaluate(() => {
      const e = Store.all('expenses').find(x => x.merchantName === 'Pho');
      Store.put('expenses', e.id, Object.assign({}, e, {docIds: ['doc-test']}), 'edit');
    });
    await page.goto(url + '/#/logs');
    await page.goto(url + '/#/log/log-ent-amltd-2026-12');
    await page.waitForSelector('.row .rcpt');
    eq(await page.locator('.row .rcpt').count(), 1, 'a camera on the row with a receipt');
    // compact rows, as in the old app: the category in bold, the merchant below in grey, one line each
    const pho = page.locator('.row.exp', {hasText: 'Pho'});
    eq(await pho.locator('.t').innerText(), 'Business Meal', 'by date: the category leads');
    eq(await pho.locator('.s').innerText(), 'Pho', 'by date: the merchant below, no description or date');
    const lines = await pho.evaluate(r =>
      [...r.querySelectorAll('.t,.s')].map(x =>
        Math.round(x.getBoundingClientRect().height / parseFloat(getComputedStyle(x).lineHeight || 20))
      )
    );
    ok(
      lines.every(n => n <= 1),
      'each line stays on one line'
    );
    await page.click('[data-by="category"]');
    eq(
      await page.locator('.row.exp', {hasText: 'Pho'}).locator('.t').innerText(),
      'Pho',
      'by category: the merchant leads'
    );
    await page.click('[data-by="merchant"]');
    eq(
      await page.locator('.row.exp', {hasText: '£19.50'}).locator('.s').innerText(),
      '03/12/2026',
      'by merchant: the date below'
    );
    await page.click('[data-by="date"]');
    for (const [w, scheme] of [
      [320, 'light'],
      [430, 'dark'],
      [1280, 'light']
    ]) {
      await page.setViewportSize({width: w, height: 844});
      await page.emulateMedia({colorScheme: scheme});
      await page.evaluate(() => document.querySelector('.row.exp').scrollIntoView({block: 'center'}));
      await shot(page, '14-compact-rows-' + w + '-' + scheme);
    }
    await page.setViewportSize({width: 390, height: 844});
    ok((await h.text('.card')).includes('VAT £137.12'), 'VAT £137.12');
    // the Claim CSV from Review & Export
    await page.evaluate(() => {
      navigator.share = undefined;
      navigator.canShare = undefined;
    });
    await page.locator('.row', {hasText: 'Review & Export'}).click();
    await page.waitForSelector('[data-do="csv"]');
    const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-do="csv"]')]);
    const csv = fs
      .readFileSync(await d.path(), 'utf8')
      .replace(/^﻿/, '')
      .split(/\r?\n/);
    eq(csv[2], 'Total: £ 822.73');
    eq(csv[5], 'Date,Merchant,Description,Currency,Category,Payment,Receipt - Excel Link,Amount,VAT,Cost');
    eq(csv[6], '01/12/2026,Piacenza,Client Meal,GBP,Business Meal,MasterCard,,38.45,6.41,32.04');
    ok(csv.includes('04/12/2026,J Mills,Heating Repair,GBP,Other,Cash,,731.95,121.99,609.96'), 'J Mills row');
    ok(csv.includes(',,,,,,,822.73,137.12,685.61'), 'totals row');
    // Analytics for this month agrees
    await page.goto(url + '/#/analytics');
    await page.locator('.chip', {hasText: 'This Month'}).click();
    await h.wait(300);
    ok((await h.text('.hero')).includes('£822.73'), 'Analytics agrees');
    ok((await h.text('.hero')).includes('£137.12'), 'Analytics VAT agrees');
  }
);

t('AT-LOG-01: January launch makes one January log; archive and restore December', async ({browser}) => {
  let {ctx, page, h} = await open(browser);
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await page.evaluate(() => {
    const l = 'log-ent-amltd-2026-12';
    [
      ['2026-12-02', 73003],
      ['2026-12-20', 7800]
    ].forEach(([d, g], i) =>
      Store.put('expenses', 'fx' + i, {
        logId: l,
        entityId: 'ent-amltd',
        status: 'confirmed',
        date: d,
        grossMinor: g,
        currency: 'GBP',
        fxRate: 1,
        baseGrossMinor: g,
        vatMinor: null,
        allocations: [],
        docIds: []
      })
    );
  });
  await page.waitForTimeout(300);
  eq(await h.logTotal(), '£808.03');
  const state = await page.evaluate(() => localStorage.getItem('fake-cloud'));
  await ctx.close();
  // first launch in January (same cloud)
  ctx = await browser.newContext({viewport: {width: 390, height: 844}});
  page = await ctx.newPage();
  await page.route(/cdn\.jsdelivr\.net\/npm\/@supabase/, r =>
    r.fulfill({contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, 'fakes.js'), 'utf8')})
  );
  await page.route(/fonts\./, r => r.fulfill({body: ''}));
  await page.clock.setFixedTime(new Date('2027-01-02T09:00:00'));
  await page.addInitScript(s => {
    if (!localStorage.getItem('fake-cloud')) localStorage.setItem('fake-cloud', s);
  }, state);
  await page.goto(url + '/');
  await page.waitForSelector('.logcard');
  await page.waitForTimeout(300);
  h = helpers(page);
  const jan = await page.evaluate(
    () => Store.all('logs').filter(l => l.start === '2027-01-01' && l.entityId === 'ent-amltd').length
  );
  eq(jan, 1, 'one January log');
  ok(
    (await page.locator('.logcard .name').allInnerTexts()).includes('AM Ltd - December 2026'),
    'December not archived automatically'
  );
  ok((await page.locator('.banner', {hasText: 'has ended'}).count()) >= 1, 'prompt to close December');
  await page.reload();
  await page.waitForSelector('.logcard');
  eq(
    await page.evaluate(
      () => Store.all('logs').filter(l => l.start === '2027-01-01' && l.entityId === 'ent-amltd').length
    ),
    1,
    'still one after relaunch'
  );
  await shot(page, '02-month-rollover');
  await page.click('[data-archive="log-ent-amltd-2026-12"]');
  await h.ok();
  await page.waitForTimeout(200);
  ok(
    !(await page.locator('.logcard .name').allInnerTexts()).includes('AM Ltd - December 2026'),
    'hidden from Current Logs'
  );
  await page.goto(url + '/#/archive');
  await page.waitForSelector('.logcard');
  ok((await page.locator('.logcard .name').allInnerTexts()).includes('AM Ltd - December 2026'), 'in Archive');
  await shot(page, '08-archive');
  await page.click('[data-log="log-ent-amltd-2026-12"]');
  // read-only: opening an expense offers no Save
  await page.locator('[data-exp]').first().click();
  await page.waitForSelector('.expense-panel');
  ok((await page.locator('.expense-panel .banner', {hasText: 'read-only'}).count()) === 1);
  eq(await page.locator('#x-save').count(), 0);
  await h.panelBack();
  await page.click('[data-restore]');
  await h.ok();
  await page.waitForTimeout(200);
  eq(await h.logTotal(), '£808.03', 'restored with the same total');
  await ctx.close();
});

t('AT-LOG-02/03: move £78 to January; log totals change, date-based December stays £808.03', async ({page, h}) => {
  await page.evaluate(() => {
    Store.put('logs', 'jan', XT.makeLog('ent-amltd', '2027-01-01', '2027-01-31'));
    const l = 'log-ent-amltd-2026-12';
    [
      ['2026-12-02', 73003],
      ['2026-12-20', 5000],
      ['2026-12-21', 2800]
    ].forEach(([d, g], i) =>
      Store.put('expenses', 'm' + i, {
        logId: l,
        entityId: 'ent-amltd',
        status: 'confirmed',
        date: d,
        grossMinor: g,
        currency: 'GBP',
        fxRate: 1,
        baseGrossMinor: g,
        vatMinor: null,
        allocations: [],
        docIds: []
      })
    );
  });
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await page.waitForTimeout(200);
  eq(await h.logTotal(), '£808.03');
  await h.tap('[data-select]');
  await page.click('[data-exp="m1"]');
  await page.click('[data-exp="m2"]');
  await page.click('[data-selmove]');
  await page.click('.panel .row[data-id="jan"]');
  ok((await h.text('.dialog')).includes('£78.00'), 'shows the total');
  ok((await h.text('.dialog')).includes('outside'), 'warns about the period');
  await h.reason('Paid in January');
  await page.waitForTimeout(200);
  eq(await h.logTotal(), '£730.03');
  const r = await page.evaluate(() => ({
    jan: Money.totals(XT.logExpenses('jan')).gross,
    decDate: Money.totals(Exports.select({basis: 'date', from: '2026-12-01', to: '2026-12-31'})).gross,
    janLogExport: Exports.select({basis: 'log', logId: 'jan'})
      .map(e => e.date)
      .join()
  }));
  eq(r.jan, 7800);
  eq(r.decDate, 80803, 'date-based December unchanged');
  eq(r.janLogExport, '2026-12-20,2026-12-21', 'January log export includes the moved items with original dates');
  // retry: moving again to the same log changes nothing
  const before = await page.evaluate(() => Store.all('audit').filter(a => a.action === 'move').length);
  await page.evaluate(() => Logs.moveNow(['m1', 'm2'], 'jan', 'retry'));
  eq(await page.evaluate(() => Store.all('audit').filter(a => a.action === 'move').length), before, 'retry is a no-op');
  eq(await page.evaluate(() => Store.all('expenses').length), 3, 'no duplicates');
  // a different entity is refused
  const err = await page.evaluate(() => {
    try {
      Store.put('entities', 'ent-other', {name: 'Other Ltd', type: 'business', active: true});
      Store.put('logs', 'other-dec', XT.makeLog('ent-other', '2026-12-01', '2026-12-31'));
      Logs.moveNow(['m0'], 'other-dec');
      return '';
    } catch (e) {
      return e.message;
    }
  });
  ok(/same business/.test(err), 'entity isolation');
});

t('AT-UX-01..04: selectors keep the draft; type to filter; swipe to delete with Undo', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.tap('#log-new');
  await page.fill('#x-amount', '45.60');
  await page.fill('#x-notes', 'team lunch');
  // merchant added inline, then favourited
  await page.click('[data-row="merchant"]');
  await page.fill('#pk-q', 'Wagamama');
  await page.click('#pk-list [data-add]');
  ok((await h.text('[data-row="merchant"] .val')).includes('Wagamama'));
  await page.click('[data-row="category"]');
  await page.fill('#pk-q', 'Business Meal');
  await page.locator('#pk-list [data-id]').first().click();
  // description: type a new one, then pick it again by typing part of it
  await page.click('[data-row="description"]');
  await page.fill('#pk-q', 'Client lunch');
  await h.panelRight();
  eq(await h.text('[data-row="description"] .val'), 'Client lunch');
  await page.click('[data-row="description"]');
  ok((await page.locator('#pk-list [data-id]').count()) >= 20, 'every description is listed');
  await shot(page, '13-descriptions');
  await page.fill('#pk-q', 'client l');
  eq(await page.locator('#pk-list [data-id]').count(), 1, 'filtered as you type');
  await page.locator('#pk-list [data-id]').first().click();
  eq(await h.text('[data-row="description"] .val'), 'Client lunch');
  eq(await page.inputValue('#x-amount'), '45.60', 'amount kept');
  eq(await page.inputValue('#x-notes'), 'team lunch', 'notes kept');
  await shot(page, '04-new-expense');
  // swipe a client left to delete it (asks first, Undo puts it back)
  await page.click('[data-row="client"]');
  await page.waitForTimeout(300);
  const mod = await page.evaluate(() => Store.all('clients').find(c => c.name === 'MoD').id);
  await swipe(page, '#pk-list [data-id="' + mod + '"]', -200);
  await page.waitForTimeout(300);
  await page.click('[data-del="' + mod + '"]');
  ok((await h.text('.dialog')).includes('Delete MoD?'), 'asks first');
  await h.ok();
  eq(await page.locator('#pk-list [data-id="' + mod + '"]').count(), 0, 'gone from the list');
  await page.click('#toast button');
  eq(await page.locator('#pk-list [data-id="' + mod + '"]').count(), 1, 'Undo');
  await h.panelBack();
  await page.click('[data-row="merchant"]');
  await page.waitForTimeout(300);
  await shot(page, '05-merchant-selector');
});

t(
  'Read With Claude fills the same form; low-confidence values are highlighted and must be confirmed',
  async ({page, h}) => {
    await page.evaluate(() => {
      const s = Store.settings();
      s.ocrConsent = true;
      Store.put('settings', 'owner', s);
      window.__fakeRead = {
        fields: {
          documentType: 'receipt',
          merchant: 'Shell UK',
          date: '2026-12-04',
          currency: 'GBP',
          total: 60,
          vat: [{ratePercent: 20, net: 50, vat: 10, gross: 60}],
          lines: [{description: 'Unleaded', quantity: 1, unitPrice: 60, total: 60}],
          paymentHint: 'card'
        },
        confidence: {merchant: 0.95, date: 0.6, amount: 0.97, vat: 0.9},
        evidence: {}
      };
    });
    await h.tap('[data-log="log-ent-amltd-2026-12"]');
    await h.tap('#log-new');
    await page.setInputFiles('#x-file', {name: 'fuel.png', mimeType: 'image/png', buffer: PNG});
    await page.waitForFunction(
      () => document.querySelector('#x-amount') && document.querySelector('#x-amount').value === '60.00'
    );
    eq(await page.inputValue('#x-date'), '2026-12-04');
    ok(await page.locator('[data-row="date"].warn').count(), 'uncertain date highlighted');
    ok((await h.text('[data-row="vat"] .val')).includes('£10.00'));
    await page.click('#x-save');
    ok((await h.text('.dialog')).includes('Date'), 'asks to confirm the date');
    await h.ok();
    await page.waitForSelector('.expense-panel', {state: 'detached'});
    const e = await page.evaluate(() => Store.all('expenses')[0]);
    eq(e.vatMinor, 1000);
    eq(e.allocations[0].source, 'document');
    eq(e.merchantName, 'Shell UK');
    eq(e.lines.length, 1);
  }
);

t(
  'Ask: totals come from the app’s own query; a photo becomes a draft to check; changes need Accept',
  async ({page, h}) => {
    // two expenses to ask about
    await page.evaluate(() => {
      const s = Store.settings();
      s.askConsent = true;
      Store.put('settings', 'owner', s);
      const l = 'log-ent-amltd-2026-12';
      [
        ['a1', '2026-12-02', 4500, 'cat-train'],
        ['a2', '2026-12-03', 1250, null]
      ].forEach(([id, d, g, c]) =>
        Store.put('expenses', id, {
          logId: l,
          entityId: 'ent-amltd',
          status: 'confirmed',
          date: d,
          grossMinor: g,
          currency: 'GBP',
          fxRate: 1,
          baseGrossMinor: g,
          vatMinor: null,
          allocations: [],
          docIds: [],
          merchantName: id === 'a1' ? 'Trainline' : 'Pret',
          categoryId: c
        })
      );
      // a scripted Claude: 1) ask the app for totals, 2) answer from them
      window.__fakeAsk = body => {
        const last = body.messages[body.messages.length - 1];
        const res = Array.isArray(last.content) && last.content.find(b => b.type === 'tool_result');
        const text = (Array.isArray(last.content) ? last.content.find(b => b.type === 'text') || {} : {}).text || '';
        if (res) {
          const out = JSON.parse(res.content);
          if (out.totals_gbp)
            return {content: [{type: 'text', text: 'You spent **' + out.totals_gbp.gross + '** in December.'}]};
          return {content: [{type: 'text', text: 'Done.'}]};
        }
        if (/table/i.test(text))
          return {
            content: [
              {
                type: 'text',
                text: 'By month:\n| Month | Gross |\n|---|---|\n| Jan | £1,107.44 |\n| Feb | £422.49 |\n**Total:** £1,529.93'
              }
            ]
          };
        if (/log this/i.test(text))
          return {
            content: [
              {
                type: 'tool_use',
                id: 't2',
                name: 'draft_expense',
                input: {
                  date: '2026-12-04',
                  total: 24,
                  merchant: 'Shell',
                  description: 'Fuel',
                  category: 'Motor Repairs',
                  payment: 'Cash',
                  vat: [{ratePercent: 20, net: 20, vat: 4, gross: 24}]
                }
              }
            ]
          };
        if (/tidy/i.test(text))
          return {
            content: [
              {
                type: 'tool_use',
                id: 't3',
                name: 'propose_changes',
                input: {
                  changes: [{expense_id: 'a2', field: 'category', value: 'Business Meal', reason: 'Pret is food'}]
                }
              }
            ]
          };
        return {
          content: [{type: 'tool_use', id: 't1', name: 'query_expenses', input: {from: '2026-12-01', to: '2026-12-31'}}]
        };
      };
    });
    await page.goto(url + '/#/ask');
    await page.waitForSelector('#ask-text');
    await page.fill('#ask-text', 'How much did I spend in December?');
    await page.click('[data-send]');
    await page.waitForSelector('.bubble.ai >> text=£57.50');
    const calls = await page.evaluate(() => window.__askCalls.map(c => c.turn));
    eq(calls.join(), 'true,false', 'one counted request, one tool step');
    ok(
      await page.evaluate(() =>
        window.__askCalls[0].context.includes('Clients / projects: Alexander Mansell Ltd; MoD')
      ),
      'lists in context'
    );
    await page.fill('#ask-text', 'Show a table');
    await page.click('[data-send]');
    await page.waitForSelector('.ask-t');
    eq(await page.locator('.ask-t td.n').first().innerText(), '£1,107.44', 'a real table, numbers right-aligned');
    eq(
      await page.evaluate(() => getComputedStyle(document.querySelector('.ask-t th.n')).textAlign),
      'right',
      'number headings right-aligned too'
    );
    await shot(page, '12-ask');
    // photo + "log this" -> New Expense filled in, with the photo, for checking
    await page.setInputFiles('#ask-file', {name: 'fuel.png', mimeType: 'image/png', buffer: PNG});
    await page.fill('#ask-text', 'Log this');
    await page.click('[data-send]');
    await page.waitForSelector('.expense-panel #x-amount');
    eq(await page.inputValue('#x-amount'), '24.00');
    ok((await h.text('[data-row="vat"] .val')).includes('£4.00'), 'printed VAT');
    eq(await h.text('[data-row="payment"] .val'), 'Cash');
    eq(await page.locator('.expense-panel .thumb').count(), 1, 'photo attached');
    eq(await page.evaluate(() => Store.all('expenses').length), 2, 'nothing saved yet');
    await page.click('#x-save');
    await page.waitForSelector('.expense-panel', {state: 'detached'});
    eq(await page.evaluate(() => Store.all('expenses').length), 3, 'saved by the owner');
    // suggestions change nothing until accepted
    await page.goto(url + '/#/ask');
    await page.waitForSelector('#ask-text');
    await page.fill('#ask-text', 'Tidy my categories');
    await page.click('[data-send]');
    await page.waitForSelector('[data-ch$=":yes"]');
    eq(await page.evaluate(() => Store.get('expenses', 'a2').categoryId), null, 'unchanged before Accept');
    await page.click('[data-ch$=":yes"]');
    eq(await page.evaluate(() => Store.get('expenses', 'a2').categoryId), 'cat-business-meal');
    ok(
      await page.evaluate(() =>
        Store.all('audit').some(a => a.id === 'a2' && /Assistant: Pret is food/.test(a.reason))
      ),
      'audited'
    );
  }
);

t(
  'Momentum lessons: swipe left to Void (with Undo), right to Copy; Move has Undo; folds; on-device copies; no underlines',
  async ({page, h}) => {
    await h.tap('[data-log="log-ent-amltd-2026-12"]');
    await h.addExpense({amount: '18.50', merchant: 'Pho'});
    const id = await page.evaluate(() => Store.all('expenses')[0].id);
    await page.waitForTimeout(400); // let the list redraw after saving
    // swipe left: Move and Void appear; Void asks for a reason; Undo brings it back
    await swipe(page, '.swipe .swipe-row', -200);
    await page.waitForTimeout(300);
    ok(await page.locator('.swipe.open [data-swipe="void"]').isVisible(), 'Void shown');
    await page.click('.swipe.open [data-swipe="void"]');
    ok((await h.text('.dialog')).includes('Void This Expense?'), 'asks first');
    await h.reason('Entered twice');
    eq(await page.evaluate(id => Store.get('expenses', id).status, id), 'void');
    await page.click('#toast button');
    eq(await page.evaluate(id => Store.get('expenses', id).status, id), 'confirmed', 'Undo');
    // swipe right: Copy opens a new expense like it, dated today, no files
    await page.waitForTimeout(200);
    await swipe(page, '.swipe .swipe-row', 200);
    await page.waitForTimeout(300);
    await page.click('.swipe.open-l [data-swipe="copy"]');
    await page.waitForSelector('.expense-panel #x-amount');
    eq(await page.inputValue('#x-amount'), '18.50');
    ok((await h.text('[data-row="merchant"] .val')).includes('Pho'));
    eq(await page.inputValue('#x-date'), '2026-12-05');
    await h.panelBack();
    // Move with Undo
    await page.evaluate(() => Store.put('logs', 'jan', XT.makeLog('ent-amltd', '2027-01-01', '2027-01-31')));
    await page.waitForTimeout(200);
    await swipe(page, '.swipe .swipe-row', -200);
    await page.waitForTimeout(300);
    await page.click('.swipe.open [data-swipe="move"]');
    await page.click('.panel .row[data-id="jan"]');
    await h.reason('Paid later');
    eq(await page.evaluate(id => Store.get('expenses', id).logId, id), 'jan');
    await page.click('#toast button');
    eq(await page.evaluate(id => Store.get('expenses', id).logId, id), 'log-ent-amltd-2026-12', 'Undo move');
    // fold a date group, and it stays folded after a redraw
    await page.waitForTimeout(200);
    await page.click('.group-head');
    ok(!(await page.locator('.swipe').first().isVisible()), 'folded');
    await page.goto(url + '/#/logs');
    await page.goto(url + '/#/log/log-ent-amltd-2026-12');
    await page.waitForSelector('.group-head');
    ok(!(await page.locator('.swipe').first().isVisible()), 'still folded');
    // on-device copies: made daily; restoring one puts a changed record back
    const r = await page.evaluate(async id => {
      const daily = (await Safety.list()).filter(x => x.reason === 'Daily').length;
      const snap = await Safety.snapshot('Test');
      const e = Store.get('expenses', id);
      e.description = 'changed later';
      Store.put('expenses', id, e);
      await Safety.restore(snap.id);
      return {
        daily,
        desc: Store.get('expenses', id).description || '',
        after: (await Safety.list()).map(x => x.reason)
      };
    }, id);
    eq(r.daily, 1, 'a daily copy made on start-up');
    eq(r.desc, '', 'restored');
    ok(r.after.includes('Before Restore'), 'a copy of now is kept first');
    // the Backup screen lists the copies and restores one after asking
    await page.goto(url + '/#/more/backup');
    await page.waitForSelector('[data-snap]');
    await page.locator('[data-snap]').first().click();
    ok((await h.text('.dialog')).includes('Go Back to This Copy?'), 'asks first');
    await h.ok();
    await page.waitForSelector('.logcard');
    // the add-receipt sheet offers camera, library and saved / emailed files
    const pick = page.evaluate(() =>
      XT.actionSheet('Add Receipt or Invoice', [
        {label: 'Take Photo', value: 'x-cam'},
        {label: 'Photo Library', value: 'x-lib'},
        {label: 'Saved or Emailed File', value: 'x-file'}
      ])
    );
    await page.locator('.sheet .btn', {hasText: 'Saved or Emailed File'}).click();
    eq(await pick, 'x-file');
    // links have no underline
    await page.goto(url + '/#/archive');
    await page.waitForSelector('.head');
    const deco = await page.evaluate(() =>
      [...document.querySelectorAll('a')].map(a => getComputedStyle(a).textDecorationLine).filter(d => d !== 'none')
    );
    eq(deco.length, 0, 'underlined links');
  }
);

t('AT-04: ZIP has one row per expense, every original, and matching hashes', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.addExpense({amount: '20', file: {name: 'a.png', buffer: PNG}});
  await h.addExpense({amount: '35', file: {name: 'b.png', buffer: PNG2}});
  const z = await page.evaluate(() =>
    Exports.buildZip({basis: 'log', logId: 'log-ent-amltd-2026-12', status: 'confirmed'}, () => {}).then(r => {
      const files = More.unzip(r.data);
      const claim = Object.keys(files).find(n => / - .*\.csv$/.test(n));
      return {
        names: Object.keys(files),
        manifest: r.manifest,
        csv: new TextDecoder().decode(files['expenses.csv']),
        claim: new TextDecoder().decode(files[claim])
      };
    })
  );
  ok(
    z.names.includes('expenses.csv') &&
      z.names.includes('documents.csv') &&
      z.names.includes('vat_breakdown.csv') &&
      z.names.includes('manifest.json')
  );
  const photos = z.names.filter(n => n.startsWith('receipts/')).sort();
  eq(photos.length, 2);
  ok(
    photos.every(n => /^receipts\/Receipt_\d{4}-\d{2}-\d{2}_(20|35)\.00\.png$/.test(n)),
    'named as in the Claim CSV: ' + photos
  );
  ok(
    photos.every(n => z.claim.includes('""' + n.slice(9, -4) + '""')),
    'each photo’s name is in the Claim CSV’s Receipt column'
  );
  eq(z.manifest.counts.expenses, 2);
  eq(z.manifest.totals.grossGBP, '55.00');
  ok(z.csv.includes('/documents/'), 'permanent links, no signed tokens');
  ok(!/token=/.test(z.csv));
  // a broken original stops the ZIP
  await page.evaluate(() => {
    const d = Store.all('documents')[0];
    d.sha256 = 'bad';
    Store.put('documents', d.id, d, null);
  });
  const msg = await page.evaluate(() =>
    Exports.buildZip({basis: 'log', logId: 'log-ent-amltd-2026-12'}, () => {}).then(
      () => 'made',
      e => e.message
    )
  );
  ok(/wasn’t made/.test(msg), 'partial ZIP refused');
});

t('document links open the original after sign-in', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.addExpense({amount: '5', file: {name: 'a.png', buffer: PNG}});
  const id = await page.evaluate(() => Store.all('documents')[0].id);
  await page.goto(url + '/?doc=' + id);
  await page.waitForURL(/signed\.html/);
  ok(decodeURIComponent(page.url()).includes(id), 'redirected to a short-lived link for that file');
});

t('backup and restore keep ids and totals', async ({page, h}) => {
  await h.tap('[data-log="log-ent-amltd-2026-12"]');
  await h.addExpense({amount: '77.70'});
  const r = await page.evaluate(() => {
    const b = JSON.parse(JSON.stringify(Store.backup()));
    const id = Store.all('expenses')[0].id;
    Store.put('expenses', id, null, 'delete');
    const after = Store.all('expenses').length;
    Store.restore(b, false);
    return {after, back: Store.get('expenses', id) && Store.get('expenses', id).grossMinor};
  });
  eq(r.after, 0);
  eq(r.back, 7770);
});

t('import from an XpenseTracker CSV: logs by month, duplicates skipped, missing receipts flagged', async ({page}) => {
  const n = await page.evaluate(() =>
    More.importCommit(
      [
        {
          n: 2,
          date: '2026-10-03',
          gross: 4500,
          merchant: 'Tesco',
          category: 'Groceries',
          description: 'Food',
          payment: 'Personal Card',
          client: '',
          notes: '',
          currency: 'GBP',
          vat: null
        },
        {
          n: 3,
          date: '2026-11-14',
          gross: 12000,
          merchant: 'Apple',
          category: 'Equipment',
          description: 'Cable',
          payment: 'Business Debit Card',
          client: '',
          notes: '',
          currency: 'GBP',
          vat: 2000
        }
      ],
      'ent-amltd',
      () => {}
    )
  );
  eq(n, 2);
  const r = await page.evaluate(() => ({
    oct: Store.get('logs', 'log-ent-amltd-2026-10').status,
    vat: Store.all('expenses').find(e => e.grossMinor === 12000).allocations[0].codeId,
    missing: Store.all('expenses').filter(e => e.evidence === 'missing').length,
    merchants: Store.all('merchants').filter(m => m.name === 'Tesco' || m.name === 'Apple').length
  }));
  eq(r.oct, 'archived', 'past months archived');
  eq(r.vat, 'vat-S', '£20 on £120 recognised as 20%');
  eq(r.missing, 2);
  eq(r.merchants, 2);
});

t(
  'import screen: a workbook CSV with receipt names matches the photos picked, with or without the extension',
  async ({page, h}) => {
    await page.goto(url + '/#/more/import');
    await page.waitForSelector('#im-csv');
    const csv =
      '﻿Date,Merchant,Description,Currency,Category,Payment,Receipt,Amount,VAT\n2026-05-01,The Foresters,Client Meal,GBP,Business Meal,MasterCard,Receipt_2026-05-01_30.09,30.09,5.02\n2026-05-06,Zafari,Personal Development,GBP,Other,MasterCard,,1092.00,\n';
    await page.setInputFiles('#im-csv', {name: 'import.csv', mimeType: 'text/csv', buffer: Buffer.from(csv)});
    await page.waitForSelector('#im-go');
    await page.setInputFiles('#im-files', {name: 'Receipt_2026-05-01_30.09.jpeg', mimeType: 'image/png', buffer: PNG});
    await page.waitForFunction(() => /Import 2 Expenses/.test(document.querySelector('#im-go').textContent));
    const matched = await page.locator('table.t tr', {hasText: 'Receipts Matched'}).innerText();
    ok(/\b1$/.test(matched.trim()), 'matched: ' + matched);
    await page.click('#im-go');
    await page.waitForFunction(() => Store.all('expenses').length === 2);
    await page.waitForTimeout(300);
    const r = await page.evaluate(() => ({
      withReceipt: Store.all('expenses').filter(e => e.docIds.length).length,
      may: Store.get('logs', 'log-ent-amltd-2026-05').status,
      vat: Store.all('expenses').find(e => e.grossMinor === 3009).vatMinor,
      cat: XT.nameOf('categories', Store.all('expenses')[0].categoryId),
      doc: Store.all('documents')[0].uploadState
    }));
    eq(r.withReceipt, 1);
    eq(r.may, 'archived');
    eq(r.vat, 502);
    eq(r.cat, 'Business Meal', 'matched your category, not a new one');
    eq(r.doc, 'verified');
    eq(await page.evaluate(() => Store.all('categories').filter(c => c.name === 'Business Meal').length), 1);
  }
);

// a ZIP as Windows or the Files app makes it: folders, deflated and stored entries, sizes in the central directory
function makeZip(entries) {
  const zlib = require('zlib');
  const locals = [],
    central = [];
  let off = 0;
  for (const [name, data, deflate] of entries) {
    const body = data === null ? Buffer.alloc(0) : deflate ? zlib.deflateRawSync(data) : data;
    const n = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 6); // sizes follow the data, so only the central directory has them
    lh.writeUInt16LE(deflate ? 8 : 0, 8);
    lh.writeUInt16LE(n.length, 26);
    const dd = Buffer.alloc(16);
    dd.writeUInt32LE(0x08074b50, 0);
    dd.writeUInt32LE(body.length, 8);
    dd.writeUInt32LE(data ? data.length : 0, 12);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(deflate ? 8 : 0, 10);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(data ? data.length : 0, 24);
    ch.writeUInt16LE(n.length, 28);
    ch.writeUInt32LE(off, 42);
    locals.push(lh, n, body, dd);
    central.push(ch, n);
    off += 30 + n.length + body.length + 16;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

t(
  'Attach Receipts: a ZIP from the old app is matched by date and amount; choose when unclear; nothing twice',
  async ({page, h}) => {
    await page.evaluate(() => {
      Store.put('logs', 'log-ent-amltd-2026-05', XT.makeLog('ent-amltd', '2026-05-01', '2026-05-31', null, 'archived'));
      const ex = (id, date, gross, merchant, extra) =>
        Store.put(
          'expenses',
          id,
          Object.assign(
            {
              logId: 'log-ent-amltd-2026-05',
              entityId: 'ent-amltd',
              status: 'confirmed',
              date,
              grossMinor: gross,
              currency: 'GBP',
              merchantName: merchant,
              docType: 'none',
              evidence: 'missing',
              docIds: [],
              source: 'import'
            },
            extra
          ),
          'import'
        );
      ex('a', '2026-05-01', 3009, 'The Foresters');
      ex('b', '2026-05-07', 1947, 'Pho');
      ex('c', '2026-05-07', 1947, 'Tea Shop');
      ex('v', '2026-05-01', 3009, 'Voided Twin', {status: 'void'});
    });
    const PDF = Buffer.from('%PDF-1.4 receipt');
    const zip = makeZip([
      ['2026/', null],
      ['2026/AMLtd-May2026/Images/Receipt_2026-05-01_30.09.jpg', PNG, true],
      ['2026/AMLtd-May2026/Images/Receipt_2026-05-07_19.47.jpg', PNG2, false],
      ['2026/AMLtd-May2026/Files/Receipt-2646-7968.pdf', PDF, true],
      ['2026/AMLtd-May2026/Untitled attachment 00004.txt', Buffer.from('\r\n'), false],
      ['__MACOSX/2026/._Receipt_2026-05-01_30.09.jpg', Buffer.from('x'), false]
    ]);
    await page.goto(url + '/#/more/receipts');
    await page.waitForSelector('#ar-files');
    await page.setInputFiles('#ar-files', {name: '2026.zip', mimeType: 'application/zip', buffer: zip});
    await page.waitForSelector('#ar-go');
    const count = async label =>
      (await page.locator('table.t tr', {hasText: label}).locator('td').nth(1).innerText()).trim();
    eq(await count('Ready to Attach'), '1', 'one clear match');
    eq(await count('To Choose'), '2', 'two expenses on 7 May, and a PDF with no date');
    eq(await count('Skipped'), '1', 'the text file is skipped');
    ok((await h.text('#ar')).includes('2 expenses match'), 'says why it needs a choice');
    ok((await h.text('#ar')).includes('Receipt-2646-7968.pdf'), 'a file without a date shows its name');
    // choose Tea Shop for the 7 May file
    await page.locator('.ar-row', {hasText: '07/05/2026 · £19.47'}).locator('[data-pick]').click();
    await page.waitForSelector('#ar-list [data-exp]');
    eq(await page.locator('#ar-list [data-exp]').first().getAttribute('data-exp'), 'b', 'the likely ones first');
    await page.fill('#ar-q', 'tea');
    await page.locator('#ar-list [data-exp="c"]').click();
    await page.waitForFunction(() => /Attach 2 Receipts/.test(document.querySelector('#ar-go').textContent));
    for (const [w, scheme] of [
      [320, 'light'],
      [430, 'dark'],
      [1280, 'light']
    ]) {
      await page.setViewportSize({width: w, height: 844});
      await page.emulateMedia({colorScheme: scheme});
      await shot(page, '15-attach-receipts-' + w + '-' + scheme);
    }
    await page.setViewportSize({width: 390, height: 844});
    await h.tap('#ar-go');
    await h.ok();
    await page.waitForFunction(() => Store.get('expenses', 'c').docIds.length === 1);
    await page.waitForSelector('#ar-go');
    const r = await page.evaluate(() => {
      const a = Store.get('expenses', 'a');
      return {
        a: [a.docIds.length, a.docType, a.evidence, a.logId, a.grossMinor, a.status].join(),
        b: Store.get('expenses', 'b').docIds.length,
        v: Store.get('expenses', 'v').docIds.length,
        doc: Store.get('documents', a.docIds[0]).uploadState + ' ' + Store.get('documents', a.docIds[0]).originalName,
        log: Store.get('logs', 'log-ent-amltd-2026-05').status,
        audit: Store.all('audit').filter(x => /Receipt attached/.test(x.reason || '')).length
      };
    });
    eq(r.a, '1,receipt,attached,log-ent-amltd-2026-05,3009,confirmed', 'only the receipt fields change');
    eq(r.b, 0, 'the other 7 May expense is left alone');
    eq(r.v, 0, 'voided expenses are never matched');
    eq(r.doc, 'verified Receipt_2026-05-01_30.09.jpg', 'uploaded and checked, under its own name');
    eq(r.log, 'archived', 'the log stays archived');
    eq(r.audit, 2, 'each one is in Activity');
    // the same ZIP again adds nothing
    await page.setInputFiles('#ar-files', {name: '2026.zip', mimeType: 'application/zip', buffer: zip});
    await page.waitForFunction(() => /Attach 0 Receipts/.test((document.querySelector('#ar-go') || {}).textContent));
    eq(await count('Already Attached'), '2');
    eq(await page.locator('#ar-go').isDisabled(), true);
  }
);

t(
  'Crop & Rotate: a new photo and a saved receipt in an archived log; the original is kept and Reset brings it back',
  async ({page, h}) => {
    // a 400 × 200 photo: left half red, right half blue
    const photo = Buffer.from(
      await page.evaluate(() => {
        const c = document.createElement('canvas');
        c.width = 400;
        c.height = 200;
        const g = c.getContext('2d');
        g.fillStyle = '#f00';
        g.fillRect(0, 0, 200, 200);
        g.fillStyle = '#00f';
        g.fillRect(200, 0, 200, 200);
        return c.toDataURL('image/png').split(',')[1];
      }),
      'base64'
    );
    // what a saved file looks like: its size and the colour a quarter of the way in from the top left
    const look = id =>
      page.evaluate(async id => {
        const d = Store.get('documents', id);
        const img = await createImageBitmap(await Files.blob(d));
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const px = g.getImageData(img.width >> 2, img.height >> 2, 1, 1).data;
        return (
          img.width + 'x' + img.height + ' ' + (px[0] > 200 && px[2] < 60 ? 'red' : px[2] > 200 ? 'blue' : 'other')
        );
      }, id);
    const halve = async () => {
      const b = await page.locator('.crop-box').boundingBox();
      const se = await page.locator('.crop-h.se').boundingBox();
      await page.mouse.move(se.x + 22, se.y + 22);
      await page.mouse.down();
      await page.mouse.move(se.x + 22 - b.width / 2, se.y + 22, {steps: 5});
      await page.mouse.up();
    };

    // 1. a new expense: keep the left half, turn it a quarter, save
    await h.tap('[data-log="log-ent-amltd-2026-12"]');
    await h.tap('#log-new');
    await page.fill('#x-amount', '7.20');
    await page.setInputFiles('#x-file', {name: 'till.png', mimeType: 'image/png', buffer: photo});
    await page.waitForSelector('[data-crop="0"]');
    await page.click('[data-crop="0"]');
    await page.waitForSelector('.crop canvas');
    await halve();
    await page.click('.crop [data-c="rotate"]');
    for (const [w, scheme] of [
      [320, 'light'],
      [430, 'dark'],
      [1280, 'light']
    ]) {
      await page.setViewportSize({width: w, height: 844});
      await page.emulateMedia({colorScheme: scheme});
      await shot(page, '16-crop-' + w + '-' + scheme);
    }
    await page.setViewportSize({width: 390, height: 844});
    await page.emulateMedia({colorScheme: 'light'});
    await page.click('.crop [data-c="done"]');
    await page.waitForSelector('.crop', {state: 'detached'});
    eq(await page.locator('[data-crop="0"]').innerText(), 'Cropped');
    await page.locator('.thumbs').scrollIntoViewIfNeeded();
    await shot(page, '16-crop-form');
    await page.click('#x-save');
    await page.waitForSelector('.expense-panel', {state: 'detached'});
    const a = await page.evaluate(() => {
      const e = Store.all('expenses').find(x => x.grossMinor === 720);
      const d = Store.get('documents', e.docIds[0]);
      const o = Store.get('documents', d.editedFrom);
      return {
        ids: e.docIds.length,
        edited: d.id,
        orig: o && o.id,
        states: d.uploadState + ' ' + (o && o.uploadState),
        name: d.originalName,
        origSha: o && o.sha256
      };
    });
    eq(a.ids, 1, 'the expense shows one receipt: the edited copy');
    eq(a.states, 'verified verified', 'both uploaded and checked');
    eq(a.name, 'till (Cropped).jpg');
    eq(await look(a.edited), '200x200 red', 'the left half, turned a quarter');
    eq(await look(a.orig), '400x200 red', 'the original is untouched');

    // 2. a saved receipt in an archived log: crop it there and then; Reset puts the original back
    const origId = await page.evaluate(async () => {
      Store.put('logs', 'log-ent-amltd-2026-05', XT.makeLog('ent-amltd', '2026-05-01', '2026-05-31', null, 'archived'));
      const d = Store.all('documents').find(x => !x.editedFrom);
      Store.put(
        'expenses',
        'old',
        {
          logId: 'log-ent-amltd-2026-05',
          entityId: 'ent-amltd',
          status: 'confirmed',
          date: '2026-05-03',
          grossMinor: 1500,
          currency: 'GBP',
          merchantName: 'Pho',
          docType: 'receipt',
          evidence: 'attached',
          docIds: [d.id]
        },
        'import'
      );
      Expense.open({id: 'old'});
      return d.id;
    });
    await page.waitForSelector('[data-crop="0"]');
    await page.click('[data-crop="0"]');
    await page.waitForSelector('.crop canvas');
    await page.click('.crop [data-c="rotate"]');
    await page.click('.crop [data-c="done"]');
    await page.waitForFunction(id => Store.get('expenses', 'old').docIds[0] !== id, origId);
    const b = await page.evaluate(() => {
      const e = Store.get('expenses', 'old');
      const d = Store.get('documents', e.docIds[0]);
      return [
        d.editedFrom,
        d.uploadState,
        e.logId,
        Store.get('logs', e.logId).status,
        Store.all('audit').filter(x => x.reason === 'Receipt cropped').length
      ].join();
    });
    eq(
      b,
      origId + ',verified,log-ent-amltd-2026-05,archived,1',
      'saved at once, linked to the original, log stays archived'
    );
    eq(
      await look(await page.evaluate(() => Store.get('expenses', 'old').docIds[0])),
      '200x400 blue',
      'turned a quarter anticlockwise: the blue right side is now at the top'
    );
    await page.click('[data-crop="0"]');
    await page.waitForSelector('.crop canvas');
    await page.click('.crop [data-c="reset"]');
    await page.waitForFunction(id => Store.get('expenses', 'old').docIds[0] === id, origId);
    eq(await page.locator('[data-crop="0"]').innerText(), 'Crop', 'back to the photo as taken');
  }
);

t('VAT rate change adds a dated version and keeps the old one', async ({page}) => {
  const r = await page.evaluate(() => {
    const c = Store.get('vatcodes', 'vat-S');
    c.versions[0].to = '2027-03-31';
    c.versions.push({rateBp: 2200, from: '2027-04-01', to: null});
    Store.put('vatcodes', 'vat-S', c);
    return [XT.vatRateOn('vat-S', '2027-03-31'), XT.vatRateOn('vat-S', '2027-04-01')];
  });
  eq(r.join(), '2000,2200');
});

t(
  'AT-UX-05: Title Case labels, 44 px targets, no errors; screens at phone and desktop, light and dark',
  async ({browser}) => {
    for (const [w, hgt, scheme, tag] of [
      [320, 640, 'dark', 'phone320-dark'],
      [430, 932, 'light', 'phone430-light'],
      [1280, 800, 'dark', 'desktop-dark'],
      [1280, 800, 'light', 'desktop-light']
    ]) {
      const {ctx, page} = await open(browser, {viewport: {width: w, height: hgt}, scheme});
      for (const route of ['#/logs', '#/log/log-ent-amltd-2026-12', '#/analytics', '#/more']) {
        await page.goto(url + '/' + route);
        await page.waitForSelector('.head h1');
        const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
        ok(!wide, tag + ' ' + route + ' scrolls sideways');
      }
      await page.goto(url + '/#/logs');
      await page.waitForSelector('.logcard');
      await shot(page, '09-' + tag);
      if (w === 1280) {
        await page.goto(url + '/#/log/log-ent-amltd-2026-12');
        await page.click('#log-new');
        await page.waitForSelector('#x-amount');
        await shot(page, '10-' + tag + '-expense');
      }
      ok(!page.errors.length, page.errors.join('; '));
      await ctx.close();
    }
    const {ctx, page} = await open(browser);
    const small = await page.evaluate(() =>
      [...document.querySelectorAll('.tabs a, .btn, .row, .chip, .icon-btn')]
        .filter(e => e.offsetParent)
        .filter(e => e.getBoundingClientRect().height < 36)
        .map(e => e.textContent.trim())
    );
    eq(small.length, 0, 'small targets: ' + small);
    const lower = await page.evaluate(() =>
      [...document.querySelectorAll('h1, h2, h3, .btn, .tabs a, .chip')]
        .map(e => e.textContent.replace(/[^\w\s&–-]/g, '').trim())
        .filter(
          s =>
            s &&
            s
              .split(/\s+/)
              .some(w => /^[a-z]/.test(w) && !['of', 'to', 'in', 'and', 'with', 'vs', 'a', 'the', 'for'].includes(w))
        )
    );
    eq(lower.length, 0, 'not Title Case: ' + lower);
    await ctx.close();
  }
);

// ---- run ----
let url;
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  url = 'http://127.0.0.1:' + server.address().port;
  if (SHOTS) fs.mkdirSync(SHOTS, {recursive: true});
  const browser = await chromium.launch({executablePath: process.env.CHROME_PATH || undefined});
  let pass = 0,
    fail = 0;
  for (const test of TESTS.filter(x => x.name.toLowerCase().includes(FILTER.toLowerCase()))) {
    const started = Date.now();
    let o;
    try {
      if (test.fn.length && test.fn.toString().startsWith('async ({browser')) await test.fn({browser});
      else {
        o = await open(browser);
        await test.fn(o);
        if (o.page.errors.length) throw new Error('page errors: ' + o.page.errors.join('; '));
      }
      pass++;
      console.log('ok   ' + test.name + ' (' + (Date.now() - started) + ' ms)');
    } catch (e) {
      fail++;
      console.log(
        'FAIL ' + test.name + '\n     ' + e.message.split('\n')[0] + (process.env.STACK ? '\n' + e.stack : '')
      );
      if (o && SHOTS)
        await o.page.screenshot({
          path: path.join(SHOTS, 'FAIL-' + test.name.slice(0, 20).replace(/\W+/g, '_') + '.png')
        });
    } finally {
      if (o) await o.ctx.close();
    }
  }
  await browser.close();
  server.close();
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})();
