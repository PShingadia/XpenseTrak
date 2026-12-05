/* Xpense Trak logs (spec LOG-01 to LOG-04, UX-01): Current Logs (the opening screen, active logs only), Archived
   Logs (a separate route, read-only), one log's expense list grouped by Date, Category, Payment or Merchant, new
   logs, closing a month, archive/restore, and moving expenses between logs. Archiving only changes a status:
   nothing is ever deleted. Moving changes log_id only: dates, amounts, VAT, ids and file links stay the same. */
(function () {
  'use strict';
  var esc = XT.esc;
  var GROUPS = {date: 'Date', category: 'Category', payment: 'Payment', merchant: 'Merchant'};

  function syncPill() {
    return '<button class="sync" id="sync-pill" type="button" aria-label="Sync Status"><i></i><span>Saved</span></button>';
  }
  function sortLogs(list, by) {
    return list.sort(function (a, b) {
      if (by === 'name') return a.name.localeCompare(b.name);
      if (by === 'group') return a.group.localeCompare(b.group) || b.start.localeCompare(a.start);
      return b.start.localeCompare(a.start) || a.name.localeCompare(b.name);
    });
  }
  function logCard(l, archived) {
    var list = XT.logExpenses(l.id);
    var t = Money.totals(list);
    var drafts = list.filter(function (e) {
      return e.status === 'draft' || e.status === 'pending';
    }).length;
    return (
      '<button class="card logcard" data-log="' +
      esc(l.id) +
      '"><div class="eyebrow">' +
      esc(l.group) +
      (archived ? ' · Archived' : '') +
      '</div><div class="top"><span class="name">' +
      esc(l.name) +
      '</span><span class="total">' +
      Money.fmt(t.gross) +
      '</span></div><div class="top muted small"><span>' +
      Money.periodLabel(l.start, l.end) +
      '</span><span>' +
      t.count +
      ' expense' +
      (t.count === 1 ? '' : 's') +
      (drafts ? ' · <span class="badge warn">' + drafts + ' draft' + (drafts === 1 ? '' : 's') + '</span>' : '') +
      (t.fxMissing ? ' · <span class="badge warn">' + t.fxMissing + ' no FX</span>' : '') +
      ' · ' +
      (archived ? 'View' : 'Open') +
      ' ›</span></div></button>'
    );
  }

  // ---- Current Logs ----
  function renderLogs(main) {
    main = XT.fresh(main);
    var s = Store.settings();
    var by = s.logSort || 'date';
    var q = (renderLogs.q || '').toLowerCase();
    var logs = sortLogs(
      XT.logsActive().filter(function (l) {
        return !q || l.name.toLowerCase().indexOf(q) >= 0 || l.group.toLowerCase().indexOf(q) >= 0;
      }),
      by
    );
    var h =
      '<div class="head"><div style="flex:1"><div class="eyebrow">Xpense Trak</div><h1>Current Logs</h1></div>' +
      syncPill() +
      '<a class="icon-btn" href="#/more/settings" aria-label="Settings" style="display:grid;place-items:center;text-decoration:none">⚙️</a></div>';
    h += statusBanners();
    XT.closable().forEach(function (l) {
      h +=
        '<div class="banner info"><b>' +
        esc(l.name) +
        '</b> has ended (' +
        Money.fmt(XT.logTotal(l.id)) +
        '). Review and export it, then archive it to tidy it away.<div class="btns"><button class="btn" data-review="' +
        esc(l.id) +
        '">Review &amp; Export</button><button class="btn primary" data-archive="' +
        esc(l.id) +
        '">Archive</button></div></div>';
    });
    h +=
      '<div class="chips">' +
      ['date', 'name', 'group']
        .map(function (k) {
          return (
            '<button class="chip' +
            (k === by ? ' on' : '') +
            '" data-sort="' +
            k +
            '">' +
            k[0].toUpperCase() +
            k.slice(1) +
            '</button>'
          );
        })
        .join('') +
      '</div>';
    if (XT.logsActive().length > 3 || q)
      h +=
        '<input type="search" id="log-q" placeholder="Search Logs" value="' +
        esc(renderLogs.q || '') +
        '" style="margin-bottom:12px">';
    h += logs.length
      ? logs
          .map(function (l) {
            return logCard(l, false);
          })
          .join('')
      : '<div class="empty">' + (q ? 'No active logs match.' : 'No active logs. Create one below.') + '</div>';
    h +=
      '<div class="btns" style="margin-top:8px"><button class="btn primary big" id="new-exp">＋ New Expense</button></div>' +
      '<div class="btns" style="margin-top:8px"><button class="btn" id="new-log">＋ New Log</button><a class="btn" href="#/archive">View Archive ›</a></div>';
    main.innerHTML = h;
    XT.applyFolds(main);
    XT.onTap(main, '[data-log],[data-sort],[data-review],[data-archive],#new-log,#new-exp', function (b) {
      if (b.dataset.log) return XT.go('#/log/' + b.dataset.log);
      if (b.dataset.sort) {
        s.logSort = b.dataset.sort;
        Store.put('settings', 'owner', s, null);
        return renderLogs(main);
      }
      if (b.dataset.review) return Exports.open({logId: b.dataset.review});
      if (b.dataset.archive) return archive(b.dataset.archive);
      if (b.id === 'new-log') return newLog();
      if (b.id === 'new-exp') return Expense.open({logId: Store.settings().lastLogId});
    });
    var qi = XT.$('#log-q', main);
    if (qi)
      qi.addEventListener('input', function () {
        renderLogs.q = qi.value;
        renderLogs(main);
        var n = XT.$('#log-q', main);
        n.focus();
        n.setSelectionRange(n.value.length, n.value.length);
      });
  }
  // Pending drafts, failed sync, stale backup and storage warnings: shown only when relevant (S01)
  function statusBanners() {
    var h = '';
    var pending = Store.all('expenses').filter(function (e) {
      return e.status === 'pending';
    }).length;
    if (pending)
      h +=
        '<div class="banner">' +
        pending +
        ' expense' +
        (pending === 1 ? ' is' : 's are') +
        ' waiting to upload files. They finish by themselves when you’re online.</div>';
    if (Store.status === 'error') h += '<div class="banner">' + esc(Store.statusMsg) + '</div>';
    var s = Store.settings();
    var last = s.lastBackupAt ? (Date.now() - Date.parse(s.lastBackupAt)) / 864e5 : null;
    var count = Store.all('expenses').length;
    if (count >= 5 && (last === null || last > 7))
      h +=
        '<div class="banner">' +
        (last === null ? 'You haven’t made a backup yet.' : 'Your last backup was ' + Math.floor(last) + ' days ago.') +
        ' <a href="#/more/backup">Back Up Now ›</a></div>';
    var pct = Files.usedBytes() / (1024 * 1024 * 1024);
    if (pct >= 0.7)
      h +=
        '<div class="banner">File storage is ' +
        Math.round(pct * 100) +
        '% of the free 1 GB. <a href="#/more/storage">See Storage ›</a></div>';
    return h;
  }

  // ---- Archived Logs ----
  function renderArchive(main) {
    main = XT.fresh(main);
    var q = (renderArchive.q || '').toLowerCase(),
      g = renderArchive.g || '';
    var logs = Store.all('logs')
      .filter(function (l) {
        return (
          l.status === 'archived' &&
          (!g || l.group === g) &&
          (!q || (l.name + ' ' + Money.periodLabel(l.start, l.end)).toLowerCase().indexOf(q) >= 0)
        );
      })
      .sort(function (a, b) {
        return b.start.localeCompare(a.start);
      });
    var groups = {};
    Store.all('logs').forEach(function (l) {
      groups[l.group] = 1;
    });
    var h =
      '<div class="head"><a class="icon-btn" href="#/logs" aria-label="Back" style="display:grid;place-items:center;text-decoration:none">‹</a><h1>Archived Logs</h1></div>' +
      '<input type="search" id="ar-q" placeholder="Search by Name or Period" value="' +
      esc(renderArchive.q || '') +
      '" style="margin-bottom:8px"><div class="chips"><button class="chip' +
      (!g ? ' on' : '') +
      '" data-g="">All</button>' +
      Object.keys(groups)
        .map(function (k) {
          return '<button class="chip' + (k === g ? ' on' : '') + '" data-g="' + esc(k) + '">' + esc(k) + '</button>';
        })
        .join('') +
      '</div><p class="muted small">Archived logs are hidden from Current Logs and pickers, are read-only, and still count in Analytics.</p>';
    var year = '';
    logs.forEach(function (l) {
      var y = l.start.slice(0, 4);
      if (y !== year) {
        year = y;
        h += '<div class="section-title">' + y + '</div>';
      }
      h += logCard(l, true);
    });
    if (!logs.length) h += '<div class="empty">No archived logs' + (q || g ? ' match.' : ' yet.') + '</div>';
    main.innerHTML = h;
    XT.applyFolds(main);
    XT.onTap(main, '[data-log],[data-g]', function (b) {
      if (b.dataset.log) return XT.go('#/log/' + b.dataset.log);
      renderArchive.g = b.dataset.g;
      renderArchive(main);
    });
    XT.$('#ar-q', main).addEventListener('change', function (ev) {
      renderArchive.q = ev.target.value;
      renderArchive(main);
    });
  }

  // ---- one log's expenses ----
  var selecting = null; // set of ids while choosing expenses to move
  function renderLog(main, id) {
    main = XT.fresh(main);
    var l = XT.get('logs', id);
    if (!l) {
      main.innerHTML = '<div class="empty">That log doesn’t exist. <a href="#/logs">Current Logs</a></div>';
      return;
    }
    var archived = l.status === 'archived';
    var s = Store.settings();
    var by = s.groupBy || 'date';
    var q = (renderLog.q && renderLog.q.id === id ? renderLog.q.v : '').toLowerCase();
    var all = XT.logExpenses(id, true);
    var t = Money.totals(all);
    var list = all.filter(function (e) {
      if (!q) return true;
      var text = [
        e.description,
        e.merchantName,
        e.notes,
        e.invoiceNumber,
        XT.nameOf('categories', e.categoryId),
        XT.nameOf('payments', e.paymentId),
        Money.plain(e.grossMinor)
      ]
        .join(' ')
        .toLowerCase();
      return text.indexOf(q) >= 0;
    });
    var h =
      '<div class="head"><a class="icon-btn" href="' +
      (archived ? '#/archive' : '#/logs') +
      '" aria-label="Back" style="display:grid;place-items:center;text-decoration:none">‹</a><div style="flex:1"><div class="eyebrow">' +
      esc(l.group) +
      ' · ' +
      Money.periodLabel(l.start, l.end) +
      (archived ? ' · Archived' : '') +
      '</div><h1 style="font-size:24px">' +
      esc(l.name) +
      '</h1></div>' +
      syncPill() +
      '</div>';
    h +=
      '<div class="card"><div class="total-hero">' +
      Money.fmt(t.gross) +
      '</div><div class="muted small">' +
      t.count +
      ' confirmed · VAT ' +
      Money.fmt(t.vat) +
      (t.unknownVat ? ' (' + t.unknownVat + ' unknown)' : '') +
      (t.refunds ? ' · Refunds ' + Money.fmt(t.refunds) : '') +
      (t.missingEvidence ? ' · <span class="badge warn">' + t.missingEvidence + ' without receipt</span>' : '') +
      (t.fxMissing ? ' · <span class="badge warn">' + t.fxMissing + ' missing FX</span>' : '') +
      '</div></div>';
    if (archived)
      h +=
        '<div class="banner info">This log is archived and read-only.<div class="btns"><button class="btn" data-export="1">Export CSV / ZIP</button><button class="btn primary" data-restore="1">Restore to Active</button></div></div>';
    else if (!selecting)
      h += '<button class="btn primary big wide" id="log-new" style="margin-bottom:12px">＋ New Expense</button>';
    if (selecting)
      h +=
        '<div class="banner info"><b>' +
        selecting.size +
        ' selected</b> · tap expenses to choose<div class="btns"><button class="btn" data-selcancel="1">Cancel</button><button class="btn primary" data-selmove="1"' +
        (selecting.size ? '' : ' disabled') +
        '>Move to Log</button></div></div>';
    h +=
      '<div class="chips">' +
      Object.keys(GROUPS)
        .map(function (k) {
          return '<button class="chip' + (k === by ? ' on' : '') + '" data-by="' + k + '">' + GROUPS[k] + '</button>';
        })
        .join('') +
      '</div><input type="search" id="lg-q" placeholder="Search This Log" value="' +
      esc(q) +
      '" style="margin-bottom:12px">';
    h += groupHtml(list, by, !archived && !selecting);
    if (!list.length) h += '<div class="empty">' + (q ? 'Nothing matches.' : 'No expenses yet.') + '</div>';
    h += '<div class="section-title">Log Actions</div><div class="list">';
    h +=
      '<button class="row" data-export="1"><span class="main t">Review &amp; Export</span><span class="chev">›</span></button>';
    if (!archived) {
      h +=
        '<button class="row" data-select="1"><span class="main t">Select to Move</span><span class="chev">›</span></button>';
      h +=
        '<button class="row" data-edit="1"><span class="main t">Log Details</span><span class="chev">›</span></button>';
      h +=
        '<button class="row" data-archive="1"><span class="main t">Archive Log</span><span class="chev">›</span></button>';
    }
    h += '</div>';
    main.innerHTML = h;
    XT.applyFolds(main);
    XT.onTap(
      main,
      '[data-swipe],[data-exp],[data-by],#log-new,[data-export],[data-restore],[data-select],[data-selcancel],[data-selmove],[data-edit],[data-archive]',
      function (b) {
        var d = b.dataset;
        if (d.swipe) return swipeAction(b);
        if (d.exp) {
          if (selecting) {
            var e = Store.get('expenses', d.exp);
            if (e.status === 'void') return;
            if (selecting.has(d.exp)) selecting.delete(d.exp);
            else selecting.add(d.exp);
            return renderLog(main, id);
          }
          return Expense.open({id: d.exp});
        }
        if (d.by) {
          s.groupBy = d.by;
          Store.put('settings', 'owner', s, null);
          return renderLog(main, id);
        }
        if (b.id === 'log-new') return Expense.open({logId: id});
        if (d.export) return Exports.open({logId: id});
        if (d.restore) return restore(id);
        if (d.select) {
          selecting = new Set();
          return renderLog(main, id);
        }
        if (d.selcancel) {
          selecting = null;
          return renderLog(main, id);
        }
        if (d.selmove)
          return pickMove(Array.from(selecting), function () {
            selecting = null;
          });
        if (d.edit) return editLog(id);
        if (d.archive) return archive(id);
      }
    );
    XT.$('#lg-q', main).addEventListener('input', function (ev) {
      renderLog.q = {id: id, v: ev.target.value};
      renderLog(main, id);
      var n = XT.$('#lg-q', main);
      n.focus();
      n.setSelectionRange(n.value.length, n.value.length);
    });
  }
  renderLog.reset = function () {
    selecting = null;
  };

  function groupKey(e, by) {
    if (by === 'category') return XT.nameOf('categories', e.categoryId, 'Uncategorised');
    if (by === 'payment') return XT.nameOf('payments', e.paymentId, 'No Payment Method');
    if (by === 'merchant') return e.merchantName || 'No Merchant';
    return e.date;
  }
  function groupHtml(list, by, swipe) {
    var groups = {};
    list.forEach(function (e) {
      (groups[groupKey(e, by)] = groups[groupKey(e, by)] || []).push(e);
    });
    var keys = Object.keys(groups).sort(function (a, b) {
      return by === 'date' ? b.localeCompare(a) : a.localeCompare(b);
    });
    return keys
      .map(function (k) {
        var items = groups[k].sort(function (a, b) {
          return b.date.localeCompare(a.date) || String(b.createdAt).localeCompare(String(a.createdAt));
        });
        var sub = Money.totals(items).gross;
        return (
          '<div class="list"><div class="group-head"><span>' +
          esc(by === 'date' ? Money.ukDate(k) : k) +
          '</span><span class="num">' +
          Money.fmt(sub) +
          '</span></div>' +
          items.map(swipe ? swipeRow : expRow).join('') +
          '</div>'
        );
      })
      .join('');
  }
  // An expense row you can swipe: right for Copy, left for Move and Void (Restore when voided). gestures.js
  function swipeRow(e) {
    var right =
      e.status === 'void'
        ? '<button data-swipe="restore" data-id="' + esc(e.id) + '" class="sa-ok">Restore</button>'
        : '<button data-swipe="move" data-id="' +
          esc(e.id) +
          '" class="sa-move">Move</button><button data-swipe="void" data-id="' +
          esc(e.id) +
          '" class="sa-del">Void</button>';
    return (
      '<div class="swipe"><button class="swipe-left" data-swipe="copy" data-id="' +
      esc(e.id) +
      '">Copy</button><div class="swipe-acts">' +
      right +
      '</div><div class="swipe-row">' +
      expRow(e) +
      '</div></div>'
    );
  }
  function swipeAction(b) {
    var id = b.dataset.id;
    if (b.dataset.swipe === 'copy') return Expense.open({copyOf: id});
    if (b.dataset.swipe === 'move') return pickMove([id]);
    if (b.dataset.swipe === 'void') return Expense.voidExpense(id);
    if (b.dataset.swipe === 'restore') return Expense.restoreExpense(id);
  }

  function expRow(e) {
    var title = e.description || e.merchantName || XT.nameOf('categories', e.categoryId, 'Expense');
    var sub = [
      e.description ? e.merchantName : '',
      XT.nameOf('categories', e.categoryId, 'Uncategorised'),
      Money.ukDate(e.date)
    ]
      .filter(Boolean)
      .join(' · ');
    var badges = '';
    if (e.status === 'draft') badges += ' <span class="badge warn">Draft</span>';
    if (e.status === 'pending') badges += ' <span class="badge warn">Uploading</span>';
    if (e.status === 'void') badges += ' <span class="badge bad">Void</span>';
    if (e.currency !== 'GBP' && !e.fxRate) badges += ' <span class="badge warn">No FX</span>';
    var sel = selecting && selecting.has(e.id);
    return (
      '<button class="row' +
      (sel ? ' sel' : '') +
      '" data-exp="' +
      esc(e.id) +
      '"' +
      (e.status === 'void' ? ' style="opacity:.55"' : '') +
      '>' +
      (selecting
        ? '<span class="ico">' + (sel ? '☑︎' : '☐') + '</span>'
        : '<span class="ico" style="background:' +
          esc(XT.catColour(e.categoryId)) +
          '33">' +
          esc(XT.catIcon(e.categoryId)) +
          '</span>') +
      '<span class="main"><span class="t">' +
      esc(title) +
      badges +
      '</span><br><span class="s">' +
      esc(sub) +
      '</span></span><span class="v' +
      (e.grossMinor < 0 ? ' neg' : '') +
      '">' +
      Money.fmt(e.grossMinor, e.currency) +
      '<br><span class="s" title="' +
      ((e.docIds || []).length ? 'Receipt attached' : 'No receipt') +
      '">' +
      ((e.docIds || []).length ? '📎' : '<span style="color:var(--warn)">No Receipt</span>') +
      '</span></span></button>'
    );
  }

  // ---- new log / log details ----
  function overlapping(entityId, start, end, exceptId) {
    return Store.all('logs').filter(function (l) {
      return l.id !== exceptId && l.entityId === entityId && l.start <= end && l.end >= start;
    });
  }
  function logForm(l, title, onSave) {
    var ents = Store.all('entities').filter(function (e) {
      return e.active;
    });
    var p = XT.panel({
      title: title,
      right: {label: 'Save', fn: save},
      body:
        '<label class="field"><span>Business / Personal</span><select id="lf-ent"' +
        (l.id ? ' disabled' : '') +
        '>' +
        ents
          .map(function (e) {
            return (
              '<option value="' +
              esc(e.id) +
              '"' +
              (e.id === l.entityId ? ' selected' : '') +
              '>' +
              esc(e.name) +
              '</option>'
            );
          })
          .join('') +
        '</select></label><div class="grid2"><label class="field"><span>Start</span><input type="date" id="lf-start" value="' +
        esc(l.start) +
        '"></label><label class="field"><span>End</span><input type="date" id="lf-end" value="' +
        esc(l.end) +
        '"></label></div><label class="field"><span>Name</span><input id="lf-name" value="' +
        esc(l.name) +
        '"></label>' +
        (l.id
          ? '<p class="muted small">Log ID ' + esc(l.id) + '</p>'
          : '<p class="muted small">Next month’s log is made for you on the 1st; use this for a custom period.</p>')
    });
    var nameTouched = !!l.id;
    XT.$('#lf-name', p).addEventListener('input', function () {
      nameTouched = true;
    });
    p.addEventListener('change', function (ev) {
      if (nameTouched || ev.target.id === 'lf-name') return;
      var e = XT.get('entities', XT.$('#lf-ent', p).value);
      var st = XT.$('#lf-start', p).value;
      if (e && st) XT.$('#lf-name', p).value = e.name + ' – ' + Money.monthLabel(st);
      if (ev.target.id === 'lf-start' && st) XT.$('#lf-end', p).value = Money.monthEnd(st);
    });
    function save() {
      var r = {
        entityId: XT.$('#lf-ent', p).value,
        start: XT.$('#lf-start', p).value,
        end: XT.$('#lf-end', p).value,
        name: XT.$('#lf-name', p).value.trim()
      };
      if (!r.start || !r.end || r.end < r.start) return XT.toast('The end date must be on or after the start.');
      if (!r.name) return XT.toast('Please give the log a name.');
      var ov = overlapping(r.entityId, r.start, r.end, l.id);
      var go = function () {
        onSave(r);
        XT.closePanel(p);
      };
      if (!ov.length) return go();
      XT.confirmBox({
        title: 'Overlapping Period',
        text:
          'This overlaps ' +
          ov
            .map(function (o) {
              return esc(o.name);
            })
            .join(', ') +
          '. Logs can overlap, but date-based reports never count an expense twice.',
        ok: 'Save Anyway'
      }).then(function (y) {
        if (y) go();
      });
    }
  }
  function newLog() {
    var today = Money.todayIso(),
      ent = Store.all('entities').filter(function (e) {
        return e.active;
      })[0];
    if (!ent) return XT.toast('Add a business or personal entity first (More › Settings).');
    var l = XT.makeLog(ent.id, Money.monthStart(today), Money.monthEnd(today));
    logForm(l, 'New Log', function (r) {
      var base = XT.makeLog(r.entityId, r.start, r.end, r.name);
      var id = Money.uuid();
      Store.put('logs', id, base, 'create');
      XT.go('#/log/' + id);
    });
  }
  function editLog(id) {
    var l = XT.get('logs', id);
    logForm(l, 'Log Details', function (r) {
      var cur = Store.get('logs', id);
      cur.name = r.name;
      cur.start = r.start;
      cur.end = r.end;
      Store.put('logs', id, cur, 'edit');
    });
  }

  // ---- archive / restore (LOG-02) ----
  function archive(id) {
    var l = XT.get('logs', id);
    var waiting = XT.logExpenses(id).filter(function (e) {
      return e.status === 'draft' || e.status === 'pending';
    }).length;
    var exported = (l.exports || []).length;
    XT.confirmBox({
      title: 'Archive ' + l.name + '?',
      text:
        (waiting
          ? '<b>It has ' +
            waiting +
            ' draft or uploading expense' +
            (waiting === 1 ? '' : 's') +
            '.</b> They’re kept, but you can’t edit them until you restore the log. '
          : '') +
        (exported ? '' : 'It hasn’t been exported yet. ') +
        'Archiving hides it from Current Logs; nothing is deleted and you can restore it any time.',
      ok: 'Archive'
    }).then(function (y) {
      if (!y) return;
      var cur = Store.get('logs', id);
      cur.status = 'archived';
      cur.archivedAt = new Date().toISOString();
      Store.put('logs', id, cur, 'archive');
      XT.toast(cur.name + ' archived.', function () {
        restoreNow(id);
      });
      XT.go('#/logs');
    });
  }
  function restoreNow(id) {
    var cur = Store.get('logs', id);
    cur.status = 'active';
    cur.archivedAt = null;
    Store.put('logs', id, cur, 'restore');
  }
  function restore(id) {
    var l = XT.get('logs', id);
    XT.confirmBox({
      title: 'Restore to Active?',
      text: esc(l.name) + ' returns to Current Logs with all its expenses and files, unchanged.',
      ok: 'Restore'
    }).then(function (y) {
      if (!y) return;
      restoreNow(id);
      XT.toast(l.name + ' is active again.');
      XT.go('#/log/' + id);
    });
  }

  // ---- move expenses between logs (LOG-03) ----
  function pickMove(ids, after) {
    var exps = ids
      .map(function (i) {
        return Store.get('expenses', i);
      })
      .filter(Boolean);
    if (!exps.length) return;
    var src = XT.get('logs', exps[0].logId);
    var dests = XT.logsActive()
      .filter(function (l) {
        return l.id !== src.id && l.entityId === src.entityId;
      })
      .sort(function (a, b) {
        return b.start.localeCompare(a.start);
      });
    Pickers.choose(
      'Move to Log',
      dests.map(function (l) {
        return {id: l.id, name: l.name, sub: Money.periodLabel(l.start, l.end) + ' · ' + Money.fmt(XT.logTotal(l.id))};
      }),
      null,
      function (it) {
        confirmMove(exps, src, XT.get('logs', it.id), after);
      },
      'No other active log for ' +
        XT.nameOf('entities', src.entityId) +
        '. Create one (or restore an archived one) first.'
    );
  }
  function confirmMove(exps, src, dst, after) {
    var total = Money.totals(exps).gross;
    var outside = exps.filter(function (e) {
      return e.date < dst.start || e.date > dst.end;
    }).length;
    var exported = (src.exports || []).length || (dst.exports || []).length;
    XT.confirmBox({
      title: 'Move ' + exps.length + ' Expense' + (exps.length === 1 ? '' : 's') + '?',
      text:
        '<b>From</b> ' +
        esc(src.name) +
        '<br><b>To</b> ' +
        esc(dst.name) +
        '<br><b>Total</b> ' +
        Money.fmt(total) +
        '<br>Original dates, amounts, VAT and file links are unchanged.' +
        (outside
          ? '<br><br><b>' +
            outside +
            ' expense' +
            (outside === 1 ? ' falls' : 's fall') +
            ' outside the destination’s period.</b>'
          : '') +
        (exported
          ? '<br><br>An export was already made from one of these logs; it stays as it was and this is recorded as a new revision.'
          : ''),
      reason: outside ? 'Reason for Out-of-Period Move' : null,
      ok: 'Confirm Move'
    }).then(function (why) {
      if (!why) return;
      moveNow(
        exps.map(function (e) {
          return e.id;
        }),
        dst.id,
        typeof why === 'string' ? why : ''
      );
      if (after) after();
      // Undo puts each back where it came from
      XT.toast('Moved to ' + dst.name + '.', function () {
        exps.forEach(function (e) {
          moveNow([e.id], e.logId, 'Undo');
        });
      });
      XT.go('#/log/' + src.id);
    });
  }
  // Atomic: every expense is checked first, then all are moved; a retry with the same destination changes nothing
  function moveNow(ids, destId, reason) {
    var dst = Store.get('logs', destId);
    var exps = ids.map(function (i) {
      return Store.get('expenses', i);
    });
    exps.forEach(function (e) {
      if (!e) throw new Error('An expense to move no longer exists.');
      if (e.entityId !== dst.entityId) throw new Error('Expenses can only move between logs of the same business.');
      if (dst.status !== 'active') throw new Error(dst.name + ' is archived. Restore it first.');
      var src = Store.get('logs', e.logId);
      if (src && src.status !== 'active') throw new Error('Restore ' + src.name + ' before moving out of it.');
    });
    var touched = {};
    exps.forEach(function (e) {
      if (e.logId === destId) return;
      touched[e.logId] = 1;
      var from = e.logId;
      e.logId = destId;
      Store.put('expenses', e.id, e, 'move', (reason ? reason + ' · ' : '') + 'from ' + from + ' to ' + destId);
    });
    touched[destId] = 1;
    Object.keys(touched).forEach(function (lid) {
      var l = Store.get('logs', lid);
      if (l && (l.exports || []).length) {
        l.revision = (l.revision || 0) + 1;
        Store.put('logs', lid, l, null);
      }
    });
  }

  window.Logs = {
    renderLogs: renderLogs,
    renderArchive: renderArchive,
    renderLog: renderLog,
    pickMove: pickMove,
    moveNow: moveNow,
    archive: archive,
    restoreNow: restoreNow,
    newLog: newLog,
    expRow: expRow
  };
})();
