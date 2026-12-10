// Money, VAT and export rules, checked against the spec's own figures (VAT-04, AT-03, FIN-01, EXP-CSV-01).
// Run: node --test tests/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const Money = require('../js/money.js');
const Csv = require('../js/csv.js');

test('pennies: parsing and formatting', () => {
  assert.equal(Money.parseMinor('12.34'), 1234);
  assert.equal(Money.parseMinor('£1,234.5'), 123450);
  assert.equal(Money.parseMinor('-10'), -1000);
  assert.equal(Money.parseMinor('(3.20)'), -320);
  assert.equal(Money.parseMinor(''), null);
  assert.equal(Money.parseMinor('abc'), null);
  assert.equal(Money.fmt(80803), '£808.03');
  assert.equal(Money.fmt(-1000), '−£10.00');
  assert.equal(Money.fmt(null), '—');
  assert.equal(Money.plain(-5), '-0.05');
});

test('rounding is half away from zero, in integers', () => {
  assert.equal(Money.roundDiv(5, 2), 3);
  assert.equal(Money.roundDiv(-5, 2), -3);
  assert.equal(Money.roundDiv(4, 3), 1);
});

test('VAT-04: £120 gross at 20% is £100 net + £20 VAT', () => {
  assert.deepEqual(Money.vatFromGross(12000, 2000), {net: 10000, vat: 2000, gross: 12000});
});
test('VAT-04: £100 net at 5% is £105 gross', () => {
  assert.deepEqual(Money.vatFromNet(10000, 500), {net: 10000, vat: 500, gross: 10500});
});
test('VAT-04: mixed £120 (20%) + £105 (5%) + £30 zero-rated = £255 gross, £25 VAT', () => {
  const a = [Money.vatFromGross(12000, 2000), Money.vatFromGross(10500, 500), {net: 3000, vat: 0, gross: 3000}].map(
    r => ({
      grossMinor: r.gross,
      vatMinor: r.vat,
      netMinor: r.net
    })
  );
  assert.deepEqual(Money.sumAllocations(a), {net: 23000, vat: 2500, gross: 25500});
});
test('VAT-04: 50% recovery on £20 VAT is £10; unknown VAT stays unknown', () => {
  assert.equal(Money.recoverable(2000, 50), 1000);
  assert.equal(Money.recoverable(null, 100), null);
  assert.equal(Money.recoverable(2000, 0), 0);
  assert.deepEqual(Money.sumAllocations([{grossMinor: 500, vatMinor: null, netMinor: null}]), {
    net: null,
    vat: null,
    gross: 500
  });
});

test('AT-03: £120 + £30 − £10 refund = £140; drafts and voids are left out', () => {
  const list = [
    {status: 'confirmed', grossMinor: 12000, vatMinor: 2000, currency: 'GBP', docIds: ['a', 'b']},
    {status: 'confirmed', grossMinor: 3000, vatMinor: null, currency: 'GBP', docIds: []},
    {status: 'confirmed', grossMinor: -1000, vatMinor: 0, currency: 'GBP', docIds: ['c']},
    {status: 'draft', grossMinor: 9999, currency: 'GBP'},
    {status: 'void', grossMinor: 5000, currency: 'GBP'},
    {status: 'pending', grossMinor: 700, currency: 'GBP'}
  ];
  const t = Money.totals(list);
  assert.equal(t.gross, 14000);
  assert.equal(t.count, 3);
  assert.equal(t.refunds, -1000);
  assert.equal(t.vat, 2000);
  assert.equal(t.unknownVat, 1);
  assert.equal(t.missingEvidence, 1);
});

test('FIN-01: a foreign expense without a rate is left out of GBP totals and listed', () => {
  const t = Money.totals([
    {id: 'x', status: 'confirmed', grossMinor: 1000, currency: 'EUR', fxRate: null},
    {id: 'y', status: 'confirmed', grossMinor: 1000, currency: 'EUR', fxRate: 0.85},
    {id: 'z', status: 'confirmed', grossMinor: 500, currency: 'GBP'}
  ]);
  assert.equal(t.gross, 850 + 500);
  assert.equal(t.fxMissing, 1);
  assert.deepEqual(t.fxMissingItems[0], {id: 'x', currency: 'EUR', grossMinor: 1000});
});
test('FIN-01: percentage change is null when the earlier figure is zero', () => {
  assert.equal(Money.pctChange(100, 0), null);
  assert.equal(Money.pctChange(150, 100), 50);
});

