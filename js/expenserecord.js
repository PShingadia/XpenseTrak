/* Xpense Trak: an expense as the form holds it and as it is saved (spec CAP-01 to CAP-06, VAT-02).
   blank() starts a new expense with the business's defaults; fromRecord() and toRecord() turn a saved record into
   form state and back; copyOf() starts a new expense like an old one. No screens here: the form is js/expense.js. */
(function () {
  'use strict';
  var CURRENCIES = ['GBP', 'EUR', 'USD', 'CHF', 'CAD', 'AUD', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN', 'INR', 'AED'];
  var DOC_TYPES = {receipt: 'Receipt', invoice: 'Invoice', credit: 'Refund / Credit Note', none: 'No Receipt'};

  // ---- form state <-> saved record ----
  // The VAT rate new expenses start with: the business's default, or Standard (20%)
  function defaultVat(entityId) {
    var ent = XT.get('entities', entityId);
    var d = ent && ent.defaults && ent.defaults.vatCodeId;
    return d && XT.get('vatcodes', d) ? d : 'vat-S';
  }
  // Fill empty fields with the business's defaults (payment, client, category, VAT rate)
  function applyDefaults(f) {
    var ent = XT.get('entities', f.entityId);
    var d = (ent && ent.defaults) || {};
    if (!f.paymentId && d.paymentId && XT.get('payments', d.paymentId)) f.paymentId = d.paymentId;
    if (!f.clientId && d.clientId && XT.get('clients', d.clientId)) f.clientId = d.clientId;
    if (!f.categoryId && d.categoryId && XT.get('categories', d.categoryId)) f.categoryId = d.categoryId;
    if (!f.touched.vat && !(f.allocs[0] && f.allocs[0].source === 'document'))
      VatForm.setSingle(f, defaultVat(f.entityId));
    f.recoveryPct = ent && ent.vatRegistered && ent.type === 'business' ? 100 : 0;
  }
  function blank(logId) {
    var f = blankRaw(logId);
    if (f.entityId) applyDefaults(f);
    return f;
  }
  function blankRaw(logId) {
    var log = XT.get('logs', logId);
    var today = Money.todayIso();
    var date = log && (today < log.start || today > log.end) ? log.start : today;
    var ent = log && XT.get('entities', log.entityId);
    return {
      id: null,
      logId: logId,
      entityId: log ? log.entityId : null,
      status: 'new',
      date: date,
      gross: null, // pennies, always positive here; Refund / Credit Note makes it negative when saved
      currency: 'GBP',
      fxRate: null,
      allocs: [], // [{codeId, rateBp, gross, vat, net, source, method}] positive
      recoveryPct: ent && ent.vatRegistered && ent.type === 'business' ? 100 : 0,
      categoryId: null,
      paymentId: null,
      clientId: null,
      description: '',
      merchantId: null,
      merchantName: '',
      supplierVatNumber: '',
      docType: 'receipt',
      invoiceNumber: '',
      docs: [], // document records (new ones pending until saved)
      notes: '',
      lines: [],
      uncertain: {},
      checks: [],
      touched: {},
      ocr: null
    };
  }
  function merchantIdFor(name) {
    var n = Money.norm(name);
    var m =
      n &&
      Store.all('merchants').filter(function (x) {
        return !x.archived && Money.norm(x.name) === n;
      })[0];
    return m ? m.id : null;
  }
  function fromRecord(e) {
    var sign = e.grossMinor < 0 ? -1 : 1;
    function pos(v) {
      return v === null || v === undefined ? null : v * sign;
    }
    return {
      id: e.id,
      logId: e.logId,
      entityId: e.entityId,
      status: e.status,
      date: e.date,
      gross: pos(e.grossMinor),
      currency: e.currency || 'GBP',
      fxRate: e.fxRate || null,
      allocs: (e.allocations || []).map(function (a) {
        return {
          codeId: a.codeId,
          rateBp: a.rateBp,
          gross: pos(a.grossMinor),
          vat: pos(a.vatMinor),
          net: pos(a.netMinor),
          source: a.source,
          method: a.method
        };
      }),
      recoveryPct: e.recoveryPct || 0,
      categoryId: e.categoryId || null,
      paymentId: e.paymentId || null,
      clientId: e.clientId || null,
      description: e.description || '',
      merchantId: e.merchantId || merchantIdFor(e.merchantName),
      merchantName: e.merchantName || '',
      supplierVatNumber: e.supplierVatNumber || '',
      docType: e.docType || (e.grossMinor < 0 ? 'credit' : 'receipt'),
      invoiceNumber: e.invoiceNumber || '',
      docs: (e.docIds || [])
        .map(function (id) {
          return Store.get('documents', id);
        })
        .filter(Boolean),
      notes: e.notes || '',
      lines: (e.lines || []).map(function (l) {
        return Object.assign({}, l, {
          grossMinor: pos(l.grossMinor),
          netMinor: pos(l.netMinor),
          vatMinor: pos(l.vatMinor)
        });
      }),
      uncertain: {},
      checks: [],
      touched: {},
      ocr: e.ocr || null
    };
  }
  function toRecord(f, status) {
    var sign = f.docType === 'credit' ? -1 : 1;
    function sg(v) {
      return v === null || v === undefined ? null : v * sign;
    }
    var allocs = f.allocs.map(function (a) {
      return {
        lineId: null,
        codeId: a.codeId,
        rateBp: a.rateBp,
        method: a.method || 'inclusive',
        grossMinor: sg(a.gross),
        netMinor: sg(a.net),
        vatMinor: sg(a.vat),
        source: a.source || 'manual',
        recoveryPct: f.recoveryPct,
        recoverableMinor: a.vat === null ? null : sg(recoverableFor(f, a.vat)),
        taxPoint: f.date
      };
    });
    var sum = Money.sumAllocations(allocs);
    var vat = allocs.length ? sum.vat : null;
    var gross = sg(f.gross);
    var rec = {
      logId: f.logId,
      entityId: f.entityId,
      status: status,
      date: f.date,
      docType:
        f.docType === 'credit' ? 'credit' : f.docs.length ? (f.docType === 'invoice' ? 'invoice' : 'receipt') : 'none',
      merchantId: f.merchantId,
      merchantName: f.merchantName,
      supplierVatNumber: f.supplierVatNumber || '',
      invoiceNumber: f.invoiceNumber.trim(),
      currency: f.currency,
      fxRate: f.currency === 'GBP' ? 1 : f.fxRate,
      grossMinor: gross,
      vatMinor: vat,
      netMinor: vat === null ? null : gross - vat,
      allocations: allocs,
      recoveryPct: f.recoveryPct,
      recoverableMinor:
        vat === null
          ? null
          : allocs.reduce(function (s, a) {
              return s + (a.recoverableMinor || 0);
            }, 0),
      categoryId: f.categoryId,
      paymentId: f.paymentId,
      clientId: f.clientId,
      description: f.description.trim(),
      notes: f.notes.trim(),
      docIds: f.docs.map(function (d) {
        return d.id;
      }),
      lines: f.lines.map(function (l) {
        return Object.assign({}, l, {grossMinor: sg(l.grossMinor), netMinor: sg(l.netMinor), vatMinor: sg(l.vatMinor)});
      }),
      ocr: f.ocr
    };
    rec.baseGrossMinor = Money.toBase(rec.grossMinor, rec.currency, rec.fxRate);
    rec.evidence = rec.docIds.length ? 'attached' : 'missing';
    return rec;
  }
  function recoverableFor(f, vat) {
    var ent = XT.get('entities', f.entityId);
    if (!ent || ent.type !== 'business' || !ent.vatRegistered) return 0;
    if (ent.vatRegisteredFrom && f.date < ent.vatRegisteredFrom) return 0;
    return Money.recoverable(vat, f.recoveryPct);
  }
  function vatSummary(f) {
    if (!f.allocs.length) return {text: 'Unknown', unknown: true};
    if (f.gross === null && f.allocs.length === 1) return {text: Money.fmt(0, f.currency)};
    var vat = 0,
      unknown = false;
    f.allocs.forEach(function (a) {
      if (a.vat === null) unknown = true;
      else vat += a.vat;
    });
    if (unknown) return {text: 'Unknown', unknown: true};
    var names = f.allocs.map(function (a) {
      var c = XT.get('vatcodes', a.codeId);
      return c ? (c.rated ? a.rateBp / 100 + '%' : c.name) : '?';
    });
    return {text: Money.fmt(vat, f.currency) + (f.allocs.length > 1 ? ' (' + names.join(' + ') + ')' : '')};
  }
  // Copy: a new expense like this one (who, what, how and the amount), dated today, without files
  function copyOf(id, logId) {
    var src = Store.get('expenses', id);
    var f = blank(logId);
    if (!src) return f;
    var c = fromRecord(src);
    [
      'gross',
      'currency',
      'fxRate',
      'categoryId',
      'paymentId',
      'clientId',
      'description',
      'merchantId',
      'merchantName',
      'notes',
      'recoveryPct'
    ].forEach(function (k) {
      f[k] = c[k];
    });
    f.docType = c.docType === 'credit' ? 'credit' : 'receipt';
    f.allocs = c.allocs.map(function (al) {
      return Object.assign({}, al, {source: al.source === 'document' ? 'manual' : al.source});
    });
    return f;
  }

  window.ExpenseRecord = {
    CURRENCIES: CURRENCIES,
    DOC_TYPES: DOC_TYPES,
    defaultVat: defaultVat,
    applyDefaults: applyDefaults,
    blank: blank,
    fromRecord: fromRecord,
    toRecord: toRecord,
    recoverableFor: recoverableFor,
    vatSummary: vatSummary,
    copyOf: copyOf
  };
})();
