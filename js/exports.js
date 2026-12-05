/* Xpense Trak exports (spec EXP-CSV-01 to 03, LOG-04): choose a log (Log basis: by membership) or a month / date
   range (Date basis: by transaction date, across active and archived logs, never double counted), filter, see the
   count and totals, then download the expenses CSV or a ZIP with every CSV, the original receipts and a manifest
   of SHA-256 hashes. A ZIP is never offered as complete if any file fails to download or its hash differs.
   Exports.select() is the one query behind exports, analytics and drill-downs, so their totals always agree. */
(function () {
  'use strict';
  var esc = XT.esc;

  // ---- the shared query ----
  // f: {basis:'date'|'log', logId, from, to, entityId, scope, categoryId, clientId, paymentId, merchantId, status}
  function select(f) {
    var status = f.status || 'confirmed';
    return Store.all('expenses').filter(function (e) {
      if (status === 'confirmed' ? e.status !== 'confirmed' : e.status !== 'draft' && e.status !== 'pending')
        return false;
      if (f.basis === 'log') {
        if (e.logId !== f.logId) return false;
      } else {
        if (f.from && e.date < f.from) return false;
        if (f.to && e.date > f.to) return false;
      }
      if (f.entityId && e.entityId !== f.entityId) return false;
      if (f.scope) {
        var ent = XT.get('entities', e.entityId);
        if ((ent && ent.type === 'personal' ? 'personal' : 'business') !== f.scope) return false;
      }
      if (f.categoryId !== undefined && f.categoryId !== '' && (e.categoryId || 'none') !== f.categoryId) {
        var c = XT.get('categories', e.categoryId);
        if (!c || c.parentId !== f.categoryId) return false;
      }
      if (f.clientId && e.clientId !== f.clientId) return false;
      if (f.paymentId && e.paymentId !== f.paymentId) return false;
      if (f.merchantId && e.merchantId !== f.merchantId) return false;
      return true;
    });
  }
  function ctx(withPaths) {
    return {
      entity: function (id) {
        return XT.get('entities', id);
      },
      log: function (id) {
        return XT.get('logs', id);
      },
      category: function (id) {
        return XT.get('categories', id);
      },
      vatcode: function (id) {
        return XT.get('vatcodes', id);
      },
      name: function (col, id) {
        return XT.nameOf(col, id);
      },
      docs: function (e) {
        return (e.docIds || [])
          .map(function (d) {
            return Store.get('documents', d);
          })
          .filter(Boolean);
      },
      link: Files.link,
      path: withPaths
        ? function (d) {
            return 'receipts/' + d.id + '.' + Files.ext(d);
          }
        : null
    };
  }
  function describe(f) {
    var bits = [
      f.basis === 'log'
        ? 'Log basis: ' + XT.nameOf('logs', f.logId)
        : 'Date basis: ' + Money.ukDate(f.from) + ' – ' + Money.ukDate(f.to)
    ];
    if (f.entityId) bits.push(XT.nameOf('entities', f.entityId));
    if (f.scope) bits.push(f.scope === 'personal' ? 'Personal' : 'Business');
    if (f.categoryId) bits.push(XT.nameOf('categories', f.categoryId, 'Uncategorised'));
    if (f.clientId) bits.push(XT.nameOf('clients', f.clientId));
    if (f.paymentId) bits.push(XT.nameOf('payments', f.paymentId));
    if (f.merchantId) bits.push(XT.nameOf('merchants', f.merchantId));
    bits.push(f.status === 'draft' ? 'Drafts only' : 'Confirmed only');
    return bits.join(' · ');
  }
  function fileStem(f) {
    if (f.basis === 'log') {
      var l = XT.get('logs', f.logId);
      return (
        'expenses_' +
        (l ? l.start.slice(0, 7) : 'log') +
        (l && l.entityId ? '_' + XT.nameOf('entities', l.entityId).replace(/[^A-Za-z0-9]+/g, '') : '')
      );
    }
    if (
      f.from &&
      f.to &&
      f.from.slice(0, 7) === f.to.slice(0, 7) &&
      f.from.slice(8) === '01' &&
      f.to === Money.monthEnd(f.from)
    )
      return 'expenses_' + f.from.slice(0, 7);
    return 'expenses_' + f.from + '_to_' + f.to;
  }

  // ---- download / share ----
  function deliver(name, data, type) {
    var blob = new Blob([data], {type: type});
    var file = typeof File !== 'undefined' ? new File([blob], name, {type: type}) : null;
    if (file && navigator.canShare && navigator.canShare({files: [file]}) && /iPhone|iPad/.test(navigator.userAgent))
      return navigator.share({files: [file], title: name}).catch(function (e) {
        if (e.name !== 'AbortError') save();
      });
    save();
    function save() {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        URL.revokeObjectURL(a.href);
        a.remove();
      }, 2000);
    }
    return Promise.resolve();
  }

  function record(f, list, t, kind, manifestId) {
    var id = manifestId || Money.uuid();
    var rec = {
      at: new Date().toISOString(),
      kind: kind,
      basis: f.basis,
      filters: f,
      count: list.length,
      grossGBPMinor: t.gross,
      vatGBPMinor: t.vat,
      manifestId: id
    };
    if (f.basis === 'log') {
      var l = Store.get('logs', f.logId);
      rec.logRevision = l.revision || 0;
      l.exports = (l.exports || []).concat([{at: rec.at, id: id, count: list.length, grossGBPMinor: t.gross}]);
      Store.put('logs', l.id, l, null);
    }
    Store.put('exports', id, rec, 'export');
    return id;
  }

  // Title and period for the claim sheet: the log's, or the business (or "Expenses") and the dates
  function claimMeta(f, t) {
    var full = function (iso) {
      return +iso.slice(8, 10) + ' ' + Money.MONTHS[+iso.slice(5, 7) - 1] + ' ' + iso.slice(0, 4);
    };
    var l = f.basis === 'log' ? XT.get('logs', f.logId) : null;
    var from = l ? l.start : f.from,
      to = l ? l.end : f.to;
    var title = l
      ? l.name
      : (f.entityId ? XT.nameOf('entities', f.entityId) : 'Expenses') +
        ' - ' +
        (from.slice(0, 7) === to.slice(0, 7) ? Money.monthLabel(from) : full(from) + ' to ' + full(to));
    return {title: title, period: full(from) + ' - ' + full(to), totalMinor: t.gross};
  }
  function claimFile(f, list, t) {
    var m = claimMeta(f, t);
    return {
      name: 'Expenses ' + m.title.replace(/[^A-Za-z0-9 ._-]+/g, '') + '.csv',
      data: Csv.claimCsv(sorted(list), m, ctx(false))
    };
  }
  function csvOnly(f) {
    var list = select(f);
    var t = Money.totals(list);
    var c = claimFile(f, list, t);
    record(f, list, t, 'csv');
    return deliver(c.name, c.data, 'text/csv;charset=utf-8');
  }
  function sorted(list) {
    return list.slice().sort(function (a, b) {
      return a.date.localeCompare(b.date) || String(a.createdAt).localeCompare(String(b.createdAt));
    });
  }

  // Build the full ZIP. progress(text) reports each file; rejects if any original can't be fetched or verified.
  function buildZip(f, progress) {
    var list = sorted(select(f));
    var t = Money.totals(list);
    var c = ctx(true);
    var docs = [];
    list.forEach(function (e) {
      c.docs(e).forEach(function (d) {
        docs.push(d);
      });
    });
    var files = [],
      failed = [],
      manifestFiles = [];
    return docs
      .reduce(function (p, d, i) {
        return p.then(function () {
          progress('Fetching receipt ' + (i + 1) + ' of ' + docs.length + '…');
          return Files.blob(d)
            .then(function (b) {
              return b.arrayBuffer();
            })
            .then(function (buf) {
              return Files.sha256(buf).then(function (h) {
                if (h !== d.sha256) throw new Error('hash differs');
                var path = c.path(d);
                files.push({name: path, data: new Uint8Array(buf)});
                manifestFiles.push({path: path, documentId: d.id, sha256: h, bytes: buf.byteLength, mime: d.mime});
              });
            })
            .catch(function (e) {
              failed.push(d.originalName + ' (' + (e.message || e) + ')');
            });
        });
      }, Promise.resolve())
      .then(function () {
        if (failed.length)
          throw new Error('These files couldn’t be fetched or checked, so the ZIP wasn’t made: ' + failed.join('; '));
        var manifestId = Money.uuid();
        var csvs = [
          [claimFile(f, list, t).name, Csv.claimCsv(list, claimMeta(f, t), c)],
          ['expenses.csv', Csv.expensesCsv(list, c)],
          ['documents.csv', Csv.documentsCsv(list, c)],
          ['vat_breakdown.csv', Csv.vatCsv(list, c)],
          ['expense_lines.csv', Csv.linesCsv(list, c)],
          ['category_summary.csv', Csv.summaryCsv(list, c)]
        ];
        var manifest = {
          app: 'Xpense Trak',
          schemaVersion: 1,
          manifestId: manifestId,
          createdAt: new Date().toISOString(),
          basis: f.basis === 'log' ? 'Log basis' : 'Date basis',
          filters: f,
          description: describe(f),
          counts: {expenses: list.length, documents: docs.length},
          totals: {
            grossGBP: Csv.money(t.gross),
            vatGBP: Csv.money(t.vat),
            recoverableVATGBP: Csv.money(t.recoverable),
            refundsGBP: Csv.money(t.refunds),
            unresolvedFX: t.fxMissing,
            missingEvidence: t.missingEvidence
          },
          files: manifestFiles
        };
        var all = csvs
          .map(function (x) {
            return {name: x[0], data: x[1]};
          })
          .concat([{name: 'manifest.json', data: JSON.stringify(manifest, null, 2)}])
          .concat(files);
        record(f, list, t, 'zip', manifestId);
        return {name: fileStem(f) + '.zip', data: Csv.zip(all), manifest: manifest};
      });
  }

  // ---- the Export screen ----
  function open(init) {
    var today = Money.todayIso();
    var f = {
      basis: init.logId ? 'log' : 'date',
      logId: init.logId || null,
      from: Money.monthStart(Money.addMonths(today, -1)),
      to: Money.monthEnd(Money.addMonths(today, -1)),
      status: 'confirmed'
    };
    if (init.filters) Object.assign(f, init.filters);
    var p = XT.panel({title: 'Export', body: '<div id="ex"></div>'});
    function opts(col, sel, none) {
      return (
        '<option value="">' +
        none +
        '</option>' +
        XT.active(col)
          .map(function (r) {
            return (
              '<option value="' + esc(r.id) + '"' + (r.id === sel ? ' selected' : '') + '>' + esc(r.name) + '</option>'
            );
          })
          .join('')
      );
    }
    function draw() {
      var list = select(f),
        t = Money.totals(list);
      var logs = Store.all('logs').sort(function (a, b) {
        return b.start.localeCompare(a.start);
      });
      var h =
        '<div class="chips"><button class="chip' +
        (f.basis === 'log' ? ' on' : '') +
        '" data-basis="log">Log Basis</button><button class="chip' +
        (f.basis === 'date' ? ' on' : '') +
        '" data-basis="date">Date Basis</button></div>';
      if (f.basis === 'log')
        h +=
          '<label class="field"><span>Log</span><select data-f="logId">' +
          logs
            .map(function (l) {
              return (
                '<option value="' +
                esc(l.id) +
                '"' +
                (l.id === f.logId ? ' selected' : '') +
                '>' +
                esc(l.name + (l.status === 'archived' ? ' (Archived)' : '')) +
                '</option>'
              );
            })
            .join('') +
          '</select></label><p class="muted small">Everything in this log, including any moved in from other months (with their original dates).</p>';
      else
        h +=
          '<label class="field"><span>Month</span><input type="month" data-f="month" value="' +
          esc(f.from.slice(0, 7)) +
          '"></label><div class="grid2"><label class="field"><span>From</span><input type="date" data-f="from" value="' +
          esc(f.from) +
          '"></label><label class="field"><span>To</span><input type="date" data-f="to" value="' +
          esc(f.to) +
          '"></label></div>';
      h +=
        '<details class="card"><summary style="min-height:30px;cursor:pointer"><b>Filters</b></summary><div style="margin-top:10px">' +
        '<label class="field"><span>Entity</span><select data-f="entityId">' +
        opts('entities', f.entityId, 'All') +
        '</select></label>' +
        '<label class="field"><span>Scope</span><select data-f="scope"><option value="">All</option><option value="business"' +
        (f.scope === 'business' ? ' selected' : '') +
        '>Business</option><option value="personal"' +
        (f.scope === 'personal' ? ' selected' : '') +
        '>Personal</option></select></label>' +
        '<label class="field"><span>Category</span><select data-f="categoryId">' +
        opts('categories', f.categoryId, 'All') +
        '</select></label><label class="field"><span>Client / Project</span><select data-f="clientId">' +
        opts('clients', f.clientId, 'All') +
        '</select></label><label class="field"><span>Payment Method</span><select data-f="paymentId">' +
        opts('payments', f.paymentId, 'All') +
        '</select></label><label class="field"><span>Status</span><select data-f="status"><option value="confirmed">Confirmed</option><option value="draft"' +
        (f.status === 'draft' ? ' selected' : '') +
        '>Drafts Only</option></select></label></div></details>';
      h +=
        '<div class="card"><h3>Check Before Download</h3><table class="t"><tr><td>Expenses</td><td>' +
        list.length +
        '</td></tr><tr><td>Gross (GBP)</td><td>' +
        Money.fmt(t.gross) +
        '</td></tr><tr><td>Refunds</td><td>' +
        Money.fmt(t.refunds) +
        '</td></tr><tr><td>VAT Recorded</td><td>' +
        Money.fmt(t.vat) +
        '</td></tr><tr><td>Recoverable VAT</td><td>' +
        Money.fmt(t.recoverable) +
        '</td></tr><tr><td>Missing Evidence</td><td>' +
        (t.missingEvidence ? '<span class="badge warn">' + t.missingEvidence + '</span>' : '0') +
        '</td></tr><tr><td>Unresolved FX (left out of GBP)</td><td>' +
        (t.fxMissing ? '<span class="badge warn">' + t.fxMissing + '</span>' : '0') +
        '</td></tr><tr><td>Unknown VAT</td><td>' +
        t.unknownVat +
        '</td></tr></table><p class="muted small" style="margin-bottom:0">' +
        esc(describe(f)) +
        '</p></div>';
      if (f.basis === 'log') {
        var l = XT.get('logs', f.logId);
        var outP = list.filter(function (e) {
          return l && (e.date < l.start || e.date > l.end);
        }).length;
        if (outP)
          h +=
            '<div class="banner">' +
            outP +
            ' expense' +
            (outP === 1 ? ' is' : 's are') +
            ' dated outside this log’s period (moved in). They’re included, with their original dates.</div>';
        if (l && (l.exports || []).length)
          h +=
            '<p class="muted small">Exported ' +
            l.exports.length +
            ' time' +
            (l.exports.length === 1 ? '' : 's') +
            ' before; last on ' +
            new Date(l.exports[l.exports.length - 1].at).toLocaleString('en-GB') +
            '.</p>';
      }
      h +=
        '<div class="btns"><button class="btn" data-do="csv"' +
        (list.length ? '' : ' disabled') +
        '>Download Claim CSV</button><button class="btn primary" data-do="zip"' +
        (list.length ? '' : ' disabled') +
        '>CSV + Receipts ZIP</button></div><p id="ex-msg" class="muted small" role="status"></p>' +
        '<p class="muted small">The Claim CSV has the same layout as your reclaim workbook (rows 1–6 and the columns), to paste straight in; its receipt links open the original after you sign in. The ZIP adds the full accountant CSVs and the original receipts, so your accountant needs no account; share it securely.</p>';
      if (f.basis === 'log') {
        var lg = XT.get('logs', f.logId);
        if (lg && lg.status === 'active' && lg.end < Money.monthStart(today))
          h +=
            '<button class="btn wide" data-do="archive" style="margin-top:8px">Archive ' + esc(lg.name) + '</button>';
      }
      XT.$('#ex', p).innerHTML = h;
    }
    p.addEventListener('change', function (ev) {
      var k = ev.target.dataset.f;
      if (!k) return;
      var v = ev.target.value;
      if (k === 'month' && v) {
        f.from = v + '-01';
        f.to = Money.monthEnd(f.from);
      } else f[k] = v || (k === 'status' ? 'confirmed' : '');
      draw();
    });
    XT.onTap(p, '[data-basis],[data-do]', function (b) {
      if (b.dataset.basis) {
        f.basis = b.dataset.basis;
        if (f.basis === 'log' && !f.logId) {
          var a = XT.logsActive()[0];
          f.logId = a ? a.id : null;
        }
        return draw();
      }
      var msg = XT.$('#ex-msg', p);
      if (b.dataset.do === 'csv')
        return csvOnly(f).then(function () {
          msg.textContent = 'CSV ready.';
        });
      if (b.dataset.do === 'archive') {
        XT.closePanel(p);
        return Logs.archive(f.logId);
      }
      b.disabled = true;
      buildZip(f, function (t) {
        msg.textContent = t;
      })
        .then(function (z) {
          msg.textContent =
            'ZIP ready: ' +
            z.manifest.counts.expenses +
            ' expenses, ' +
            z.manifest.counts.documents +
            ' files, all hashes checked.';
          return deliver(z.name, z.data, 'application/zip');
        })
        .catch(function (e) {
          msg.textContent = e.message;
          msg.style.color = 'var(--bad)';
        })
        .then(function () {
          b.disabled = false;
        });
    });
    draw();
  }

  window.Exports = {open: open, select: select, ctx: ctx, buildZip: buildZip, deliver: deliver, describe: describe};
})();
