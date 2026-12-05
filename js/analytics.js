/* Xpense Trak Analytics (spec S02, FIN-01, VAT-03): separate from day-to-day recording. Filters (period, entity,
   scope, category, merchant, payment, client), KPIs, monthly trend, category / merchant / scope / payment /
   weekday breakdowns, VAT by rate and entity, and data quality. Tap any bar to see (and export) exactly those
   transactions. All figures come from Exports.select() and Money.totals(), the same query and rules as the
   exports, so a total here always matches the CSV. Archived logs are included. */
(function () {
  'use strict';
  var esc = XT.esc;
  var st = null; // filter state, kept while the app is open

  function fyStart(today) {
    var ent = Store.all('entities')[0];
    var m = (ent && ent.fyStartMonth) || 4;
    var y = +today.slice(0, 4);
    if (+today.slice(5, 7) < m) y--;
    return y + '-' + String(m).padStart(2, '0') + '-01';
  }
  function presetRange(k) {
    var t = Money.todayIso();
    if (k === 'month') return [Money.monthStart(t), Money.monthEnd(t)];
    if (k === 'last') return [Money.addMonths(t, -1), Money.monthEnd(Money.addMonths(t, -1))];
    if (k === 'fy') return [fyStart(t), t];
    if (k === '12m') return [Money.addMonths(t, -11), Money.monthEnd(t)];
    return null;
  }
  function reset() {
    var r = presetRange('12m');
    st = {preset: '12m', f: {basis: 'date', from: r[0], to: r[1], status: 'confirmed'}, drill: null, showAll: false};
  }
  function days(a, b) {
    return Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
  }
  function prevRange(f) {
    var n = days(f.from, f.to);
    var end = new Date(Date.parse(f.from) - 864e5);
    var start = new Date(end.getTime() - (n - 1) * 864e5);
    return [Money.iso(start), Money.iso(end)];
  }
  function gbp(e) {
    return e.baseGrossMinor !== undefined ? e.baseGrossMinor : Money.toBase(e.grossMinor, e.currency, e.fxRate);
  }
  // group confirmed expenses by key -> [{key, label, total, n}] (GBP; unresolved FX left out, as everywhere)
  function groupBy(list, keyFn, labelFn) {
    var g = {};
    list.forEach(function (e) {
      var v = gbp(e);
      if (v === null || v === undefined) return;
      var k = keyFn(e);
      var s = (g[k] = g[k] || {key: k, label: labelFn(k, e), total: 0, n: 0});
      s.total += v;
      s.n++;
    });
    return Object.keys(g)
      .map(function (k) {
        return g[k];
      })
      .sort(function (a, b) {
        return b.total - a.total;
      });
  }
  function bars(rows, drillKind, max) {
    var top = rows.slice(0, max || 8);
    var hi = Math.max.apply(
      null,
      top
        .map(function (r) {
          return Math.abs(r.total);
        })
        .concat([1])
    );
    if (!top.length) return '<div class="empty">No spending in this selection.</div>';
    return (
      '<div class="bars">' +
      top
        .map(function (r) {
          var on = st.drill && st.drill.kind === drillKind && st.drill.key === r.key;
          return (
            '<button class="bar-row' +
            (on ? ' on' : '') +
            '" data-drill="' +
            drillKind +
            '" data-key="' +
            esc(r.key) +
            '"><span class="lab">' +
            esc(r.label) +
            '</span><span class="track"><span class="fill" style="width:' +
            Math.max(2, (Math.abs(r.total) / hi) * 100).toFixed(1) +
            '%"></span></span><span class="amt">' +
            Money.fmt(r.total) +
            '</span></button>'
          );
        })
        .join('') +
      '</div>'
    );
  }
  function opts(col, sel) {
    return (
      '<option value="">All</option>' +
      XT.active(col)
        .map(function (r) {
          return (
            '<option value="' + esc(r.id) + '"' + (r.id === sel ? ' selected' : '') + '>' + esc(r.name) + '</option>'
          );
        })
        .join('')
    );
  }
  function drillFilter(e) {
    var d = st.drill;
    if (!d) return true;
    if (d.kind === 'cat') return (e.categoryId || 'none') === d.key;
    if (d.kind === 'mer') return (e.merchantId || e.merchantName || 'none') === d.key;
    if (d.kind === 'scope') return scopeOf(e) === d.key;
    if (d.kind === 'pay') return (e.paymentId || 'none') === d.key;
    if (d.kind === 'dow') return String(new Date(e.date + 'T12:00').getDay()) === d.key;
    if (d.kind === 'dq') return dq(e, d.key);
    return true;
  }
  function scopeOf(e) {
    var ent = XT.get('entities', e.entityId);
    return ent && ent.type === 'personal' ? 'personal' : 'business';
  }
  function dq(e, k) {
    if (k === 'evidence') return !(e.docIds || []).length;
    if (k === 'fx') return gbp(e) === null;
    if (k === 'uncat') return !e.categoryId;
    if (k === 'vat') return e.vatMinor === null || e.vatMinor === undefined;
    return false;
  }

  function render(main) {
    if (!st) reset();
    var f = st.f;
    var list = Exports.select(f);
    var t = Money.totals(list);
    var pr = prevRange(f);
    var prev = Money.totals(Exports.select(Object.assign({}, f, {from: pr[0], to: pr[1]})));
    var change = Money.pctChange(t.gross, prev.gross);
    var h =
      '<div class="head"><div style="flex:1"><div class="eyebrow">Xpense Trak</div><h1>Analytics</h1></div></div>';
    // controls
    h +=
      '<div class="chips">' +
      [
        ['month', 'This Month'],
        ['last', 'Last Month'],
        ['fy', 'This Financial Year'],
        ['12m', 'Last 12 Months'],
        ['custom', 'Custom']
      ]
        .map(function (x) {
          return (
            '<button class="chip' +
            (st.preset === x[0] ? ' on' : '') +
            '" data-preset="' +
            x[0] +
            '">' +
            x[1] +
            '</button>'
          );
        })
        .join('') +
      '</div>';
    if (st.preset === 'custom')
      h +=
        '<div class="grid2"><label class="field"><span>From</span><input type="date" data-f="from" value="' +
        esc(f.from) +
        '"></label><label class="field"><span>To</span><input type="date" data-f="to" value="' +
        esc(f.to) +
        '"></label></div>';
    var nf = ['entityId', 'scope', 'categoryId', 'merchantId', 'paymentId', 'clientId'].filter(function (k) {
      return f[k];
    }).length;
    h +=
      '<details class="card"' +
      (nf ? ' open' : '') +
      '><summary style="min-height:30px;cursor:pointer"><b>Filters</b>' +
      (nf ? ' <span class="badge ok">' + nf + '</span>' : '') +
      '</summary><div class="grid2" style="margin-top:10px">' +
      '<label class="field"><span>Entity</span><select data-f="entityId">' +
      opts('entities', f.entityId) +
      '</select></label><label class="field"><span>Scope</span><select data-f="scope"><option value="">All</option><option value="business"' +
      (f.scope === 'business' ? ' selected' : '') +
      '>Business</option><option value="personal"' +
      (f.scope === 'personal' ? ' selected' : '') +
      '>Personal</option></select></label><label class="field"><span>Category</span><select data-f="categoryId">' +
      opts('categories', f.categoryId) +
      '</select></label><label class="field"><span>Merchant</span><select data-f="merchantId">' +
      opts('merchants', f.merchantId) +
      '</select></label><label class="field"><span>Payment</span><select data-f="paymentId">' +
      opts('payments', f.paymentId) +
      '</select></label><label class="field"><span>Client / Project</span><select data-f="clientId">' +
      opts('clients', f.clientId) +
      '</select></label></div><button class="btn wide" data-reset="1">Reset Filters</button></details>';
    h +=
      '<p class="muted small">' +
      esc(Money.ukDate(f.from) + ' – ' + Money.ukDate(f.to)) +
      ' · by transaction date · confirmed expenses, refunds netted off, archived logs included</p>';
    // KPIs
    function kpi(k, v, d) {
      return (
        '<div class="kpi"><div class="k">' +
        k +
        '</div><div class="v">' +
        v +
        '</div>' +
        (d ? '<div class="d">' + d + '</div>' : '') +
        '</div>'
      );
    }
    h +=
      '<div class="kpis">' +
      kpi(
        'Spend',
        Money.fmt(t.gross),
        change === null
          ? 'No spend in the previous period'
          : (change >= 0 ? '▲ ' : '▼ ') + Math.abs(change).toFixed(0) + '% vs previous ' + days(f.from, f.to) + ' days'
      ) +
      kpi('Transactions', t.count, t.refunds ? 'Refunds ' + Money.fmt(t.refunds) : '') +
      kpi('Average Expense', t.count - t.fxMissing ? Money.fmt(Math.round(t.gross / (t.count - t.fxMissing))) : '—') +
      kpi('VAT Recorded', Money.fmt(t.vat), t.unknownVat ? t.unknownVat + ' with unknown VAT' : '') +
      kpi('Recoverable VAT', Money.fmt(t.recoverable)) +
      kpi('Previous Period', Money.fmt(prev.gross), Money.ukDate(pr[0]) + ' – ' + Money.ukDate(pr[1])) +
      '</div>';
    // monthly trend: 12 months to the end of the range, same filters
    var months = [];
    for (var i = 11; i >= 0; i--) months.push(Money.addMonths(f.to, -i));
    var trendAll = Exports.select(Object.assign({}, f, {from: months[0], to: Money.monthEnd(months[11])}));
    var mt = months.map(function (m) {
      return Money.totals(
        trendAll.filter(function (e) {
          return e.date.slice(0, 7) === m.slice(0, 7);
        })
      ).gross;
    });
    var mhi = Math.max.apply(null, mt.map(Math.abs).concat([1]));
    h +=
      '<div class="card"><h3>Monthly Trend</h3><div class="cols">' +
      months
        .map(function (m, j) {
          var on = f.from === m && f.to === Money.monthEnd(m);
          return (
            '<button class="col' +
            (on ? ' on' : '') +
            '" data-month="' +
            m +
            '" title="' +
            esc(Money.monthLabel(m) + ': ' + Money.fmt(mt[j])) +
            '"><span class="c" style="height:' +
            ((Math.max(0, mt[j]) / mhi) * 100).toFixed(1) +
            '%"></span><span class="l">' +
            Money.MON[+m.slice(5, 7) - 1][0] +
            '</span></button>'
          );
        })
        .join('') +
      '</div><p class="muted small" style="margin:6px 0 0">Tap a month to look at it.</p></div>';
    // breakdowns
    h +=
      '<div class="card"><h3>By Category</h3>' +
      bars(
        groupBy(
          list,
          function (e) {
            return e.categoryId || 'none';
          },
          function (k) {
            return k === 'none' ? 'Uncategorised' : XT.catIcon(k) + ' ' + XT.nameOf('categories', k, '?');
          }
        ),
        'cat',
        12
      ) +
      '</div>';
    h +=
      '<div class="card"><h3>Top Merchants</h3>' +
      bars(
        groupBy(
          list,
          function (e) {
            return e.merchantId || e.merchantName || 'none';
          },
          function (k, e) {
            return k === 'none' ? 'No Merchant' : e.merchantName || XT.nameOf('merchants', k);
          }
        ),
        'mer',
        8
      ) +
      '</div>';
    h +=
      '<div class="card"><h3>Business vs Personal</h3>' +
      bars(
        groupBy(list, scopeOf, function (k) {
          return k === 'personal' ? 'Personal' : 'Business';
        }),
        'scope'
      ) +
      '</div>';
    h +=
      '<div class="card"><h3>Payment Methods</h3>' +
      bars(
        groupBy(
          list,
          function (e) {
            return e.paymentId || 'none';
          },
          function (k) {
            return k === 'none' ? 'Not Set' : XT.nameOf('payments', k, '?');
          }
        ),
        'pay'
      ) +
      '</div>';
    var dows = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var byDow = groupBy(
      list,
      function (e) {
        return String(new Date(e.date + 'T12:00').getDay());
      },
      function (k) {
        return dows[+k];
      }
    ).sort(function (a, b) {
      return ((+a.key + 6) % 7) - ((+b.key + 6) % 7);
    });
    h += '<div class="card"><h3>By Day of Week</h3>' + bars(byDow, 'dow', 7) + '</div>';
    // VAT views
    var rates = {};
    list.forEach(function (e) {
      (e.allocations || []).forEach(function (a) {
        var c = XT.get('vatcodes', a.codeId) || {};
        var k =
          (c.name || '?') + (a.rateBp !== null && a.rateBp !== undefined && c.rated ? ' ' + a.rateBp / 100 + '%' : '');
        var r = (rates[k] = rates[k] || {net: 0, vat: 0, gross: 0, rec: 0, unknown: 0});
        var fx = function (v) {
          return v === null || v === undefined ? null : Money.toBase(v, e.currency, e.fxRate);
        };
        if (fx(a.grossMinor) === null) return;
        r.gross += fx(a.grossMinor);
        if (a.vatMinor === null || a.vatMinor === undefined) r.unknown++;
        else {
          r.vat += fx(a.vatMinor);
          r.net += fx(a.netMinor) || 0;
          r.rec += fx(a.recoverableMinor) || 0;
        }
      });
    });
    var noAlloc = list.filter(function (e) {
      return !(e.allocations || []).length;
    });
    h +=
      '<div class="card"><h3>VAT by Rate</h3><table class="t"><tr><th>Rate</th><th>Net</th><th>VAT</th><th>Gross</th><th>Recoverable</th></tr>' +
      Object.keys(rates)
        .sort()
        .map(function (k) {
          var r = rates[k];
          return (
            '<tr><td>' +
            esc(k) +
            (r.unknown ? ' <span class="badge warn">' + r.unknown + ' unknown</span>' : '') +
            '</td><td>' +
            Money.fmt(r.net) +
            '</td><td>' +
            Money.fmt(r.vat) +
            '</td><td>' +
            Money.fmt(r.gross) +
            '</td><td>' +
            Money.fmt(r.rec) +
            '</td></tr>'
          );
        })
        .join('') +
      (noAlloc.length
        ? '<tr><td>Not Set (Unknown)</td><td>—</td><td>—</td><td>' +
          Money.fmt(Money.totals(noAlloc).gross) +
          '</td><td>—</td></tr>'
        : '') +
      '</table>';
    var byEnt = groupBy(
      list,
      function (e) {
        return e.entityId;
      },
      function (k) {
        return XT.nameOf('entities', k, '?');
      }
    );
    h +=
      '<table class="t" style="margin-top:10px"><tr><th>Entity</th><th>Gross</th><th>VAT</th><th>Recoverable</th></tr>' +
      byEnt
        .map(function (g) {
          var tt = Money.totals(
            list.filter(function (e) {
              return e.entityId === g.key;
            })
          );
          return (
            '<tr><td>' +
            esc(g.label) +
            '</td><td>' +
            Money.fmt(tt.gross) +
            '</td><td>' +
            Money.fmt(tt.vat) +
            '</td><td>' +
            Money.fmt(tt.recoverable) +
            '</td></tr>'
          );
        })
        .join('') +
      '</table></div>';
    // data quality
    var q = {
      evidence: list.filter(function (e) {
        return dq(e, 'evidence');
      }).length,
      fx: t.fxMissing,
      uncat: t.uncategorised,
      vat: list.filter(function (e) {
        return dq(e, 'vat');
      }).length
    };
    h +=
      '<div class="card"><h3>Data Quality</h3><div class="bars">' +
      [
        ['evidence', 'Missing Evidence', q.evidence],
        ['fx', 'Unresolved Currency', q.fx],
        ['uncat', 'Uncategorised', q.uncat],
        ['vat', 'Unknown VAT', q.vat]
      ]
        .map(function (x) {
          return (
            '<button class="bar-row' +
            (st.drill && st.drill.kind === 'dq' && st.drill.key === x[0] ? ' on' : '') +
            '" data-drill="dq" data-key="' +
            x[0] +
            '"><span class="lab">' +
            x[1] +
            '</span><span></span><span class="amt">' +
            (x[2] ? '<span class="badge warn">' + x[2] + '</span>' : '0') +
            '</span></button>'
          );
        })
        .join('') +
      '</div>' +
      (t.fxMissing
        ? '<p class="small muted">Left out of GBP totals until a rate is added: ' +
          t.fxMissingItems
            .map(function (x) {
              return esc(Money.fmt(x.grossMinor, x.currency));
            })
            .join(', ') +
          '</p>'
        : '') +
      '</div>';
    // drill-through
    var rows = list.filter(drillFilter).sort(function (a, b) {
      return b.date.localeCompare(a.date);
    });
    var dt = Money.totals(rows);
    h +=
      '<div class="section-title">' +
      (st.drill ? 'Selected: ' + esc(st.drill.label) : 'Transactions') +
      ' · ' +
      rows.length +
      ' · ' +
      Money.fmt(dt.gross) +
      '</div>';
    if (st.drill || st.showAll || rows.length <= 15) {
      h += '<div class="list">' + rows.map(Logs.expRow).join('') + '</div>';
      if (!rows.length) h += '<div class="empty">Nothing here.</div>';
    } else h += '<button class="btn wide" data-showall="1">Show All ' + rows.length + ' Transactions</button>';
    h +=
      '<div class="btns" style="margin-top:10px">' +
      (st.drill ? '<button class="btn" data-clear="1">Clear Selection</button>' : '') +
      '<button class="btn" data-export="1">Export This Selection</button></div>';
    main.innerHTML = h;
    XT.applyFolds(main);
  }

  function wire(main) {
    main.addEventListener('change', function (ev) {
      var k = ev.target.dataset.f;
      if (!k || !location.hash.startsWith('#/analytics')) return;
      st.f[k] = ev.target.value;
      st.drill = null;
      render(main);
    });
    XT.onTap(
      main,
      '[data-preset],[data-month],[data-drill],[data-reset],[data-clear],[data-export],[data-showall],[data-exp]',
      function (b) {
        if (!location.hash.startsWith('#/analytics')) return;
        var d = b.dataset;
        if (d.exp) return Expense.open({id: d.exp});
        if (d.preset) {
          st.preset = d.preset;
          var r = presetRange(d.preset);
          if (r) {
            st.f.from = r[0];
            st.f.to = r[1];
          }
          st.drill = null;
        }
        if (d.month) {
          st.preset = 'custom';
          st.f.from = d.month;
          st.f.to = Money.monthEnd(d.month);
          st.drill = null;
        }
        if (d.drill) {
          var same = st.drill && st.drill.kind === d.drill && st.drill.key === d.key;
          st.drill = same ? null : {kind: d.drill, key: d.key, label: b.querySelector('.lab').textContent};
        }
        if (d.reset) {
          var keep = st.preset;
          reset();
          st.preset = keep === 'custom' ? '12m' : keep;
        }
        if (d.clear) st.drill = null;
        if (d.showall) st.showAll = true;
        if (d.export) {
          var filters = Object.assign({}, st.f);
          if (st.drill && st.drill.kind === 'cat') filters.categoryId = st.drill.key;
          if (st.drill && st.drill.kind === 'pay' && st.drill.key !== 'none') filters.paymentId = st.drill.key;
          if (st.drill && st.drill.kind === 'scope') filters.scope = st.drill.key;
          return Exports.open({filters: filters});
        }
        render(main);
      }
    );
  }

  window.Analytics = {
    render: render,
    wire: wire,
    reset: reset,
    state: function () {
      return st;
    }
  };
})();