test('dates', () => {
  assert.equal(Money.parseDate('05/12/2026'), '2026-12-05');
  assert.equal(Money.parseDate('2026-02-30'), null);
  assert.equal(Money.parseDate('1/2/26'), '2026-02-01');
  assert.equal(Money.monthEnd('2026-02-10'), '2026-02-28');
  assert.equal(Money.addMonths('2026-12-15', 1), '2027-01-01');
  assert.equal(Money.periodLabel('2026-12-01', '2026-12-31'), '1 Dec – 31 Dec 2026');
  assert.equal(Money.ukDate('2026-12-05'), '05/12/2026');
});

test('merchant names compare without case, punctuation or Ltd', () => {
  assert.equal(Money.norm('Tesco Stores Ltd.'), Money.norm('TESCO STORES'));
  assert.equal(Money.norm('M&S'), Money.norm('m and s'));
});

// ---- CSV contract ----
const ctx = {
  entity: id => ({'ent-a': {name: 'AM Ltd', type: 'business'}})[id],
  log: id => ({l1: {name: 'AM Ltd – December 2026', start: '2026-12-01', end: '2026-12-31', status: 'active'}})[id],
  category: id => ({c1: {name: 'Travel'}, c2: {name: 'Trains', parentId: 'c1'}})[id] || null,
  vatcode: id => ({'vat-S': {code: 'S', name: 'Standard'}})[id],
  name: (col, id) => ({p1: 'Business Debit Card'})[id] || '',
  docs: e => (e.docIds || []).map(id => ({id, sha256: 'ab', originalName: 'r.jpg', mime: 'image/jpeg', bytes: 10})),
  link: id => 'https://example.test/app/documents/' + id,
  path: d => 'receipts/' + d.id + '.jpg'
};
const exp = {
  id: 'e1',
  date: '2026-12-03',
  entityId: 'ent-a',
  logId: 'l1',
  merchantName: '=HYPERLINK("x")',
  docType: 'receipt',
  categoryId: 'c2',
  paymentId: 'p1',
  currency: 'GBP',
  fxRate: 1,
  netMinor: 10000,
  vatMinor: 2000,
  grossMinor: 12000,
  recoverableMinor: 2000,
  description: 'Train, "return"',
  notes: '-5 note',
  docIds: ['d1', 'd2'],
  allocations: [
    {
      codeId: 'vat-S',
      rateBp: 2000,
      netMinor: 10000,
      vatMinor: 2000,
      grossMinor: 12000,
      recoverableMinor: 2000,
      source: 'document'
    }
  ]
};

test('EXP-CSV-01: header, BOM, quoting, formula injection, one row per expense', () => {
  const csv = Csv.expensesCsv(
    [
      exp,
      Object.assign({}, exp, {
        id: 'e2',
        grossMinor: -1000,
        netMinor: null,
        vatMinor: null,
        recoverableMinor: null,
        allocations: []
      })
    ],
    ctx
  );
  assert.ok(csv.startsWith('﻿ExpenseID,Date,EntityID,EntityName,Supplier,'));
  const rows = Csv.parse(csv);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[0], Csv.HEADER);
  const r = Object.fromEntries(rows[0].map((h, i) => [h, rows[1][i]]));
  assert.equal(r.Supplier, '\'=HYPERLINK("x")');
  assert.equal(r.Notes, "'-5 note");
  assert.equal(r.Description, 'Train, "return"');
  assert.equal(r.Category, 'Travel');
  assert.equal(r.Subcategory, 'Trains');
  assert.equal(r.Gross, '120.00');
  assert.equal(r.VAT, '20.00');
  assert.equal(r.GrossGBP, '120.00');
  assert.equal(r.DocumentCount, '2');
  assert.equal(r.DocumentURL, 'https://example.test/app/documents/d1');
  assert.equal(r.ReceiptPath, 'receipts/d1.jpg');
  assert.equal(r.LogName, 'AM Ltd – December 2026');
  const r2 = Object.fromEntries(rows[0].map((h, i) => [h, rows[2][i]]));
  assert.equal(r2.Gross, '-10.00', 'negative numbers are kept as numbers');
  assert.equal(r2.VAT, '', 'unknown VAT is blank, not zero');
  assert.equal(r2.VATStatus, 'Unknown');
});
test('VAT-03: VAT breakdown CSV', () => {
  const rows = Csv.parse(Csv.vatCsv([exp], ctx));
  assert.deepEqual(rows[0], Csv.VAT_HEADER);
  assert.deepEqual(rows[1].slice(0, 11), [
    'e1',
    '',
    '2026-12-03',
    'S',
    '20',
    'Standard',
    'GBP',
    '100.00',
    '20.00',
    '120.00',
    '20.00'
  ]);
});
test('documents.csv lists every attachment', () => {
  const rows = Csv.parse(Csv.documentsCsv([exp], ctx));
  assert.equal(rows.length, 3);
});

