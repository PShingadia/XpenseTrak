/* Xpense Trak: the one expense form, for scanned and manual entries alike (spec UX-02, CAP-01 to CAP-06, VAT-02).
   Order: Date, Amount, VAT, Category, Payment, Client, Description, Merchant, Receipt, Files, Quick Template, Notes.
   Scan Receipt or Invoice is at the top; what Claude reads fills the same form and anything uncertain is
   highlighted until you look at it. Saving: files first (uploaded and checked), then the expense. Offline, the
   expense waits on this device as Pending and finishes by itself when signal returns. */
(function () {
  'use strict';
  var esc = XT.esc;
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

  // ---- the form ----
  var cur = null; // {f, p}

  function open(opts) {
    var f;
    if (opts.id) {
      var e = Store.get('expenses', opts.id);
      if (!e) return XT.toast('That expense no longer exists.');
      f = fromRecord(e);
    } else if (opts.copyOf) {
      var src = Store.get('expenses', opts.copyOf);
      var lg = src && XT.get('logs', src.logId);
      f = copyOf(opts.copyOf, lg && lg.status === 'active' ? lg.id : Store.settings().lastLogId);
    } else f = blank(opts.logId || Store.settings().lastLogId);
    if (!f.logId || !XT.get('logs', f.logId)) {
      // no log chosen yet: this month's business log first
      var a = XT.logsActive().sort(function (x, y) {
        return x.group.localeCompare(y.group) || y.start.localeCompare(x.start);
      })[0];
      if (!a) return XT.toast('Create a log first.');
      f = blank(a.id);
    }
    if (opts.draft) applyDraft(f, opts.draft);
    var log = XT.get('logs', f.logId);
    var readOnly = log && log.status === 'archived';
    var startJSON = JSON.stringify(f);
    var p = XT.panel({
      title: f.id ? (readOnly ? 'Expense' : 'Edit Expense') : 'New Expense',
      back: 'Cancel',
      right: readOnly
        ? null
        : {
            label: 'Save',
            fn: function () {
              save('confirmed');
            }
          },
      cls: 'expense-panel',
      onBack: function () {
        if (readOnly || JSON.stringify(f) === startJSON) return discardNew();
        XT.confirmBox({
          title: 'Discard Changes?',
          text: 'Your changes to this expense haven’t been saved.',
          ok: 'Discard',
          danger: true,
          cancel: 'Keep Editing'
        }).then(function (y) {
          if (y) {
            discardNew();
            XT.closePanel(p);
          }
        });
        return false;
      }
    });
    cur = {f: f, p: p, readOnly: readOnly};
    function discardNew() {
      f.docs.forEach(function (d) {
        if (!Store.get('documents', d.id)) Files.discard(d);
      });
    }
    draw();
    wire();
    return p;
  }

  // A draft from the assistant: its photo(s), what it read or was told, and the lists it named
  // draft: {fields (as Read With Claude returns them), confidence, docs, categoryId, paymentId, clientId, notes}
  function applyDraft(f, d) {
    (d.docs || []).forEach(function (doc) {
      if (
        !f.docs.some(function (x) {
          return x.id === doc.id;
        })
      )
        f.docs.push(doc);
    });
    Reading.apply(f, {fields: d.fields || {}, confidence: d.confidence || {}, model: 'assistant'});
    ['categoryId', 'paymentId', 'clientId'].forEach(function (k) {
      if (d[k]) f[k] = d[k];
    });
    if (d.notes) f.notes = d.notes;
  }

  // "AM Ltd · Dec 2026" for a monthly log, so it fits on one line; a custom name as it is
  function shortLog(l) {
    var monthly = l.start.slice(8) === '01' && l.end === Money.monthEnd(l.start);
    return monthly && l.name === XT.makeLog(l.entityId, l.start, l.end).name
      ? XT.nameOf('entities', l.entityId) + ' · ' + Money.MON[+l.start.slice(5, 7) - 1] + ' ' + l.start.slice(0, 4)
      : l.name;
  }
  function row(key, label, value, set, opts) {
    opts = opts || {};
    var warn = cur.f.uncertain[key] ? ' warn' : '';
    return (
      '<div class="frow' +
      warn +
      (opts.req ? ' req' : '') +
      '" data-row="' +
      key +
      '"><span class="lbl">' +
      label +
      '</span>' +
      (opts.html ||
        '<span class="val' + (set ? ' set' : '') + '">' + esc(value) + '</span><span class="chev">›</span>') +
      '</div>'
    );
  }

  function draw() {
    var f = cur.f,
      p = cur.p,
      ro = cur.readOnly;
    var log = XT.get('logs', f.logId),
      ent = XT.get('entities', f.entityId);
    var vs = vatSummary(f);
    var h = '';
    if (ro)
      h +=
        '<div class="banner info">This log is archived, so this expense is read-only. Restore the log to change it.</div>';
    if (f.status === 'void')
      h += '<div class="banner">This expense is void: it isn’t counted anywhere. Restore it from More below.</div>';
    if (f.status === 'pending')
      h += '<div class="banner">Saved on this device; its files will finish uploading when you’re online.</div>';
    if (f.checks.length)
      h +=
        '<div class="banner"><b>Please check</b><ul style="margin:6px 0 0;padding-left:18px">' +
        f.checks
          .map(function (c) {
            return '<li>' + esc(c) + '</li>';
          })
          .join('') +
        '</ul></div>';
    h += '<div class="list form-rows">' + row('log', 'Log', log ? shortLog(log) : 'Choose a Log', !!log) + '</div>';
    if (!ro)
      h +=
        '<button class="btn scan-btn" id="x-scan" type="button">' +
        XT.icon('camera') +
        ' Scan Receipt or Invoice</button>' +
        '<input type="file" id="x-cam" accept="image/*" capture="environment" hidden>' +
        '<input type="file" id="x-lib" accept="image/*" multiple hidden>' +
        '<input type="file" id="x-file" accept="image/*,application/pdf,.heic,.pdf" multiple hidden>';
    if (f.docs.length && !ro)
      h +=
        '<button class="btn wide" id="x-read" type="button" style="margin:-4px 0 12px">' +
        XT.icon('spark') +
        ' Read With Claude</button>';
    h += '<div class="list form-rows">';
    h += row('date', 'Date', '', true, {
      req: true,
      html: '<input type="date" id="x-date" value="' + esc(f.date) + '"' + (ro ? ' disabled' : '') + '>'
    });
    h += row('amount', 'Amount', '', true, {
      req: true,
      html:
        '<select id="x-cur" style="width:86px;flex:none"' +
        (ro ? ' disabled' : '') +
        '>' +
        CURRENCIES.map(function (c) {
          return '<option' + (c === f.currency ? ' selected' : '') + '>' + c + '</option>';
        }).join('') +
        '</select><input id="x-amount" class="amount-input" inputmode="decimal" placeholder="0.00" value="' +
        esc(Money.plain(f.gross)) +
        '"' +
        (ro ? ' disabled' : '') +
        '>'
    });
    if (f.currency !== 'GBP')
      h += row('fx', 'FX Rate', '', true, {
        html:
          '<input id="x-fx" inputmode="decimal" placeholder="GBP per 1 ' +
          esc(f.currency) +
          '" value="' +
          esc(f.fxRate || '') +
          '"' +
          (ro ? ' disabled' : '') +
          '><span class="small muted">' +
          (f.fxRate && f.gross !== null
            ? '= ' + Money.fmt(Money.toBase(f.gross, f.currency, f.fxRate))
            : 'GBP per 1 ' + esc(f.currency)) +
          '</span>'
      });
    h += row('vat', 'VAT', vs.text, !vs.unknown);
    h += row('category', 'Category', '', !!f.categoryId, {
      html:
        '<span class="val' +
        (f.categoryId ? ' set' : '') +
        '">' +
        (f.categoryId
          ? '<i class="dot" style="background:' +
            esc(XT.catColour(f.categoryId)) +
            '"></i>' +
            esc(XT.nameOf('categories', f.categoryId))
          : 'Uncategorised') +
        '</span><span class="chev">›</span>'
    });
    h += row('payment', 'Payment', XT.nameOf('payments', f.paymentId, 'None'), !!f.paymentId);
    h += row('client', 'Client', XT.nameOf('clients', f.clientId, 'None'), !!f.clientId);
    h += row('description', 'Description', f.description || 'None', !!f.description);
    h += row(
      'merchant',
      'Merchant',
      f.merchantId
        ? XT.nameOf('merchants', f.merchantId, f.merchantName)
        : f.merchantName
          ? f.merchantName + ' (New)'
          : 'None',
      !!(f.merchantId || f.merchantName)
    );
    h += row('refund', 'Refund', '', true, {
      html:
        '<span class="val">' +
        (f.docType === 'credit' ? 'Money Back (Negative)' : 'No') +
        '</span><input type="checkbox" class="switch" id="x-refund" aria-label="Refund"' +
        (f.docType === 'credit' ? ' checked' : '') +
        (ro ? ' disabled' : '') +
        '>'
    });
    h +=
      '<div class="frow" data-row="files"><span class="lbl">Files</span><span class="val' +
      (f.docs.length ? ' set' : '') +
      '">' +
      (f.docs.length ? f.docs.length + ' attached · Add' : 'None · Tap to Add') +
      '</span>' +
      (ro ? '' : '<span class="chev">›</span>') +
      '</div>';
    if (f.docs.length)
      h +=
        '<div class="thumbs">' +
        f.docs
          .map(function (d, i) {
            return (
              '<div class="thumb" data-doc="' +
              i +
              '" id="th-' +
              esc(d.id) +
              '">' +
              (d.mime === 'application/pdf' ? 'PDF' : '') +
              (ro ? '' : '<button class="x" data-rm="' + i + '" aria-label="Remove File">✕</button>') +
              '<span class="st">' +
              (d.uploadState === 'verified' ? 'Saved' : 'Not Uploaded') +
              '</span></div>'
            );
          })
          .join('') +
        '</div>';
    h += row('template', 'Quick Template', 'Choose', false);
    h +=
      '<div class="frow" data-row="notes" style="cursor:default"><span class="lbl">Notes</span><input id="x-notes" placeholder="Optional" value="' +
      esc(f.notes) +
      '"' +
      (ro ? ' disabled' : '') +
      '></div>';
    h += '</div>';
    if (f.lines.length)
      h +=
        '<div class="section-title">Line Items</div><div class="list">' +
        f.lines
          .map(function (l) {
            return (
              '<div class="row" style="cursor:default"><span class="main"><span class="t">' +
              esc(l.description || 'Item') +
              '</span>' +
              (l.quantity ? '<span class="s"> × ' + esc(l.quantity) + '</span>' : '') +
              '</span><span class="v">' +
              Money.fmt(l.grossMinor, f.currency) +
              '</span></div>'
            );
          })
          .join('') +
        '</div>';
    if (!ro) {
      h +=
        '<div class="btns" style="margin-top:6px"><button class="btn" id="x-draft" type="button">Save Draft</button><button class="btn primary" id="x-save" type="button">Save</button></div>';
    }
    if (f.id) {
      h += '<div class="section-title">More</div><div class="list">';
      if (f.status !== 'void')
        h +=
          '<button class="row" data-act="copy"><span class="main t">Copy as New Expense</span><span class="chev">›</span></button>';
      if (!ro && f.status !== 'void')
        h +=
          '<button class="row" data-act="move"><span class="main t">Move to Log</span><span class="chev">›</span></button>';
      if (!ro)
        h +=
          '<button class="row" data-act="numbers"><span class="main t">Receipt Numbers</span><span class="chev">›</span></button>' +
          '<button class="row" data-act="tpl"><span class="main t">Save as Quick Template</span><span class="chev">›</span></button>';
      if (!ro && f.status !== 'void')
        h +=
          '<button class="row" data-act="void"><span class="main t" style="color:var(--bad)">Void Expense</span></button>';
      if (!ro && f.status === 'void')
        h += '<button class="row" data-act="unvoid"><span class="main t">Restore Expense</span></button>';
      h +=
        '<button class="row" data-act="details"><span class="main t">Details &amp; History</span><span class="chev">›</span></button></div>';
    } else if (!ro) {
      h +=
        '<div class="list" style="margin-top:12px"><button class="row" data-act="numbers"><span class="main t">Receipt Numbers</span><span class="chev">›</span></button><button class="row" data-act="tpl"><span class="main t">Save as Quick Template</span><span class="chev">›</span></button></div>';
    }
    XT.$('.panel-body', p).innerHTML = h;
    // thumbnails of photos
    f.docs.forEach(function (d) {
      if (d.mime === 'application/pdf' || d.mime.indexOf('heic') > 0 || d.mime.indexOf('heif') > 0) return;
      Files.blob(d)
        .then(function (b) {
          var el = document.getElementById('th-' + d.id);
          if (el) el.style.backgroundImage = 'url(' + URL.createObjectURL(b) + ')';
        })
        .catch(function () {});
    });
  }

  function wire() {
    var p = cur.p;
    // typing: update state without redrawing (keeps the keyboard up)
    p.addEventListener('input', function (ev) {
      var f = cur.f,
        t = ev.target;
      if (t.id === 'x-amount') {
        var old = f.gross;
        f.gross = Money.parseMinor(t.value);
        if (f.gross !== null) f.gross = Math.abs(f.gross);
        touched('amount');
        // a single VAT rate follows the amount (unless VAT was typed from the document)
        if (f.allocs.length === 1 && f.allocs[0].gross === old && f.allocs[0].source !== 'document') {
          VatForm.setSingle(f, f.allocs[0].codeId);
        }
        var vv = XT.$('[data-row="vat"] .val', cur.p);
        if (vv) vv.textContent = vatSummary(f).text;
      }
      if (t.id === 'x-fx') {
        var r = Number(t.value);
        f.fxRate = isFinite(r) && r > 0 ? r : null;
        touched('fx');
      }
      if (t.id === 'x-notes') f.notes = t.value;
    });
    p.addEventListener('change', function (ev) {
      var f = cur.f,
        t = ev.target;
      if (t.id === 'x-date') {
        f.date = t.value || f.date;
        touched('date');
        var log = XT.get('logs', f.logId);
        if (log && (f.date < log.start || f.date > log.end))
          XT.toast('That date is outside ' + log.name + '. That’s allowed; it will show as out of period.');
      }
      if (t.id === 'x-cur') {
        f.currency = t.value;
        if (f.currency === 'GBP') f.fxRate = null;
        draw();
      }
      if (t.id === 'x-fx') draw();
      if (t.id === 'x-file' || t.id === 'x-cam' || t.id === 'x-lib') {
        addFiles(t.files);
        t.value = '';
      }
      if (t.id === 'x-refund') {
        f.docType = t.checked ? 'credit' : 'receipt';
        draw();
      }
    });
    // drag and drop files on Windows
    p.addEventListener('dragover', function (ev) {
      if (cur.readOnly) return;
      ev.preventDefault();
      p.classList.add('drop');
    });
    p.addEventListener('dragleave', function () {
      p.classList.remove('drop');
    });
    p.addEventListener('drop', function (ev) {
      ev.preventDefault();
      p.classList.remove('drop');
      if (!cur.readOnly && ev.dataTransfer.files.length) addFiles(ev.dataTransfer.files);
    });
    XT.onTap(p, '[data-row], #x-scan, #x-read, #x-draft, #x-save, [data-act], .thumb, .x', function (el, ev) {
      if (cur.readOnly && !el.dataset.doc && el.dataset.act !== 'details' && el.dataset.act !== 'copy') return;
      if (el.classList.contains('x')) {
        ev.stopPropagation();
        return removeFile(+el.dataset.rm);
      }
      if (el.dataset.doc !== undefined)
        return Files.open(cur.f.docs[+el.dataset.doc]).catch(function (e) {
          XT.toast('Couldn’t open the file: ' + e.message);
        });
      if (el.id === 'x-scan') return chooseSource();
      if (el.id === 'x-read') return readNow();
      if (el.id === 'x-draft') return save('draft');
      if (el.id === 'x-save') return save('confirmed');
      if (el.dataset.act) return act(el.dataset.act);
      tapRow(el.dataset.row, ev);
    });
  }
  function touched(k) {
    cur.f.touched[k] = true;
    if (cur.f.uncertain[k]) {
      delete cur.f.uncertain[k];
      var r = XT.$('[data-row="' + k + '"]', cur.p);
      if (r) r.classList.remove('warn');
    }
  }

  function tapRow(key, ev) {
    var f = cur.f;
    if (ev && ev.target.closest('input,select')) return;
    touched(key);
    if (key === 'log') {
      return Pickers.choose(
        'Log',
        XT.logsActive()
          .sort(function (a, b) {
            return b.start.localeCompare(a.start);
          })
          .map(function (l) {
            return {id: l.id, name: l.name, sub: Money.periodLabel(l.start, l.end)};
          }),
        f.logId,
        function (it) {
          var l = XT.get('logs', it.id);
          if (f.id && l.entityId !== f.entityId)
            return XT.toast('An expense can only move to a log of the same business; use Move to Log for this one.');
          f.logId = l.id;
          if (l.entityId !== f.entityId) {
            f.entityId = l.entityId;
            applyDefaults(f);
          }
          draw();
        },
        'No active logs.'
      );
    }
    if (key === 'vat') return VatForm.open(f, draw);
    if (key === 'files') return chooseSource();
    if (key === 'refund') {
      var sw = XT.$('#x-refund', cur.p);
      sw.checked = !sw.checked;
      return sw.dispatchEvent(new Event('change', {bubbles: true}));
    }
    if (key === 'category' || key === 'payment' || key === 'client' || key === 'merchant') {
      var col = {category: 'categories', payment: 'payments', client: 'clients', merchant: 'merchants'}[key];
      var field = {category: 'categoryId', payment: 'paymentId', client: 'clientId', merchant: 'merchantId'}[key];
      return Pickers.list({
        col: col,
        current: f[field],
        defaultFor: key === 'merchant' ? null : {entityId: f.entityId, key: field},
        onPick: function (rec) {
          f[field] = rec ? rec.id : null;
          if (key === 'merchant') {
            if (rec && f.merchantName && Money.norm(f.merchantName) !== Money.norm(rec.name))
              f.aliasFrom = f.merchantName;
            f.merchantName = rec ? rec.name : '';
            if (rec) Pickers.applyMerchantDefaults(f, rec);
          }
          draw();
        }
      });
    }
    if (key === 'description')
      return Pickers.descriptions({
        text: f.description,
        categoryId: f.categoryId,
        onPick: function (t) {
          f.description = t;
          draw();
        }
      });

    if (key === 'template') return pickTemplate();
  }

  // ---- where the receipt comes from: camera, photo library, or a saved / emailed file ----
  function chooseSource() {
    // a computer has no camera sheet: go straight to choosing a file (or drag one in)
    if (window.matchMedia && matchMedia('(pointer: fine)').matches) return XT.$('#x-file', cur.p).click();
    XT.actionSheet(
      'Add Receipt or Invoice',
      [
        {label: 'Take Photo', value: 'x-cam', icon: 'camera'},
        {label: 'Photo Library', value: 'x-lib', icon: 'image'},
        {label: 'Saved or Emailed File', value: 'x-file', icon: 'file'}
      ],
      'Emailed receipt? In Mail, tap the attachment, then Share › Save to Files, and choose it here.'
    ).then(function (id) {
      if (id && cur) XT.$('#' + id, cur.p).click();
    });
  }

  // ---- receipt / invoice number and supplier VAT number (Claude fills them when it reads a receipt) ----
  function numbersEditor() {
    var f = cur.f;
    var p = XT.panel({
      title: 'Receipt Numbers',
      right: {
        label: 'Done',
        fn: function () {
          f.invoiceNumber = XT.$('#rc-inv', p).value;
          f.supplierVatNumber = XT.$('#rc-vatno', p).value.trim();
          XT.closePanel(p);
          draw();
        }
      },
      body:
        '<label class="field"><span>Receipt / Invoice Number</span><input id="rc-inv" autocomplete="off" value="' +
        esc(f.invoiceNumber) +
        '"></label><label class="field"><span>Supplier VAT Number</span><input id="rc-vatno" autocomplete="off" value="' +
        esc(f.supplierVatNumber) +
        '"></label><p class="muted small">Optional. Read With Claude fills these in from the receipt.</p>'
    });
  }

  // ---- Quick Templates (REF-03): never amounts, dates or files; confirm before replacing anything ----
  function pickTemplate() {
    var f = cur.f;
    var ts = Store.all('templates')
      .filter(function (t) {
        return !t.archived;
      })
      .sort(function (a, b) {
        return a.name.localeCompare(b.name);
      });
    Pickers.choose(
      'Quick Template',
      ts.map(function (t) {
        return {id: t.id, name: t.name, sub: tplSummary(t)};
      }),
      null,
      function (it) {
        var t = Store.get('templates', it.id);
        var map = {
          merchantId: 'Merchant',
          description: 'Description',
          categoryId: 'Category',
          paymentId: 'Payment',
          clientId: 'Client'
        };
        var replacing = Object.keys(map).filter(function (k) {
          return t[k] && f[k] && f[k] !== t[k];
        });
        var apply = function () {
          Object.keys(map).forEach(function (k) {
            if (t[k]) f[k] = t[k];
          });
          if (t.merchantId) f.merchantName = XT.nameOf('merchants', t.merchantId);
          if (t.vatCodeId) VatForm.setSingle(f, t.vatCodeId);
          draw();
          XT.toast('Applied ' + t.name + '. Check the amount and VAT.');
        };
        if (!replacing.length) return apply();
        XT.confirmBox({
          title: 'Apply ' + t.name + '?',
          text:
            'This replaces: ' +
            replacing
              .map(function (k) {
                return map[k];
              })
              .join(', ') +
            '. Date, amount and files are never changed.',
          ok: 'Apply'
        }).then(function (y) {
          if (y) apply();
        });
      },
      'No templates yet. Fill in an expense and choose Save as Quick Template.'
    );
  }
  function tplSummary(t) {
    return [
      XT.nameOf('merchants', t.merchantId),
      t.description,
      XT.nameOf('categories', t.categoryId),
      XT.nameOf('payments', t.paymentId),
      XT.nameOf('clients', t.clientId),
      t.vatCodeId ? XT.nameOf('vatcodes', t.vatCodeId) + ' VAT' : ''
    ]
      .filter(Boolean)
      .join(' · ');
  }
  function saveTemplate() {
    var f = cur.f;
    XT.confirmBox({
      title: 'Save as Quick Template',
      text: 'Saves the merchant, description, category, payment, client and VAT rate. Never the date, amount or files.',
      reason: 'Template Name',
      ok: 'Save'
    }).then(function (name) {
      if (!name) return;
      Store.put('templates', Money.uuid(), {
        name: name,
        merchantId: f.merchantId,
        description: f.description,
        categoryId: f.categoryId,
        paymentId: f.paymentId,
        clientId: f.clientId,
        vatCodeId: f.allocs.length === 1 ? f.allocs[0].codeId : null
      });
      XT.toast('Saved template ' + name + '.');
    });
  }

  // ---- files ----
  function addFiles(list) {
    var f = cur.f;
    Array.prototype.reduce
      .call(
        list,
        function (pr, file) {
          return pr.then(function () {
            return Files.take(file).then(function (r) {
              var inThis = f.docs.some(function (d) {
                return d.sha256 === r.doc.sha256;
              });
              if (inThis) {
                Files.discard(r.doc);
                return XT.toast('That file is already attached here.');
              }
              if (r.duplicate) {
                var owner = Store.all('expenses').filter(function (e) {
                  return (e.docIds || []).indexOf(r.duplicate.id) >= 0;
                })[0];
                return XT.confirmBox({
                  title: 'Already Saved',
                  text:
                    'This exact file is already attached to ' +
                    (owner
                      ? esc(
                          (owner.merchantName || 'an expense') +
                            ', ' +
                            Money.ukDate(owner.date) +
                            ', ' +
                            Money.fmt(owner.grossMinor, owner.currency)
                        )
                      : 'another expense') +
                    '. Attach it again anyway?',
                  reason: 'Reason',
                  ok: 'Attach Anyway'
                }).then(function (why) {
                  if (!why) return Files.discard(r.doc);
                  r.doc.duplicateOf = r.duplicate.id;
                  r.doc.duplicateReason = why;
                  f.docs.push(r.doc);
                });
              }
              f.docs.push(r.doc);
            });
          });
        },
        Promise.resolve()
      )
      .catch(function (e) {
        XT.toast(e.message);
      })
      .then(function () {
        if (f.docType === 'none' && f.docs.length) f.docType = 'receipt';
        draw();
        var s = Store.settings();
        var fresh = f.gross === null || !f.touched.amount;
        if (f.docs.length && fresh && s.ocrAuto !== false && (s.ocrConsent || !s.ocrAsked)) readNow();
      });
  }
  function removeFile(i) {
    var f = cur.f,
      d = f.docs[i];
    var saved = !!Store.get('documents', d.id);
    var go = function () {
      f.docs.splice(i, 1);
      if (!saved) Files.discard(d);
      draw();
    };
    if (!saved) return go();
    XT.confirmBox({
      title: 'Detach File?',
      text: 'It is detached from this expense when you save. The original file is kept, never deleted.',
      ok: 'Detach'
    }).then(function (y) {
      if (y) go();
    });
  }

  // Read With Claude for the open form; redraw only if the same form is still open
  function readNow() {
    Reading.read(cur.f, cur.p, function (f) {
      if (cur && cur.f === f) draw();
    });
  }

  // ---- saving (CAP-05, CAP-06) ----
  var saving = false;
  function save(status) {
    if (saving) return;
    var f = cur.f,
      p = cur.p;
    var dateOk = Money.parseDate(f.date);
    if (status === 'confirmed') {
      if (!dateOk) return XT.toast('Please enter a valid date.');
      if (f.gross === null || f.gross === 0) {
        XT.$('#x-amount', p).focus();
        return XT.toast('Please enter the amount.');
      }
    } else if (f.gross === null && !f.docs.length && !f.description && !f.merchantName)
      return XT.toast('Nothing to save yet.');
    var log = XT.get('logs', f.logId);
    if (!log) return XT.toast('Choose a log.');
    if (log.status !== 'active') return XT.toast(log.name + ' is archived. Restore it first.');
    var steps = Promise.resolve(true);
    // uncertain key values must be looked at
    var unsure = Object.keys(f.uncertain).filter(function (k) {
      return ['date', 'amount', 'vat', 'merchant'].indexOf(k) >= 0;
    });
    if (status === 'confirmed' && unsure.length)
      steps = steps.then(function () {
        return XT.confirmBox({
          title: 'Please Confirm',
          text:
            'These were read with low confidence: <b>' +
            unsure
              .map(function (k) {
                return k[0].toUpperCase() + k.slice(1);
              })
              .join(', ') +
            '</b>. Are they right?',
          ok: 'They’re Right',
          cancel: 'Check Again'
        }).then(function (y) {
          if (y) f.uncertain = {};
          return y;
        });
      });
    if (status === 'confirmed' && f.currency !== 'GBP' && !f.fxRate)
      steps = steps.then(function (ok) {
        if (!ok) return false;
        return XT.confirmBox({
          title: 'No Exchange Rate',
          text: 'Without a GBP rate this expense is left out of GBP totals (and listed as unresolved) until you add one.',
          ok: 'Save Anyway',
          cancel: 'Add Rate'
        });
      });
    var dupReason = null;
    if (status === 'confirmed')
      steps = steps.then(function (ok) {
        if (!ok) return false;
        var d = possibleDuplicate(f);
        if (!d) return true;
        return XT.confirmBox({
          title: 'Possible Duplicate',
          text:
            'Looks like one already in ' +
            esc(XT.nameOf('logs', d.logId)) +
            ': ' +
            esc(
              (d.merchantName || 'No merchant') +
                ', ' +
                Money.ukDate(d.date) +
                ', ' +
                Money.fmt(d.grossMinor, d.currency) +
                (d.invoiceNumber ? ', no. ' + d.invoiceNumber : '')
            ) +
            '. If it’s the same expense, attach this file to that one instead. Save as a separate expense?',
          reason: 'Why It’s Not a Duplicate',
          ok: 'Save Separately'
        }).then(function (why) {
          dupReason = why || null;
          return !!why;
        });
      });
    steps.then(function (ok) {
      if (!ok) return;
      saving = true;
      var id = f.id || Money.uuid();
      var isNew = !f.id;
      // a typed merchant name becomes a saved merchant
      if (!f.merchantId && f.merchantName.trim()) {
        var mid = Money.uuid();
        Store.put('merchants', mid, {
          name: f.merchantName.trim(),
          address: f.merchantAddress || '',
          vatNumber: f.supplierVatNumber || '',
          aliases: [],
          defaults: {},
          fav: false
        });
        f.merchantId = mid;
      }
      var newDocs = f.docs.filter(function (d) {
        return !Store.get('documents', d.id);
      });
      newDocs.forEach(function (d) {
        Store.put('documents', d.id, d, 'create');
      });
      var rec = toRecord(f, status);
      if (dupReason) rec.duplicateOverride = dupReason;
      var prev = f.id ? Store.get('expenses', f.id) : null;
      if (prev && prev.duplicateOverride && !dupReason) rec.duplicateOverride = prev.duplicateOverride;
      var btn = XT.$('#x-save', p);
      if (btn) {
        btn.disabled = true;
        btn.textContent = 'Saving…';
      }
      var needUpload = f.docs.some(function (d) {
        var s = Store.get('documents', d.id);
        return s && s.uploadState !== 'verified';
      });
      var upload = needUpload ? Files.commitDocs(rec.docIds) : Promise.resolve();
      upload
        .then(
          function () {
            return true;
          },
          function (e) {
            console.warn(e);
            return false;
          }
        )
        .then(function (uploaded) {
          if (!uploaded) {
            rec.saveAs = status;
            rec.status = 'pending';
          }
          Store.put('expenses', id, rec, isNew ? 'create' : prev && prev.status === 'void' ? 'restore' : 'edit');
          afterSave(f, rec);
          return Store.flush().then(function () {
            saving = false;
            XT.closePanel(p);
            cur = null;
            var durable = Store.isDurable('expenses', id);
            XT.toast(
              rec.status === 'pending'
                ? 'Saved on this device. Files will upload when you’re online.'
                : !durable
                  ? 'Saved on this device; it will sync when you’re online.'
                  : status === 'draft'
                    ? 'Draft saved.'
                    : 'Saved.'
            );
            XT.go('#/log/' + rec.logId);
          });
        })
        .catch(function (e) {
          saving = false;
          if (btn) {
            btn.disabled = false;
            btn.textContent = 'Save';
          }
          XT.toast('Couldn’t save: ' + e.message);
        });
    });
  }
  function possibleDuplicate(f) {
    var n = Money.norm(f.merchantName || XT.nameOf('merchants', f.merchantId));
    var gross = (f.docType === 'credit' ? -1 : 1) * f.gross;
    return Store.all('expenses').filter(function (e) {
      if (e.id === f.id || e.status === 'void' || e.status === 'draft') return false;
      if (
        f.invoiceNumber.trim() &&
        e.invoiceNumber &&
        e.invoiceNumber === f.invoiceNumber.trim() &&
        Money.norm(e.merchantName) === n
      )
        return true;
      return e.date === f.date && e.grossMinor === gross && Money.norm(e.merchantName) === n && n;
    })[0];
  }
  // Learn only from what you confirmed: Recent lists, merchant aliases and a default category (spec 04, REF-01)
  function afterSave(f, rec) {
    var s = Store.settings();
    if (s.lastLogId !== rec.logId) {
      s.lastLogId = rec.logId;
      Store.put('settings', 'owner', s, null);
    }
    if (rec.status !== 'confirmed') return;
    ['merchants', 'categories', 'payments', 'clients'].forEach(function (c, i) {
      Pickers.touch(c, [rec.merchantId, rec.categoryId, rec.paymentId, rec.clientId][i]);
    });
    if (rec.description)
      Pickers.touch('descriptions', Pickers.saveDescription(rec.description, rec.categoryId, false).id);
    var m = rec.merchantId && Store.get('merchants', rec.merchantId);
    if (m) {
      var changed = false;
      m.defaults = m.defaults || {};
      if (!m.defaults.categoryId && rec.categoryId) {
        m.defaults.categoryId = rec.categoryId;
        changed = true;
      }
      if (f.aliasFrom && (m.aliases || []).indexOf(f.aliasFrom) < 0) {
        m.aliases = (m.aliases || []).concat([f.aliasFrom]);
        changed = true;
      }
      if (!m.vatNumber && rec.supplierVatNumber) {
        m.vatNumber = rec.supplierVatNumber;
        changed = true;
      }
      if (changed) Store.put('merchants', m.id, m);
    }
  }

  // ---- More: move, void, restore, details ----
  function act(a) {
    var f = cur.f;
    if (a === 'tpl') return saveTemplate();
    if (a === 'numbers') return numbersEditor();
    if (a === 'move')
      return Logs.pickMove([f.id], function () {
        XT.closePanel(cur.p);
        cur = null;
      });
    if (a === 'copy') {
      XT.closePanel(cur.p);
      cur = null;
      return open({copyOf: f.id});
    }
    if (a === 'void')
      return voidExpense(f.id, function () {
        XT.closePanel(cur.p);
        cur = null;
      });
    if (a === 'unvoid') {
      restoreExpense(f.id);
      XT.closePanel(cur.p);
      cur = null;
      return;
    }
    if (a === 'details') return details(f.id);
  }
  // Void (asks for a reason; the record and its files are kept), with Undo
  function voidExpense(id, after) {
    return XT.confirmBox({
      title: 'Void This Expense?',
      text: 'It stops counting in totals and exports. The record and its files are kept, and you can restore it.',
      reason: 'Reason',
      ok: 'Void',
      danger: true
    }).then(function (why) {
      if (!why) return;
      var e = Store.get('expenses', id);
      e.status = 'void';
      e.voidReason = why;
      e.voidedAt = new Date().toISOString();
      Store.put('expenses', id, e, 'void', why);
      if (after) after();
      XT.toast('Expense voided.', function () {
        restoreExpense(id, 'Undo');
      });
    });
  }
  function restoreExpense(id, why) {
    var e = Store.get('expenses', id);
    if (!e || e.status !== 'void') return;
    e.status = 'confirmed';
    delete e.voidReason;
    delete e.voidedAt;
    Store.put('expenses', id, e, 'restore', why);
    if (!why) XT.toast('Expense restored.');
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

  function details(id) {
    var e = Store.get('expenses', id);
    var hist = Store.all('audit')
      .filter(function (a) {
        return a.col === 'expenses' && a.id === id;
      })
      .sort(function (a, b) {
        return a.at.localeCompare(b.at);
      });
    var docs = (e.docIds || []).map(function (d) {
      return Store.get('documents', d);
    });
    var h =
      '<div class="card small"><div><b>Expense ID</b><br><span class="muted">' +
      esc(id) +
      '</span></div><div style="margin-top:8px"><b>Status</b> ' +
      esc(e.status) +
      (e.duplicateOverride ? '<br><b>Kept separate because</b> ' + esc(e.duplicateOverride) : '') +
      (e.voidReason ? '<br><b>Void reason</b> ' + esc(e.voidReason) : '') +
      '</div><div style="margin-top:8px"><b>Net / VAT / Gross</b> ' +
      Money.fmt(e.netMinor, e.currency) +
      ' / ' +
      Money.fmt(e.vatMinor, e.currency) +
      ' / ' +
      Money.fmt(e.grossMinor, e.currency) +
      (e.currency !== 'GBP' ? ' (' + Money.fmt(e.baseGrossMinor) + ' at ' + esc(e.fxRate || '?') + ')' : '') +
      '<br><b>Recoverable VAT</b> ' +
      Money.fmt(e.recoverableMinor, e.currency) +
      '</div></div>';
    h +=
      '<div class="section-title">Files</div><div class="list">' +
      (docs.length
        ? docs
            .map(function (d) {
              return d
                ? '<div class="row" style="cursor:default"><span class="main"><span class="t">' +
                    esc(d.originalName) +
                    '</span><br><span class="s">' +
                    esc(d.mime) +
                    ' · ' +
                    Math.round(d.bytes / 1024) +
                    ' KB · ' +
                    esc(d.uploadState) +
                    '<br>SHA-256 ' +
                    esc(d.sha256.slice(0, 16)) +
                    '…<br>' +
                    esc(Files.link(d.id)) +
                    '</span></span></div>'
                : '';
            })
            .join('')
        : '<div class="empty">No files (Missing Evidence).</div>') +
      '</div>';
    h +=
      '<div class="section-title">History</div><div class="list">' +
      hist
        .map(function (a) {
          var ch = [];
          if (a.before && a.after)
            Object.keys(a.after).forEach(function (k) {
              if (
                ['version', 'updatedAt', 'createdAt', 'ocr'].indexOf(k) < 0 &&
                JSON.stringify(a.before[k]) !== JSON.stringify(a.after[k])
              )
                ch.push(k);
            });
          return (
            '<div class="row" style="cursor:default"><span class="main"><span class="t">' +
            esc(a.action[0].toUpperCase() + a.action.slice(1)) +
            '</span><br><span class="s">' +
            esc(new Date(a.at).toLocaleString('en-GB')) +
            ' · ' +
            esc(a.actor) +
            (a.reason ? ' · ' + esc(a.reason) : '') +
            (ch.length ? '<br>Changed: ' + esc(ch.join(', ')) : '') +
            '</span></span></div>'
          );
        })
        .join('') +
      '</div>';
    XT.panel({title: 'Details & History', body: h});
  }

  window.Expense = {
    open: open,
    toRecord: toRecord,
    fromRecord: fromRecord,
    blank: blank,
    DOC_TYPES: DOC_TYPES,
    CURRENCIES: CURRENCIES,
    current: function () {
      return cur;
    },
    voidExpense: voidExpense,
    restoreExpense: restoreExpense
  };
})();
