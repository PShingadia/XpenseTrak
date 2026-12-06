/* Xpense Trak: what can be done to a saved expense besides editing it: void (asks for a reason, with Undo),
   restore, and Details & History (its files and every change from the audit trail). Used by the form's More
   section and by the swipe actions in js/logs.js. */
(function () {
  'use strict';
  var esc = XT.esc;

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

  window.ExpenseActions = {
    voidExpense: voidExpense,
    restoreExpense: restoreExpense,
    details: details
  };
})();
