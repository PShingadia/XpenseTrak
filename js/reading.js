/* Xpense Trak: Read With Claude (spec CAP-02, CAP-03, Extraction Verification). Opt-in and capped: the receipt
   image or PDF goes to the Supabase function xpense-read, and what comes back fills the same expense form. Nothing
   you typed is overwritten; values read with low confidence are highlighted; the arithmetic (net + VAT = gross,
   lines = total, valid dates) is checked again here; VAT is only ever what the document prints. */
(function () {
  'use strict';

  function read(f, panel, redraw) {
    var s = Store.settings();
    if (!s.ocrConsent)
      return XT.confirmBox({
        title: 'Read Receipts With Claude?',
        text:
          'Sends the receipt image (only) through your Supabase function to Anthropic’s Claude to read the merchant, date, amounts and VAT. You check everything before saving. Up to ' +
          (s.ocrDailyCap || 10) +
          ' a day; uses your Claude API credit (about 1p each). You can turn this off in More › Settings.',
        ok: 'Turn On'
      }).then(function (y) {
        s.ocrAsked = true;
        if (!y) return Store.put('settings', 'owner', s, null);
        s.ocrConsent = true;
        s.ocrConsentAt = new Date().toISOString();
        Store.put('settings', 'owner', s);
        read(f, panel, redraw);
      });
    var btn = XT.$('#x-read', panel);
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Reading…';
    }
    Promise.all(f.docs.slice(0, 4).map(Files.forReading))
      .then(function (files) {
        return Store.client.functions.invoke('xpense-read', {
          body: {files: files, today: Money.todayIso(), limit: s.ocrDailyCap || 10, currency: 'GBP'}
        });
      })
      .then(function (r) {
        if (r.error) {
          return Promise.resolve(r.error.context && r.error.context.json ? r.error.context.json() : {}).then(
            function (j) {
              throw new Error((j && j.message) || r.error.message);
            }
          );
        }
        apply(f, r.data || {});
      })
      .catch(function (e) {
        XT.toast('Couldn’t read it: ' + (e.message || e) + ' You can enter it yourself.');
      })
      .then(function () {
        redraw(f);
      });
  }
  function apply(f, d) {
    var x = d.fields || {},
      conf = d.confidence || {},
      checks = [];
    function low(k) {
      return conf[k] !== undefined && conf[k] < 0.8;
    }
    function put(key, formKey, val) {
      if (val === null || val === undefined || val === '') return false;
      if (f.touched[formKey]) return false; // never overwrite what you typed
      f[key] = val;
      if (low(formKey)) f.uncertain[formKey] = true;
      return true;
    }
    var date = Money.parseDate(x.date);
    if (x.date && !date) checks.push('The date on the receipt (' + x.date + ') isn’t a valid date.');
    if (date && date > Money.todayIso()) {
      checks.push('The date read (' + Money.ukDate(date) + ') is in the future.');
      f.uncertain.date = true;
    }
    put('date', 'date', date);
    if (x.currency && ExpenseRecord.CURRENCIES.indexOf(String(x.currency).toUpperCase()) >= 0)
      put('currency', 'amount', String(x.currency).toUpperCase());
    var gross = x.total === null || x.total === undefined ? null : Money.parseMinor(x.total);
    if (gross !== null && gross < 0) f.docType = 'credit';
    put('gross', 'amount', gross === null ? null : Math.abs(gross));
    if (x.documentType === 'invoice' && f.docType === 'receipt') f.docType = 'invoice';
    if (x.documentType === 'credit_note') f.docType = 'credit';
    if (x.description && !f.description && !f.touched.description) f.description = String(x.description).slice(0, 80);
    if (x.invoiceNumber) f.invoiceNumber = String(x.invoiceNumber).slice(0, 60);
    if (x.supplierVatNumber) f.supplierVatNumber = String(x.supplierVatNumber).slice(0, 30);
    // merchant: match a saved one by name or alias, otherwise hold the name as New
    if (x.merchant && !f.touched.merchant) {
      var n = Money.norm(x.merchant);
      var m = Store.all('merchants').filter(function (mm) {
        return (
          !mm.archived &&
          (Money.norm(mm.name) === n ||
            (mm.aliases || []).some(function (a) {
              return Money.norm(a) === n;
            }))
        );
      })[0];
      if (m) {
        f.merchantId = m.id;
        f.merchantName = m.name;
        Pickers.applyMerchantDefaults(f, m);
      } else {
        f.merchantId = null;
        f.merchantName = String(x.merchant).slice(0, 80);
        f.merchantAddress = x.merchantAddress || '';
      }
      if (low('merchant')) f.uncertain.merchant = true;
    }
    // VAT as printed: one allocation per printed rate; nothing inferred from the total alone
    var vats = Array.isArray(x.vat) ? x.vat : [];
    if (vats.length && !f.touched.vat) {
      var allocs = [];
      vats.forEach(function (v) {
        var rateBp =
          v.ratePercent === null || v.ratePercent === undefined ? null : Math.round(Number(v.ratePercent) * 100);
        var code = Store.all('vatcodes').filter(function (c) {
          return c.rated && XT.vatRateOn(c.id, f.date) === rateBp;
        })[0];
        var vat = v.vat === null || v.vat === undefined ? null : Math.abs(Money.parseMinor(v.vat));
        var net = v.net === null || v.net === undefined ? null : Math.abs(Money.parseMinor(v.net));
        var g =
          v.gross === null || v.gross === undefined
            ? net !== null && vat !== null
              ? net + vat
              : null
            : Math.abs(Money.parseMinor(v.gross));
        if (net === null && g !== null && vat !== null) net = g - vat;
        if (g !== null && net !== null && vat !== null && Math.abs(net + vat - g) > 1)
          checks.push('VAT at ' + (v.ratePercent || '?') + '%: net + VAT doesn’t equal gross on the receipt.');
        allocs.push({
          codeId: code ? code.id : 'vat-U',
          rateBp: rateBp,
          gross: g,
          vat: vat,
          net: net,
          source: 'document',
          method: 'inclusive'
        });
      });
      if (allocs.length === 1 && allocs[0].gross === null) allocs[0].gross = f.gross;
      f.allocs = allocs;
      var tot = allocs.reduce(function (s, a) {
        return s + (a.gross || 0);
      }, 0);
      if (f.gross !== null && tot && Math.abs(tot - f.gross) > 1) {
        checks.push(
          'The VAT breakdown adds up to ' +
            Money.fmt(tot, f.currency) +
            ', not the total ' +
            Money.fmt(f.gross, f.currency) +
            '.'
        );
        f.uncertain.vat = true;
      }
      if (low('vat')) f.uncertain.vat = true;
    } else if (!f.allocs.length) {
      f.uncertain.vat = true;
      checks.push('No VAT was found on the document. Set it from the receipt, or leave it Unknown.');
    }
    // line items
    if (Array.isArray(x.lines) && x.lines.length) {
      f.lines = x.lines.slice(0, 60).map(function (l) {
        return {
          id: Money.uuid(),
          description: String(l.description || '').slice(0, 120),
          quantity: l.quantity === null || l.quantity === undefined ? null : Number(l.quantity),
          unitPriceMinor: l.unitPrice === null || l.unitPrice === undefined ? null : Money.parseMinor(l.unitPrice),
          grossMinor: l.total === null || l.total === undefined ? null : Math.abs(Money.parseMinor(l.total)),
          netMinor: null,
          vatMinor: null
        };
      });
      var ls = f.lines.reduce(function (s, l) {
        return s + (l.grossMinor || 0);
      }, 0);
      var disc = x.discount ? Math.abs(Money.parseMinor(x.discount)) : 0;
      if (f.gross !== null && Math.abs(ls - disc - f.gross) > 1)
        checks.push(
          'The line items add up to ' +
            Money.fmt(ls - disc, f.currency) +
            ', not the total ' +
            Money.fmt(f.gross, f.currency) +
            ' (items may be missing).'
        );
    }
    // payment method hint: a suggestion only
    if (x.paymentHint && !f.paymentId && !f.touched.payment) {
      var hint = String(x.paymentHint).toLowerCase();
      var pm = XT.active('payments').filter(function (pp) {
        var nm = pp.name.toLowerCase();
        return (/cash/.test(hint) && /cash/.test(nm)) || (/credit/.test(hint) && /credit/.test(nm));
      })[0];
      if (pm) {
        f.paymentId = pm.id;
        f.uncertain.payment = true;
      }
    }
    if (gross === null) {
      f.uncertain.amount = true;
      checks.push('The total couldn’t be read. Please enter it.');
    }
    ['date', 'amount', 'merchant'].forEach(function (k) {
      if (low(k)) f.uncertain[k] = true;
    });
    // no VAT printed: the default rate (still a calculation, not from the document) follows the amount read
    if (f.allocs.length === 1 && f.allocs[0].source !== 'document') VatForm.setSingle(f, f.allocs[0].codeId);
    f.checks = checks;
    f.ocr = {
      at: new Date().toISOString(),
      model: d.model || '',
      fields: x,
      confidence: conf,
      evidence: d.evidence || {}
    };
    XT.toast(
      Object.keys(f.uncertain).length
        ? 'Read. Please check the highlighted rows.'
        : 'Read. Please check it before saving.'
    );
  }

  window.Reading = {read: read, apply: apply};
})();
