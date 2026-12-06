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
  // Ranked rows: name and amount on one line, a thin share bar with its % beneath. Tap to see those expenses.
  function bars(rows, drillKind, max, total) {
    var top = rows.slice(0, max || 8);
    if (!top.length) return '<div class="empty">No spending in this selection.</div>';
    var hi = Math.max.apply(
      null,
      top
        .map(function (r) {
          return Math.abs(r.total);
        })
        .concat([1])
    );
    var sum =
      total ||
      rows.reduce(function (s, r) {
        return s + r.total;
      }, 0);
    return (
      '<div class="ranks">' +
      top
        .map(function (r) {
          var on = st.drill && st.drill.kind === drillKind && st.drill.key === r.key;
          var pct = sum ? Math.round((r.total / sum) * 100) : 0;
          return (
            '<button class="rank' +
            (on ? ' on' : '') +
            '" data-drill="' +
            drillKind +
            '" data-key="' +
            esc(r.key) +
            '"><span class="rank-top"><span class="lab">' +
            esc(r.label) +
            '</span><span class="amt">' +
            Money.fmt(r.total) +
            '</span></span><span class="rank-sub"><span class="track"><span class="fill" style="width:' +
            Math.max(1.5, (Math.abs(r.total) / hi) * 100).toFixed(1) +
            '%"></span></span><span class="pct">' +
            r.n +
            ' · ' +
            pct +
            '%</span></span></button>'
          );
        })
        .join('') +
      (rows.length > top.length
        ? '<p class="muted small" style="margin:6px 0 0">and ' + (rows.length - top.length) + ' more</p>'
        : '') +
      '</div>'
    );
  }
  // Monthly columns (one series, so no legend); the chosen month is highlighted; tap a month to look at it
  function trendSvg(months, values, selected) {
    var W = 360,
      H = 170,
      top = 18,
      base = 140,
      n = months.length,
      gap = 6;
    var hi = Math.max.apply(null, values.map(Math.abs).concat([1]));
    var step = (W - 8) / n,
      bw = step - gap;
    var g = '<line x1="0" y1="' + base + '" x2="' + W + '" y2="' + base + '" class="ax"/>';
    [0.5, 1].forEach(function (f) {
      var y = base - (base - top) * f;
      g += '<line x1="0" y1="' + y + '" x2="' + W + '" y2="' + y + '" class="grid"/>';
    });
    months.forEach(function (m, i) {
      var v = Math.max(0, values[i]);
      var h = Math.max(v ? 3 : 0, ((base - top) * v) / hi);
      var x = 4 + i * step + gap / 2;
      var on = m === selected;
      g +=
        '<g class="col' +
        (on ? ' on' : '') +
        '" data-month="' +
        m +
        '"><title>' +
        esc(Money.monthLabel(m) + ': ' + Money.fmt(values[i])) +
        '</title><rect x="' +
        (x - gap / 2) +
        '" y="0" width="' +
        step +
        '" height="' +
        H +
        '" fill="transparent"/>' +
        (h
          ? '<path d="M' +
            x +
            ' ' +
            base +
            ' V' +
            (base - h + 4) +
            ' q0 -4 4 -4 h' +
            (bw - 8) +
            ' q4 0 4 4 V' +
            base +
            ' Z" class="bar"/>'
          : '') +
        '<text x="' +
        (x + bw / 2) +
        '" y="' +
        (base + 16) +
        '" text-anchor="middle" class="lbl">' +
        Money.MON[+m.slice(5, 7) - 1].charAt(0) +
        '</text>' +
        (on && v
          ? '<text x="' +
            (x + bw / 2) +
            '" y="' +
            (base - h - 6) +
            '" text-anchor="middle" class="val">' +
            esc(Money.fmt(values[i]).replace(/\.\d\d$/, '')) +
            '</text>'
          : '') +
        '</g>';
    });
    return (
      '<svg class="trend" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Spend by month">' + g + '</svg>'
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
    if (d.kind === 'pay') return (e.paymentId || 'none') === d.key;
    if (d.kind === 'dq') return dq(e, d.key);
    return true;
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
    var counted = t.count - t.fxMissing;
    var manyBiz = XT.active('entities').length > 1;
    var h =
      '<div class="head"><div style="flex:1"><div class="eyebrow">Xpense Trak</div><h1>Analytics</h1></div></div>';
    // period and filters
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
    var nf = ['entityId', 'categoryId', 'merchantId', 'paymentId', 'clientId'].filter(function (k) {
      return f[k];
    }).length;
    h +=
      '<details class="card filters"' +
      (nf ? ' open' : '') +
      '><summary><b>Filters</b>' +
      (nf ? ' <span class="badge ok">' + nf + ' On</span>' : '') +
      '</summary><div class="grid2" style="margin-top:12px">' +
      (manyBiz
        ? '<label class="field"><span>Business</span><select data-f="entityId">' +
          opts('entities', f.entityId) +
          '</select></label>'
        : '') +
      '<label class="field"><span>Category</span><select data-f="categoryId">' +
      opts('categories', f.categoryId) +
      '</select></label><label class="field"><span>Merchant</span><select data-f="merchantId">' +
      opts('merchants', f.merchantId) +
      '</select></label><label class="field"><span>Payment</span><select data-f="paymentId">' +
      opts('payments', f.paymentId) +
      '</select></label><label class="field"><span>Client / Project</span><select data-f="clientId">' +
      opts('clients', f.clientId) +
      '</select></label></div>' +
      (nf ? '<button class="btn wide" data-reset="1">Clear Filters</button>' : '') +
      '</details>';
    // headline
    var delta =
      change === null
        ? '<span class="delta">No spending in the previous period</span>'
        : '<span class="delta ' +
          (change > 0 ? 'up' : 'down') +
          '">' +
          (change > 0 ? '▲ ' : '▼ ') +
          Math.abs(change).toFixed(0) +
          '%</span> <span class="muted small">vs ' +
          Money.fmt(prev.gross) +
          ' the period before</span>';
    h +=
      '<div class="card hero"><div class="k">Spend · ' +
      esc(Money.periodLabel(f.from, f.to)) +
      '</div><div class="total-hero">' +
      Money.fmt(t.gross) +
      '</div><div>' +
      delta +
      '</div><div class="stats"><div><span class="k">Expenses</span><b>' +
      t.count +
      '</b></div><div><span class="k">Average</span><b>' +
      (counted ? Money.fmt(Math.round(t.gross / counted)) : '—') +
      '</b></div><div><span class="k">VAT</span><b>' +
      Money.fmt(t.vat) +
      '</b></div><div><span class="k">Reclaimable</span><b>' +
      Money.fmt(t.recoverable) +
      '</b></div></div></div>';
    // monthly trend: 12 months to the end of the period, same filters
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
    var sel = f.from.slice(8) === '01' && f.to === Money.monthEnd(f.from) ? f.from : null;
    h +=
      '<div class="card"><h3>Monthly Spend</h3>' +
      trendSvg(months, mt, sel) +
      '<p class="muted small" style="margin:4px 0 0">' +
      esc(Money.monthLabel(months[0]) + ' – ' + Money.monthLabel(months[11])) +
      '. Tap a month to look at it.</p></div>';
    // breakdowns
    h +=
      '<div class="card"><h3>Categories</h3>' +
      bars(
        groupBy(
          list,
          function (e) {
            return e.categoryId || 'none';
          },
          function (k) {
            return k === 'none' ? 'Uncategorised' : XT.nameOf('categories', k, '?');
          }
        ),
        'cat',
        10,
        t.gross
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
        8,
        t.gross
      ) +
      '</div>';
    var pays = groupBy(
      list,
      function (e) {
        return e.paymentId || 'none';
      },
      function (k) {
        return k === 'none' ? 'Not Set' : XT.nameOf('payments', k, '?');
      }
    );
    if (pays.length > 1) h += '<div class="card"><h3>Payment Methods</h3>' + bars(pays, 'pay', 6, t.gross) + '</div>';
    // VAT by rate, as rows (no wide tables)
    var rates = {};
    list.forEach(function (e) {
      (e.allocations || []).forEach(function (a) {
        var c = XT.get('vatcodes', a.codeId) || {};
        var k =
          (c.name || '?') + (a.rateBp !== null && a.rateBp !== undefined && c.rated ? ' ' + a.rateBp / 100 + '%' : '');
        var fx = function (v) {
          return v === null || v === undefined ? null : Money.toBase(v, e.currency, e.fxRate);
        };
        if (fx(a.grossMinor) === null) return;
        var r = (rates[k] = rates[k] || {net: 0, vat: 0, gross: 0, rec: 0, n: 0});
        r.n++;
        r.gross += fx(a.grossMinor);
        r.vat += fx(a.vatMinor) || 0;
        r.net += fx(a.netMinor) || 0;
        r.rec += fx(a.recoverableMinor) || 0;
      });
    });
    h +=
      '<div class="card"><h3>VAT</h3><table class="vat-t"><tr><th>Rate</th><th class="n">Gross</th><th class="n">VAT</th></tr>' +
      Object.keys(rates)
        .sort(function (a, b) {
          return rates[b].gross - rates[a].gross;
        })
        .map(function (k) {
          var r = rates[k];
          return (
            '<tr><td>' +
            esc(k) +
            '<div class="muted small">' +
            r.n +
            ' expense' +
            (r.n === 1 ? '' : 's') +
            '</div></td><td class="n">' +
            Money.fmt(r.gross) +
            '</td><td class="n"><b>' +
            Money.fmt(r.vat) +
            '</b></td></tr>'
          );
        })
        .join('') +
      '<tr class="total"><td colspan="2">Reclaimable VAT</td><td class="n"><b>' +
      Money.fmt(t.recoverable) +
      '</b></td></tr></table></div>';
    // data quality
    var q = [
      [
        'evidence',
        'Without a Receipt',
        list.filter(function (e) {
          return dq(e, 'evidence');
        }).length
      ],
      ['uncat', 'Uncategorised', t.uncategorised],
      [
        'vat',
        'Unknown VAT',
        list.filter(function (e) {
          return dq(e, 'vat');
        }).length
      ],
      ['fx', 'No Exchange Rate', t.fxMissing]
    ];
    h +=
      '<div class="card"><h3>Checks</h3><div class="ranks">' +
      q
        .map(function (x) {
          return (
            '<button class="rank check' +
            (st.drill && st.drill.kind === 'dq' && st.drill.key === x[0] ? ' on' : '') +
            '" data-drill="dq" data-key="' +
            x[0] +
            '"><span class="rank-top"><span class="lab">' +
            x[1] +
            '</span>' +
            // not every expense has a receipt, so that count is for information only
            (!x[2]
              ? '<span class="badge ok">None</span>'
              : '<span class="badge' + (x[0] === 'evidence' ? '' : ' warn') + '">' + x[2] + '</span>') +
            '</span></button>'
          );
        })
        .join('') +
      '</div></div>';
    // drill-through
    var rows = list.filter(drillFilter).sort(function (a, b) {
      return b.date.localeCompare(a.date);
    });
    var dt = Money.totals(rows);
    h +=
      '<div class="section-title">' +
      (st.drill ? esc(st.drill.label) : 'Expenses') +
      ' · ' +
      rows.length +
      ' · ' +
      Money.fmt(dt.gross) +
      '</div>';
    if (st.drill || st.showAll || rows.length <= 10) {
      h += '<div class="list">' + rows.map(Logs.expRow).join('') + '</div>';
      if (!rows.length) h += '<div class="empty">Nothing here.</div>';
    } else h += '<button class="btn wide" data-showall="1">Show All ' + rows.length + ' Expenses</button>';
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
