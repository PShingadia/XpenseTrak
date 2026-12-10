/* Xpense Trak export formats (spec EXP-CSV-01/02, VAT-03). Pure functions: no page or network, tested in
   tests/unit.test.mjs. CSV: UTF-8 with BOM, comma, RFC 4180 quoting, ISO dates, plain numbers (no symbols),
   blank for unknown, and free text that starts like a spreadsheet formula is neutralised with a leading '.
   ZIP: a plain "stored" zip (no compression; receipts are already compressed), with CRC-32 per file. */
(function (root) {
  'use strict';

  var HEADER = [
    'ExpenseID',
    'Date',
    'EntityID',
    'EntityName',
    'Supplier',
    'DocumentType',
    'InvoiceNumber',
    'Category',
    'Subcategory',
    'Scope',
    'Project',
    'Account',
    'Currency',
    'Net',
    'VAT',
    'Gross',
    'FXRate',
    'GrossGBP',
    'Notes',
    'DocumentID',
    'DocumentURL',
    'ReceiptPath',
    'DocumentCount',
    'EvidenceStatus',
    'VATStatus',
    'RecoverableVAT',
    'NetGBP',
    'VATGBP',
    'RecoverableVATGBP',
    'LogID',
    'LogName',
    'LogPeriodStart',
    'LogPeriodEnd',
    'LogStatus',
    'Description'
  ];
  var VAT_HEADER = [
    'ExpenseID',
    'LineID',
    'TaxPoint',
    'VATCode',
    'VATRate',
    'VATTreatment',
    'Currency',
    'Net',
    'VAT',
    'Gross',
    'RecoverableVAT',
    'VATSource',
    'EvidenceStatus'
  ];
  var LINE_HEADER = ['ExpenseID', 'LineID', 'Description', 'Quantity', 'UnitPrice', 'Net', 'VAT', 'Gross', 'Category'];
  var DOC_HEADER = ['ExpenseID', 'DocumentID', 'DocumentURL', 'ReceiptPath', 'SHA256', 'OriginalName', 'MIME', 'Bytes'];
  var SUMMARY_HEADER = ['Category', 'Transactions', 'GrossGBP', 'VATGBP', 'RecoverableVATGBP'];
  var DOC_TYPE = {receipt: 'Receipt', invoice: 'Invoice', credit: 'Credit Note', none: 'None'};

  // free text: neutralise formula injection (=, +, -, @, tab, CR at the start)
  function text(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  }
  function money(minor) {
    if (minor === null || minor === undefined) return '';
    var neg = minor < 0,
      v = Math.abs(minor);
    return (neg ? '-' : '') + Math.floor(v / 100) + '.' + String(v % 100).padStart(2, '0');
  }
  function cell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCsv(header, rows) {
    return (
      '﻿' +
      [header]
        .concat(rows)
        .map(function (r) {
          return r.map(cell).join(',');
        })
        .join('\n') +
      '\n'
    );
  }
  // Lines end in a plain line feed, which Excel reads correctly. (With CR LF, a share or sync step that turns LF into
  // CR LF makes CR CR LF, and Excel then shows an empty row after every line: seen 10 Dec 2026.)
  function base(minor, e) {
    if (minor === null || minor === undefined) return null;
    if (!e.currency || e.currency === 'GBP') return minor;
    if (!e.fxRate) return null;
    return Math.round(minor * Number(e.fxRate));
  }

  // ctx: {entity(id), log(id), category(id) -> {name,parentId}, name(col,id), docs(e) -> [doc], link(docId), path(doc), vatcode(id)}
  function expensesCsv(list, ctx) {
    return toCsv(
      HEADER,
      list.map(function (e) {
        var ent = ctx.entity(e.entityId) || {},
          log = ctx.log(e.logId) || {},
          cat = ctx.category(e.categoryId),
          parent = cat && cat.parentId ? ctx.category(cat.parentId) : null;
        var docs = ctx.docs(e);
        var d0 = docs[0];
        var vatStatus = !e.allocations || !e.allocations.length ? 'Unknown' : e.vatMinor === null ? 'Unknown' : 'Known';
        return [
          e.id,
          e.date,
          e.entityId,
          text(ent.name),
          text(e.merchantName),
          DOC_TYPE[e.docType] || '',
          text(e.invoiceNumber),
          text(parent ? parent.name : cat ? cat.name : ''),
          text(parent ? cat.name : ''),
          ent.type === 'personal' ? 'Personal' : 'Business',
          text(ctx.name('clients', e.clientId)),
          text(ctx.name('payments', e.paymentId)),
          e.currency || 'GBP',
          money(e.netMinor),
          money(e.vatMinor),
          money(e.grossMinor),
          e.currency === 'GBP' ? '1' : e.fxRate ? String(e.fxRate) : '',
          money(base(e.grossMinor, e)),
          text(e.notes),
          d0 ? d0.id : '',
          d0 ? ctx.link(d0.id) : '',
          d0 && ctx.path ? ctx.path(d0) : '',
          docs.length,
          docs.length ? 'Attached' : 'Missing',
          vatStatus,
          money(e.recoverableMinor),
          money(base(e.netMinor, e)),
          money(base(e.vatMinor, e)),
          money(base(e.recoverableMinor, e)),
          e.logId,
          text(log.name),
          log.start || '',
          log.end || '',
          log.status === 'archived' ? 'Archived' : 'Active',
          text(e.description)
        ];
      })
    );
  }
  function vatCsv(list, ctx) {
    var rows = [];
    list.forEach(function (e) {
      (e.allocations || []).forEach(function (a) {
        var c = ctx.vatcode(a.codeId) || {};
        rows.push([
          e.id,
          a.lineId || '',
          a.taxPoint || e.date,
          c.code || '',
          a.rateBp === null || a.rateBp === undefined ? '' : String(a.rateBp / 100),
          text(c.name),
          e.currency || 'GBP',
          money(a.netMinor),
          money(a.vatMinor),
          money(a.grossMinor),
          money(a.recoverableMinor),
          a.source || '',
          (e.docIds || []).length ? 'Attached' : 'Missing'
        ]);
      });
    });
    return toCsv(VAT_HEADER, rows);
  }
  function linesCsv(list, ctx) {
    var rows = [];
    list.forEach(function (e) {
      (e.lines || []).forEach(function (l) {
        rows.push([
          e.id,
          l.id,
          text(l.description),
          l.quantity === null || l.quantity === undefined ? '' : l.quantity,
          money(l.unitPriceMinor),
          money(l.netMinor),
          money(l.vatMinor),
          money(l.grossMinor),
          text(ctx.name('categories', l.categoryId || e.categoryId))
        ]);
      });
    });
    return toCsv(LINE_HEADER, rows);
  }
  function documentsCsv(list, ctx) {
    var rows = [];
    list.forEach(function (e) {
      ctx.docs(e).forEach(function (d) {
        rows.push([
          e.id,
          d.id,
          ctx.link(d.id),
          ctx.path ? ctx.path(d) : '',
          d.sha256,
          text(d.originalName),
          d.mime,
          d.bytes
        ]);
      });
    });
    return toCsv(DOC_HEADER, rows);
  }
  function summaryCsv(list, ctx) {
    var by = {};
    list.forEach(function (e) {
      var k = ctx.name('categories', e.categoryId) || 'Uncategorised';
      var s = (by[k] = by[k] || {n: 0, g: 0, v: 0, r: 0});
      s.n++;
      s.g += base(e.grossMinor, e) || 0;
      s.v += base(e.vatMinor, e) || 0;
      s.r += base(e.recoverableMinor, e) || 0;
    });
    return toCsv(
      SUMMARY_HEADER,
      Object.keys(by)
        .sort()
        .map(function (k) {
          return [text(k), by[k].n, money(by[k].g), money(by[k].v), money(by[k].r)];
        })
    );
  }

  // ---- the claim sheet: the layout of Pravin's reclaim workbooks, to paste straight in ----
  // Rows 1–3: title, period, "Total: £ 1,234.56"; rows 4–5 blank; row 6 the headings; then one row per expense
  // (oldest first), a blank row and the totals. Receipt is an Excel link to the original, named
  // Receipt_<date>_<amount>. Cost = Amount − VAT. Unknown VAT is blank (Cost is then the Amount).
  var CLAIM_HEADER = [
    'Date',
    'Merchant',
    'Description',
    'Currency',
    'Category',
    'Payment',
    'Receipt - Excel Link',
    'Amount',
    'VAT',
    'Cost'
  ];
  function thousands(minor) {
    var neg = minor < 0,
      v = Math.abs(minor);
    return (
      (neg ? '-' : '') +
      String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
      '.' +
      String(v % 100).padStart(2, '0')
    );
  }
  function ukDate(iso) {
    return iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
  }
  // meta: {title, period, totalMinor}; ctx as for expensesCsv
  // One name per receipt for a claim, as in XpenseTracker: Receipt_<date>_<amount>. The same name is shown in the
  // Claim CSV's Receipt column and given to the photo in the ZIP, so a row can be traced to its receipt. Names are
  // unique within the export: a second expense on the same date for the same amount gets _2, and an expense's second
  // file gets -2 (Receipt_2026-11-16_19.77-2.jpg). -> {exp: {expenseId: name}, doc: {documentId: name}}
  function receiptNames(list, ctx) {
    var out = {exp: {}, doc: {}},
      used = {};
    list.forEach(function (e) {
      var docs = ctx.docs(e);
      if (!docs.length) return;
      var base = 'Receipt_' + e.date + '_' + money(e.grossMinor),
        name = base;
      for (var n = 2; used[name]; n++) name = base + '_' + n;
      used[name] = 1;
      out.exp[e.id] = name;
      docs.forEach(function (d, i) {
        out.doc[d.id] = i ? name + '-' + (i + 1) : name;
      });
    });
    return out;
  }

  function claimCsv(list, meta, ctx) {
    var rows = [[meta.title], [meta.period], ['Total: £ ' + thousands(meta.totalMinor)], [], [], CLAIM_HEADER];
    var sum = {a: 0, v: 0, c: 0};
    var names = receiptNames(list, ctx);
    list.forEach(function (e) {
      var docs = ctx.docs(e);
      var link = docs.length ? '=HYPERLINK("' + ctx.link(docs[0].id) + '","' + names.exp[e.id] + '")' : '';
      var vat = e.vatMinor === null || e.vatMinor === undefined ? null : e.vatMinor;
      var cost = e.grossMinor - (vat || 0);
      sum.a += e.grossMinor;
      sum.v += vat || 0;
      sum.c += cost;
      rows.push([
        ukDate(e.date),
        text(e.merchantName),
        text(e.description),
        e.currency || 'GBP',
        text(ctx.name('categories', e.categoryId)),
        text(ctx.name('payments', e.paymentId)),
        link,
        money(e.grossMinor),
        money(vat),
        money(cost)
      ]);
    });
    rows.push([]);
    rows.push(['', '', '', '', '', '', '', money(sum.a), money(sum.v), money(sum.c)]);
    return toCsv(rows[0], rows.slice(1));
  }

  // ---- ZIP (stored) ----
  var CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();
  function crc32(u8) {
    var c = 0xffffffff;
    for (var i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }
  function utf8(s) {
    return new TextEncoder().encode(s);
  }
  // files: [{name, data: Uint8Array | string}] -> Uint8Array
  function zip(files, when) {
    var d = when || new Date();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    var dosDate = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var parts = [],
      central = [],
      offset = 0;
    files.forEach(function (f) {
      var data = typeof f.data === 'string' ? utf8(f.data) : f.data;
      var name = utf8(f.name);
      var crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true);
      h.setUint16(4, 20, true);
      h.setUint16(6, 0x0800, true); // UTF-8 names
      h.setUint16(8, 0, true);
      h.setUint16(10, dosTime, true);
      h.setUint16(12, dosDate, true);
      h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true);
      h.setUint32(22, data.length, true);
      h.setUint16(26, name.length, true);
      h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true);
      c.setUint16(4, 20, true);
      c.setUint16(6, 20, true);
      c.setUint16(8, 0x0800, true);
      c.setUint16(10, 0, true);
      c.setUint16(12, dosTime, true);
      c.setUint16(14, dosDate, true);
      c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true);
      c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    });
    var cdSize = central.reduce(function (s, u) {
      return s + u.length;
    }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    var all = parts.concat(central, [new Uint8Array(end.buffer)]);
    var out = new Uint8Array(offset + cdSize + 22),
      pos = 0;
    all.forEach(function (u) {
      out.set(u, pos);
      pos += u.length;
    });
    return out;
  }

  // ---- reading a CSV (for importing XpenseTracker history) ----
  function parse(textIn) {
    var s = String(textIn).replace(/^﻿/, '');
    var rows = [],
      row = [],
      f = '',
      q = false;
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (q) {
        if (ch === '"' && s[i + 1] === '"') {
          f += '"';
          i++;
        } else if (ch === '"') q = false;
        else f += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') {
        row.push(f);
        f = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(f);
        rows.push(row);
        row = [];
        f = '';
      } else f += ch;
    }
    if (f !== '' || row.length) {
      row.push(f);
      rows.push(row);
    }
    return rows.filter(function (r) {
      return r.some(function (c) {
        return c.trim() !== '';
      });
    });
  }

  var Csv = {
    HEADER: HEADER,
    VAT_HEADER: VAT_HEADER,
    text: text,
    money: money,
    toCsv: toCsv,
    expensesCsv: expensesCsv,
    vatCsv: vatCsv,
    linesCsv: linesCsv,
    documentsCsv: documentsCsv,
    summaryCsv: summaryCsv,
    claimCsv: claimCsv,
    receiptNames: receiptNames,
    CLAIM_HEADER: CLAIM_HEADER,
    crc32: crc32,
    zip: zip,
    parse: parse
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Csv;
  else root.Csv = Csv;
})(typeof window !== 'undefined' ? window : globalThis);