test('ZIP: stored entries with correct CRC-32', () => {
  assert.equal(Csv.crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  const z = Csv.zip([
    {name: 'a.txt', data: 'hello'},
    {name: 'b/c.bin', data: new Uint8Array([1, 2, 3])}
  ]);
  const dv = new DataView(z.buffer);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint32(z.length - 22, true), 0x06054b50);
  assert.equal(dv.getUint16(z.length - 22 + 10, true), 2);
});

test('claim CSV: the reclaim workbook layout (rows 1–6, columns, totals)', () => {
  const list = [
    {
      id: 'x1',
      date: '2026-05-01',
      merchantName: 'The Foresters',
      description: 'Client Meal',
      currency: 'GBP',
      categoryId: 'bm',
      paymentId: 'mc',
      grossMinor: 3009,
      vatMinor: 502,
      docIds: ['d1']
    },
    {
      id: 'x2',
      date: '2026-05-06',
      merchantName: 'Zafari',
      description: 'Personal Development',
      currency: 'GBP',
      categoryId: 'ot',
      paymentId: 'mc',
      grossMinor: 109200,
      vatMinor: 0,
      docIds: []
    }
  ];
  const c = Object.assign({}, ctx, {
    name: (col, id) => ({bm: 'Business Meal', ot: 'Other', mc: 'MasterCard'})[id] || ''
  });
  const rows = Csv.claimCsv(
    list,
    {title: 'AM Ltd - May 2026', period: '1 May 2026 - 31 May 2026', totalMinor: 112209},
    c
  )
    .replace('\ufeff', '')
    .split('\n');
  assert.deepEqual(rows.slice(0, 6), [
    'AM Ltd - May 2026',
    '1 May 2026 - 31 May 2026',
    '"Total: £ 1,122.09"' /* quoted: it holds a comma; Excel shows it unquoted */,
    '',
    '',
    Csv.CLAIM_HEADER.join(',')
  ]);
  assert.equal(
    rows[6],
    '01/05/2026,The Foresters,Client Meal,GBP,Business Meal,MasterCard,"=HYPERLINK(""https://example.test/app/documents/d1"",""Receipt_2026-05-01_30.09"")",30.09,5.02,25.07'
  );
  assert.equal(rows[7], '06/05/2026,Zafari,Personal Development,GBP,Other,MasterCard,,1092.00,0.00,1092.00');
  assert.equal(rows[8], '');
  assert.equal(rows[9], ',,,,,,,1122.09,5.02,1117.07');
});

test('claim receipts: one unique name per receipt, the same in the CSV and the ZIP', () => {
  const e = (id, docIds) => ({id, date: '2026-11-16', grossMinor: 1977, docIds});
  const c = Object.assign({}, ctx, {docs: x => x.docIds.map(id => ({id}))});
  const n = Csv.receiptNames([e('a', ['d1']), e('b', ['d2', 'd3']), e('c', [])], c);
  assert.deepEqual(n.exp, {a: 'Receipt_2026-11-16_19.77', b: 'Receipt_2026-11-16_19.77_2'});
  assert.deepEqual(n.doc, {
    d1: 'Receipt_2026-11-16_19.77',
    d2: 'Receipt_2026-11-16_19.77_2',
    d3: 'Receipt_2026-11-16_19.77_2-2'
  });
  const csv = Csv.claimCsv([e('a', ['d1']), e('b', ['d2', 'd3'])], {title: 'T', period: 'P', totalMinor: 0}, c);
  assert.ok(!csv.includes('\r'), 'plain line breaks');
  assert.ok(csv.includes('""Receipt_2026-11-16_19.77_2""'));
});
