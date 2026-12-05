/* Xpense Trak VAT editor (spec VAT-02): one or more rates per expense, entered as amounts including or excluding
   VAT. VAT typed from the document wins over the calculation and is marked as from the document; otherwise it is
   calculated with the rate in force on the expense date (rounded half up, per rate). Unknown stays unknown.
   VatForm.open(f, onDone) edits the form state f (pennies, positive) and calls onDone() when finished. */
(function () {
  'use strict';
  var esc = XT.esc;

  function setSingle(f, codeId) {
    var c = XT.get('vatcodes', codeId);
    if (!c) return;
    var a = {
      codeId: codeId,
      rateBp: null,
      gross: f.gross,
      vat: null,
      net: null,
      source: 'calculated',
      method: 'inclusive'
    };
    if (c.code === 'U') a.vat = null;
    else if (!c.rated) {
      a.vat = 0;
      a.net = f.gross;
      a.source = 'manual';
    } else {
      a.rateBp = XT.vatRateOn(codeId, f.date);
      if (f.gross !== null && a.rateBp !== null) {
        var r = Money.vatFromGross(f.gross, a.rateBp);
        a.vat = r.vat;
        a.net = r.net;
      }
    }
    f.allocs = [a];
  }
  function open(f, onDone) {
    var ent = XT.get('entities', f.entityId);
    var codes = XT.active('vatcodes');
    var work = JSON.parse(JSON.stringify(f.allocs));
    if (!work.length)
      work = [
        {codeId: 'vat-U', rateBp: null, gross: f.gross, vat: null, net: null, source: 'manual', method: 'inclusive'}
      ];
    var basis = work[0].method === 'exclusive' ? 'net' : 'gross';
    var p = XT.panel({
      title: 'VAT',
      right: {label: 'Done', fn: done},
      body: '<div id="vt"></div>'
    });
    function opts(sel) {
      return codes
        .map(function (c) {
          var r = XT.vatRateOn(c.id, f.date);
          return (
            '<option value="' +
            esc(c.id) +
            '"' +
            (c.id === sel ? ' selected' : '') +
            '>' +
            esc(c.name + (c.rated && r !== null ? ' ' + r / 100 + '%' : '')) +
            '</option>'
          );
        })
        .join('');
    }
    function draw2() {
      var tot = work.reduce(function (s, a) {
        return s + (a.gross || 0);
      }, 0);
      var h =
        '<p class="muted small">' +
        esc(ent ? ent.name : '') +
        (ent && ent.vatRegistered ? ' is VAT registered.' : ' isn’t VAT registered, so no VAT is reclaimable.') +
        ' Use the VAT printed on the receipt where there is one. Unknown stays unknown: it is never counted as zero.</p>' +
        '<div class="chips wrap">' +
        codes
          .map(function (c) {
            var r = XT.vatRateOn(c.id, f.date);
            return (
              '<button class="chip" data-quick="' +
              esc(c.id) +
              '">' +
              esc(c.rated && r !== null ? r / 100 + '%' : c.name) +
              '</button>'
            );
          })
          .join('') +
        '</div>' +
        '<div class="chips"><button class="chip' +
        (basis === 'gross' ? ' on' : '') +
        '" data-basis="gross">Amounts Include VAT</button><button class="chip' +
        (basis === 'net' ? ' on' : '') +
        '" data-basis="net">Amounts Exclude VAT</button></div>';
      work.forEach(function (a, i) {
        var c = XT.get('vatcodes', a.codeId);
        var amt = basis === 'net' ? a.net : a.gross;
        h +=
          '<div class="card"><div class="grid2"><label class="field"><span>Rate</span><select data-i="' +
          i +
          '" data-k="code">' +
          opts(a.codeId) +
          '</select></label><label class="field"><span>' +
          (basis === 'net' ? 'Net' : 'Gross') +
          ' (' +
          esc(f.currency) +
          ')</span><input data-i="' +
          i +
          '" data-k="amt" inputmode="decimal" value="' +
          esc(Money.plain(amt)) +
          '"></label></div><div class="grid2"><label class="field"><span>VAT' +
          (a.source === 'document' ? ' (From Document)' : a.source === 'calculated' ? ' (Calculated)' : '') +
          '</span><input data-i="' +
          i +
          '" data-k="vat" inputmode="decimal" placeholder="Unknown" value="' +
          esc(Money.plain(a.vat)) +
          '"' +
          (c && !c.rated && c.code !== 'U' ? ' disabled' : '') +
          '></label><div class="field"><span>' +
          (basis === 'net' ? 'Gross' : 'Net') +
          '</span><div style="padding:12px 0" class="num">' +
          (basis === 'net' ? Money.fmt(a.gross, f.currency) : Money.fmt(a.net, f.currency)) +
          '</div></div></div>' +
          (work.length > 1 ? '<button class="btn ghost" data-del="' + i + '">Remove This Rate</button>' : '') +
          '</div>';
      });
      h += '<button class="btn wide" data-add="1">＋ Add Another Rate</button>';
      var diff = f.gross !== null && Math.abs(tot - f.gross) > 1;
      h +=
        '<div class="card" style="margin-top:12px"><div class="grid2"><div>Total of rates</div><div class="num" style="text-align:right">' +
        Money.fmt(tot, f.currency) +
        '</div><div>Expense amount</div><div class="num" style="text-align:right">' +
        Money.fmt(f.gross, f.currency) +
        '</div></div>' +
        (diff ? '<p class="msg">These differ by more than 1p.</p>' : '') +
        '</div>';
      if (ent && ent.vatRegistered && ent.type === 'business')
        h +=
          '<label class="field"><span>Recoverable VAT %</span><input id="vt-rec" inputmode="decimal" value="' +
          esc(f.recoveryPct) +
          '"></label><p class="muted small">Recoverable VAT = VAT × this %. Only set less than 100 where it’s partly private or blocked (e.g. entertaining).</p>';
      XT.$('#vt', p).innerHTML = h;
    }
    function recalc(a, from) {
      var c = XT.get('vatcodes', a.codeId);
      a.method = basis === 'net' ? 'exclusive' : 'inclusive';
      if (!c || c.code === 'U') {
        if (from !== 'vat') {
          a.vat = null;
        }
        if (basis === 'net') a.gross = a.net;
        a.net = a.vat === null ? null : a.gross - a.vat;
        return;
      }
      if (!c.rated) {
        a.vat = 0;
        if (basis === 'net') a.gross = a.net;
        else a.net = a.gross;
        return;
      }
      a.rateBp = XT.vatRateOn(a.codeId, f.date);
      if (from === 'vat') {
        // VAT typed from the document: keep it, work out the other figure
        if (basis === 'net') a.gross = a.net === null || a.vat === null ? null : a.net + a.vat;
        else a.net = a.gross === null || a.vat === null ? null : a.gross - a.vat;
        a.source = 'document';
        return;
      }
      if (a.source === 'document' && from !== 'code') {
        if (basis === 'net') a.gross = a.net === null || a.vat === null ? null : a.net + a.vat;
        else a.net = a.gross === null || a.vat === null ? null : a.gross - a.vat;
        return;
      }
      a.source = 'calculated';
      var r =
        basis === 'net'
          ? a.net === null
            ? null
            : Money.vatFromNet(a.net, a.rateBp)
          : a.gross === null
            ? null
            : Money.vatFromGross(a.gross, a.rateBp);
      if (r) {
        a.vat = r.vat;
        a.net = r.net;
        a.gross = r.gross;
      }
    }
    p.addEventListener('change', function (ev) {
      var t = ev.target,
        i = +t.dataset.i,
        a = work[i];
      if (!a) {
        if (t.id === 'vt-rec') {
          var v = Number(t.value);
          if (isFinite(v) && v >= 0 && v <= 100) f.recoveryPct = v;
          else XT.toast('Recoverable VAT % must be 0 to 100.');
        }
        return;
      }
      if (t.dataset.k === 'code') {
        a.codeId = t.value;
        recalc(a, 'code');
      }
      if (t.dataset.k === 'amt') {
        var m = Money.parseMinor(t.value);
        m = m === null ? null : Math.abs(m);
        if (basis === 'net') a.net = m;
        else a.gross = m;
        recalc(a, 'amt');
      }
      if (t.dataset.k === 'vat') {
        var vv = Money.parseMinor(t.value);
        a.vat = vv === null ? null : Math.abs(vv);
        recalc(a, 'vat');
      }
      draw2();
    });
    XT.onTap(p, '[data-quick],[data-basis],[data-add],[data-del]', function (b) {
      if (b.dataset.quick) {
        var a = {
          codeId: b.dataset.quick,
          rateBp: null,
          gross: f.gross,
          net: basis === 'net' ? f.gross : null,
          vat: null,
          source: 'calculated'
        };
        if (basis === 'net') a.net = work.length === 1 ? work[0].net : null;
        recalc(a, 'code');
        work = [a];
      }
      if (b.dataset.basis) {
        basis = b.dataset.basis;
        work.forEach(function (a) {
          if (basis === 'net' && a.net === null) a.net = a.gross;
          recalc(a, 'amt');
        });
      }
      if (b.dataset.add) {
        var used = work.reduce(function (s, a) {
          return s + (a.gross || 0);
        }, 0);
        work.push({
          codeId: 'vat-Z',
          rateBp: 0,
          gross: f.gross !== null ? Math.max(0, f.gross - used) : null,
          net: null,
          vat: null,
          source: 'calculated'
        });
        recalc(work[work.length - 1], 'code');
      }
      if (b.dataset.del) work.splice(+b.dataset.del, 1);
      draw2();
    });
    function done() {
      var tot = work.reduce(function (s, a) {
        return s + (a.gross || 0);
      }, 0);
      var finish = function () {
        f.allocs = work.filter(function (a) {
          return !(a.codeId === 'vat-U' && work.length === 1 && a.vat === null);
        });
        if (work.length === 1 && work[0].codeId === 'vat-U') f.allocs = [work[0]];
        XT.closePanel(p);
        onDone();
      };
      if (f.gross === null && tot) {
        f.gross = tot;
        return finish();
      }
      if (f.gross !== null && Math.abs(tot - f.gross) > 1)
        return XT.confirmBox({
          title: 'Totals Differ',
          text:
            'The VAT rates add up to ' +
            Money.fmt(tot, f.currency) +
            ' but the amount is ' +
            Money.fmt(f.gross, f.currency) +
            '.',
          ok: 'Use ' + Money.fmt(tot, f.currency) + ' as Amount',
          cancel: 'Keep Editing'
        }).then(function (y) {
          if (y) {
            f.gross = tot;
            finish();
          }
        });
      finish();
    }
    draw2();
  }

  window.VatForm = {setSingle: setSingle, open: open};
})();
