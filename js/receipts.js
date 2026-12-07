/* Xpense Trak: Attach Receipts (More › Attach Receipts). Adds receipt files to expenses that are already saved,
   such as the 2026 history imported from XpenseTracker, without importing anything again.
   Choose the old app's ZIP (or the photos and PDFs themselves). A name like Receipt_2026-05-01_30.09.jpg is matched
   to an expense without a receipt on that date for that amount. One match is ticked; several, or none, wait for you
   to choose. Files already attached are skipped by their SHA-256, so running it twice adds nothing twice.
   Nothing changes until Attach. Then each file is uploaded and read back (Files.upload) before its expense gains
   the receipt; only docIds, docType and evidence change, through Store.put, so each one is in Activity. Archived
   logs are included: adding the receipt they always should have had changes nothing else about them. */
(function (root) {
  'use strict';

  var KINDS = /\.(jpe?g|png|heic|heif|pdf)$/i;

  // "…/Receipt_2026-05-01_30.09.jpg" -> {date: '2026-05-01', minor: 3009}; null if the name isn't in that form
  function parseName(name) {
    var base = String(name || '')
      .split('/')
      .pop();
    var m = base.match(/^Receipt_(\d{4}-\d{2}-\d{2})_(\d+(?:\.\d{1,2})?)(?:\.[a-z0-9]+)?$/i);
    if (!m) return null;
    var minor = root.Money.parseMinor(m[2]);
    return minor === null ? null : {date: m[1], minor: minor};
  }

  // Expenses that could take this file: not voided, no receipt yet, same date and amount (a refund's too)
  function candidates(parsed, expenses) {
    if (!parsed) return [];
    return expenses.filter(function (e) {
      return (
        e.status !== 'void' &&
        !(e.docIds || []).length &&
        e.date === parsed.date &&
        Math.abs(e.grossMinor) === parsed.minor
      );
    });
  }

  // Read a ZIP (stored or deflated, as made by Windows, a Mac or the Files app) -> [{name, blob}].
  // Uses the central directory, so sizes are right even when the zip wrote them after the data.
  function readZip(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var u8 = new Uint8Array(buf),
        dv = new DataView(buf),
        end = -1;
      for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--)
        if (dv.getUint32(i, true) === 0x06054b50) {
          end = i;
          break;
        }
      if (end < 0) throw new Error('That isn’t a ZIP file Xpense Trak can read.');
      var count = dv.getUint16(end + 10, true),
        at = dv.getUint32(end + 16, true),
        out = [];
      for (var n = 0; n < count; n++) {
        if (dv.getUint32(at, true) !== 0x02014b50) throw new Error('That ZIP looks damaged.');
        var method = dv.getUint16(at + 10, true),
          size = dv.getUint32(at + 20, true),
          nl = dv.getUint16(at + 28, true),
          xl = dv.getUint16(at + 30, true),
          cl = dv.getUint16(at + 32, true),
          local = dv.getUint32(at + 42, true);
        var name = new TextDecoder().decode(u8.subarray(at + 46, at + 46 + nl));
        at += 46 + nl + xl + cl;
        var start = local + 30 + dv.getUint16(local + 26, true) + dv.getUint16(local + 28, true);
        if (/\/$/.test(name) || /(^|\/)(__MACOSX|\.)/.test(name)) continue;
        out.push({name: name, method: method, data: u8.subarray(start, start + size)});
      }
      return Promise.all(
        out.map(function (f) {
          var raw = new Blob([f.data]);
          if (f.method === 0) return {name: f.name, blob: raw};
          if (f.method !== 8) throw new Error(f.name + ' is packed in a way Xpense Trak can’t open.');
          if (typeof DecompressionStream === 'undefined')
            throw new Error('This browser can’t open ZIPs. Unzip it in Files, then choose the photos instead.');
          return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw')))
            .blob()
            .then(function (b) {
              return {name: f.name, blob: b};
            });
        })
      );
    });
  }

  // ---- the screen ----
  function open() {
    var XT = root.XT,
      esc = XT.esc,
      st = {items: null, busy: false, msg: ''};
    var p = XT.panel({title: 'Attach Receipts', body: '<div id="ar"></div>'});

    function label(e) {
      return [
        root.Money.ukDate(e.date),
        e.merchantName || XT.nameOf('categories', e.categoryId, 'Expense'),
        root.Money.fmt(e.grossMinor, e.currency)
      ].join(' · ');
    }
    function counts() {
      var c = {ready: 0, choose: 0, have: 0, skipped: 0};
      st.items.forEach(function (it) {
        if (it.state === 'skip') c.skipped++;
        else if (it.state === 'have') c.have++;
        else if (it.expId && it.on) c.ready++;
        else c.choose++;
      });
      return c;
    }
    // A file: its date and amount (from the name) on top, and below it the expense it goes to, or why it doesn't
    function itemRow(it, i) {
      var e = it.expId && root.Store.get('expenses', it.expId);
      var base = it.name.split('/').pop();
      var title = it.parsed ? root.Money.ukDate(it.parsed.date) + ' · ' + root.Money.fmt(it.parsed.minor) : base;
      var note = e
        ? [e.merchantName, XT.nameOf('categories', e.categoryId, '')]
            .concat(
              it.parsed && e.date === it.parsed.date ? [] : [root.Money.ukDate(e.date), root.Money.fmt(e.grossMinor)]
            )
            .filter(Boolean)
            .join(' · ')
        : it.cands.length > 1
          ? it.cands.length + ' expenses match; choose one'
          : it.parsed
            ? 'No expense on this date for this amount'
            : 'No date or amount in the name';
      return (
        '<div class="row ar-row" title="' +
        esc(base) +
        '">' +
        (e
          ? '<label class="ar-tick"><input type="checkbox" data-on="' +
            i +
            '"' +
            (it.on ? ' checked' : '') +
            ' aria-label="Attach"></label>'
          : '') +
        '<span class="main"><span class="t">' +
        esc(title) +
        '</span><span class="s">' +
        esc(note) +
        '</span></span><button type="button" class="btn ghost" data-pick="' +
        i +
        '">' +
        (e ? 'Change' : 'Choose') +
        '</button></div>'
      );
    }
    function section(title, list) {
      if (!list.length) return '';
      return (
        '<div class="section-title">' +
        esc(title) +
        ' · ' +
        list.length +
        '</div><div class="list">' +
        list
          .map(function (x) {
            return itemRow(x.it, x.i);
          })
          .join('') +
        '</div>'
      );
    }
    function draw() {
      var h =
        '<p class="muted small">Choose the ZIP of receipts from XpenseTracker, or the photos and PDFs themselves. Names like Receipt_2026-05-01_30.09 are matched to an expense on that date for that amount. Nothing changes until you tap Attach.</p>' +
        '<label class="field"><span>Receipts (ZIP, Photos or PDFs)</span><input type="file" id="ar-files" multiple accept=".zip,application/zip,image/*,application/pdf"></label>';
      if (st.msg) h += '<p class="muted" id="ar-msg">' + esc(st.msg) + '</p>';
      if (st.items) {
        var c = counts(),
          open = [],
          ready = [];
        st.items.forEach(function (it, i) {
          if (it.state === 'skip' || it.state === 'have') return;
          (it.expId ? ready : open).push({it: it, i: i});
        });
        h +=
          '<div class="card"><table class="t"><tr><td>Ready to Attach</td><td class="num">' +
          c.ready +
          '</td></tr><tr><td>To Choose</td><td class="num">' +
          c.choose +
          '</td></tr><tr><td>Already Attached</td><td class="num">' +
          c.have +
          '</td></tr><tr><td>Skipped (Not a Photo or PDF)</td><td class="num">' +
          c.skipped +
          '</td></tr></table></div>';
        h +=
          '<button class="btn primary wide" id="ar-go"' +
          (c.ready && !st.busy ? '' : ' disabled') +
          '>Attach ' +
          c.ready +
          ' Receipt' +
          (c.ready === 1 ? '' : 's') +
          '</button>';
        h += section('Matched', ready) + section('To Choose', open);
      }
      XT.$('#ar', p).innerHTML = h;
    }

    // Work out what each file would do: skip it, already attached, matched, or for you to choose
    function plan(files) {
      var expenses = root.Store.all('expenses'),
        known = {},
        taken = {};
      root.Store.all('documents').forEach(function (d) {
        known[d.sha256] = 1;
      });
      var items = files
        .map(function (f) {
          return {name: f.name, file: f.blob, state: KINDS.test(f.name) ? '' : 'skip'};
        })
        .sort(function (a, b) {
          return a.name.localeCompare(b.name);
        });
      return items
        .reduce(function (pr, it, n) {
          return pr.then(function () {
            if (it.state === 'skip') return;
            var m = XT.$('#ar-msg', p);
            if (m) m.textContent = 'Checking ' + (n + 1) + ' of ' + items.length + '…';
            return it.file.arrayBuffer().then(function (buf) {
              return root.Files.sha256(buf).then(function (hash) {
                if (known[hash] || taken[hash]) return (it.state = 'have');
                taken[hash] = 1;
                it.parsed = parseName(it.name);
                it.cands = candidates(it.parsed, expenses);
                it.expId = it.cands.length === 1 ? it.cands[0].id : null;
                it.on = !!it.expId;
              });
            });
          });
        }, Promise.resolve())
        .then(function () {
          st.items = items;
          st.msg = '';
          draw();
        });
    }

    // Choose the expense for a file: the likely ones first (same date or amount, nearest date), or type to find one
    function pick(it) {
      var all = root.Store.all('expenses').filter(function (e) {
        return e.status !== 'void' && (!(e.docIds || []).length || e.id === it.expId);
      });
      function score(e) {
        if (!it.parsed) return 0;
        var days = Math.abs(Date.parse(e.date) - Date.parse(it.parsed.date)) / 864e5;
        return days + (Math.abs(e.grossMinor) === it.parsed.minor ? 0 : 1000);
      }
      all.sort(function (a, b) {
        return score(a) - score(b) || b.date.localeCompare(a.date);
      });
      var q = XT.panel({
        title: 'Choose Expense',
        body:
          '<p class="muted small">' +
          esc(it.name.split('/').pop()) +
          '</p><label class="field"><span>Find</span><input id="ar-q" autocomplete="off" placeholder="Merchant, Amount or Date"></label><div class="list" id="ar-list"></div>'
      });
      function list() {
        var t = XT.$('#ar-q', q).value.trim().toLowerCase();
        var rows = all
          .filter(function (e) {
            return !t || label(e).toLowerCase().indexOf(t) >= 0;
          })
          .slice(0, 40);
        XT.$('#ar-list', q).innerHTML = rows.length
          ? rows.map(root.Logs.expRow).join('')
          : '<div class="empty">No expense without a receipt matches.</div>';
      }
      XT.$('#ar-q', q).addEventListener('input', list);
      XT.onTap(q, '[data-exp]', function (b) {
        it.expId = b.dataset.exp;
        it.on = true;
        XT.closePanel(q);
        draw();
      });
      list();
    }

    // Upload and check each ticked file, then add it to its expense. Stops at the first failure; tap Attach again
    // to carry on (the files already attached are recognised and skipped).
    function attach() {
      var todo = st.items.filter(function (it) {
        return it.state !== 'skip' && it.state !== 'have' && it.expId && it.on;
      });
      return XT.confirmBox({
        title: 'Attach ' + todo.length + ' Receipt' + (todo.length === 1 ? '' : 's') + '?',
        text: 'Each file is uploaded and checked, then added to its expense. Nothing else about the expenses changes.',
        ok: 'Attach'
      }).then(function (y) {
        if (!y) return;
        st.busy = true;
        draw();
        var done = 0;
        return root.Safety.snapshot('Before Attach Receipts')
          .then(function () {
            return todo.reduce(function (pr, it, n) {
              return pr.then(function () {
                st.msg = 'Uploading ' + (n + 1) + ' of ' + todo.length + '…';
                var m = XT.$('#ar-msg', p);
                if (m) m.textContent = st.msg;
                else draw();
                var name = it.name.split('/').pop();
                var file = new File([it.file], name, {type: it.file.type});
                return root.Files.take(file).then(function (r) {
                  if (r.duplicate)
                    return root.Files.discard(r.doc).then(function () {
                      it.state = 'have';
                    });
                  return root.Files.upload(r.doc)
                    .catch(function (err) {
                      root.Files.discard(r.doc);
                      throw err;
                    })
                    .then(function (doc) {
                      root.Store.put('documents', doc.id, doc, 'create', 'Attach Receipts: ' + name);
                      var e = Object.assign({}, root.Store.get('expenses', it.expId));
                      e.docIds = (e.docIds || []).concat(doc.id);
                      if (e.docType === 'none' || !e.docType) e.docType = e.grossMinor < 0 ? 'credit' : 'receipt';
                      e.evidence = 'attached';
                      root.Store.put('expenses', it.expId, e, 'edit', 'Receipt attached: ' + name);
                      it.state = 'have';
                      done++;
                    });
                });
              });
            }, Promise.resolve());
          })
          .then(
            function () {
              st.msg = '';
              XT.toast('Attached ' + done + ' receipt' + (done === 1 ? '' : 's') + '.');
            },
            function (err) {
              st.msg =
                'Attached ' +
                done +
                '. Then: ' +
                (err.message || err) +
                ' Tap Attach again to carry on; the ones done are skipped.';
            }
          )
          .then(function () {
            st.busy = false;
            draw();
          });
      });
    }

    p.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'ar-files' && t.files.length) {
        var picked = Array.prototype.slice.call(t.files);
        st.msg = 'Reading…';
        draw();
        Promise.all(
          picked.map(function (f) {
            return /\.zip$/i.test(f.name) || f.type === 'application/zip' ? readZip(f) : [{name: f.name, blob: f}];
          })
        )
          .then(function (lists) {
            return plan([].concat.apply([], lists));
          })
          .catch(function (err) {
            st.items = null;
            st.msg = err.message || String(err);
            draw();
          });
        return;
      }
      if (t.dataset.on) {
        st.items[+t.dataset.on].on = t.checked;
        draw();
      }
    });
    XT.onTap(p, '[data-pick],#ar-go', function (b) {
      if (b.id === 'ar-go') return attach();
      pick(st.items[+b.dataset.pick]);
    });
    draw();
    return p;
  }

  var Receipts = {open: open, parseName: parseName, candidates: candidates, readZip: readZip};
  if (typeof module !== 'undefined' && module.exports) module.exports = Receipts;
  else root.Receipts = Receipts;
})(typeof window !== 'undefined' ? window : globalThis);
