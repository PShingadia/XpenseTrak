/* Xpense Trak: the More tab (spec S05, ST-03, ST-05, S04 Historical Import): settings lists, Archive, Export,
   Import From XpenseTracker, Backup & Restore, Storage, Activity (the audit trail), App Problems and the account.
   Backups: a JSON of every record with a manifest, or a ZIP that adds every original file (hashes checked).
   Restore keeps every id, date and link. Import: map the CSV's columns, preview, check duplicates and totals,
   then commit into monthly logs (past months archived), with missing receipts flagged. */
(function () {
  'use strict';
  var esc = XT.esc;
  var GB = 1024 * 1024 * 1024,
    FILE_FREE = 1 * GB,
    DB_FREE = 500 * 1024 * 1024;

  function render(main, sub) {
    var s = Store.settings();
    var u = Store.user || {};
    var item = function (k, label, extra) {
      return (
        '<button class="row" data-go="' +
        k +
        '"><span class="main"><span class="t">' +
        label +
        '</span>' +
        (extra ? '<br><span class="s">' + extra + '</span>' : '') +
        '</span><span class="chev">›</span></button>'
      );
    };
    var archived = Store.all('logs').filter(function (l) {
      return l.status === 'archived';
    }).length;
    var h = '<div class="head"><div style="flex:1"><div class="eyebrow">Xpense Trak</div><h1>More</h1></div></div>';
    h += '<div class="section-title">Records</div><div class="list">';
    h += item('archive', 'Archived Logs', archived + ' archived');
    h += item('export', 'Export', 'CSV, or a ZIP with every receipt');
    h += item('import', 'Import From XpenseTracker', 'Bring in your history from a CSV export');
    h += item('receipts', 'Attach Receipts', 'Add receipts to saved expenses, matched by date and amount');
    h += item('activity', 'Activity', 'Every create, edit, void, move, archive and export');
    h += '</div><div class="section-title" id="settings">Settings</div><div class="list">';
    h += item('entities', 'Businesses', 'VAT registration, financial year, defaults');
    h += item('vat', 'VAT Rates');
    h += item('categories', 'Categories', 'Colours and order');
    h += item('merchants', 'Merchants', 'Defaults and merge');
    h += item('descriptions', 'Descriptions');
    h += item('payments', 'Payment Methods');
    h += item('clients', 'Clients & Projects');
    h += item(
      'reading',
      'Reading Receipts',
      s.ocrConsent ? 'Read With Claude is on (up to ' + (s.ocrDailyCap || 10) + ' a day)' : 'Read With Claude is off'
    );
    h += item('general', 'Files & Links', 'Upload limit ' + (s.maxFileMB || 20) + ' MB');
    h += '</div><div class="section-title">Safety</div><div class="list">';
    h += item(
      'backup',
      'Backup & Restore',
      s.lastBackupAt ? 'Last backup ' + new Date(s.lastBackupAt).toLocaleString('en-GB') : 'No backup yet'
    );
    h += item('storage', 'Storage', fmtBytes(Files.usedBytes()) + ' of files');
    h += item('problems', 'App Problems', AppErrors.list().length + ' recorded on this device');
    h +=
      '</div><div class="section-title">Account</div><div class="list"><div class="row" style="cursor:default"><span class="main"><span class="t">' +
      esc(u.email || '') +
      '</span><br><span class="s">Same sign-in as Momentum and Milestone</span></span></div>' +
      item('signout', 'Sign Out') +
      '</div>';
    h += '<p class="muted small" style="text-align:center">Xpense Trak · ' + esc(window.XT_VERSION || '') + '</p>';
    main.innerHTML = h;
    XT.applyFolds(main);
    XT.onTap(main, '[data-go]', function (b) {
      go(b.dataset.go);
    });
    if (sub === 'settings') XT.$('#settings', main).scrollIntoView();
    else if (sub) go(sub);
  }
  function go(k) {
    if (Settings.SCHEMA[k]) return Settings.manage(k);
    if (k === 'archive') return XT.go('#/archive');
    if (k === 'export') return Exports.open({});
    if (k === 'vat') return Settings.vatRates();
    if (k === 'reading') return reading();
    if (k === 'general') return general();
    if (k === 'backup') return backup();
    if (k === 'storage') return storage();
    if (k === 'import') return importer();
    if (k === 'receipts') return Receipts.open();
    if (k === 'activity') return activity();
    if (k === 'problems') return problems();
    if (k === 'signout')
      return XT.confirmBox({
        title: 'Sign Out?',
        text: 'Anything not yet synced stays on this device and is sent when you sign in again.',
        ok: 'Sign Out'
      }).then(function (y) {
        if (y)
          Store.client.auth.signOut().then(function () {
            location.reload();
          });
      });
  }
  function fmtBytes(b) {
    if (b < 1024 * 1024) return Math.round(b / 1024) + ' KB';
    if (b < GB) return (b / 1048576).toFixed(1) + ' MB';
    return (b / GB).toFixed(2) + ' GB';
  }

  // ---- Reading receipts (CAP-02 consent and cap) ----
  function reading() {
    var s = Store.settings();
    var p = XT.panel({
      title: 'Reading Receipts',
      right: {
        label: 'Save',
        fn: function () {
          var s2 = Store.settings();
          var on = XT.$('#rd-on', p).checked;
          if (on && !s2.ocrConsent) s2.ocrConsentAt = new Date().toISOString();
          s2.ocrConsent = on;
          s2.ocrAuto = XT.$('#rd-auto', p).checked;
          var cap = Math.round(Number(XT.$('#rd-cap', p).value));
          s2.ocrDailyCap = isFinite(cap) && cap >= 1 && cap <= 50 ? cap : 10;
          Store.put('settings', 'owner', s2, 'edit');
          XT.closePanel(p);
          XT.go('#/more');
        }
      },
      body:
        '<p class="muted">A web app can’t use the iPhone’s own text recognition, so receipts are read by Claude through your Supabase function <code>xpense-read</code>. Only the receipt image or PDF is sent, never your other records. Nothing is saved until you check it and tap Save. Uses your Claude API credit (about 1p a receipt).</p>' +
        '<label class="check"><input type="checkbox" id="rd-on"' +
        (s.ocrConsent ? ' checked' : '') +
        '> Read With Claude</label><label class="check"><input type="checkbox" id="rd-auto"' +
        (s.ocrAuto !== false ? ' checked' : '') +
        '> Read Automatically After Scanning</label><label class="field"><span>Most Per Day (1–50)</span><input id="rd-cap" inputmode="numeric" value="' +
        esc(s.ocrDailyCap || 10) +
        '"></label>' +
        (s.ocrConsentAt
          ? '<p class="muted small">Turned on ' + new Date(s.ocrConsentAt).toLocaleString('en-GB') + '.</p>'
          : '')
    });
  }
  function general() {
    var s = Store.settings();
    var p = XT.panel({
      title: 'Files & Links',
      right: {
        label: 'Save',
        fn: function () {
          var s2 = Store.settings();
          var mb = Number(XT.$('#gn-mb', p).value);
          s2.maxFileMB = isFinite(mb) && mb >= 1 && mb <= 50 ? Math.round(mb) : 20;
          var url = XT.$('#gn-url', p).value.trim();
          if (url && !/^https:\/\//.test(url)) return XT.toast('The link address must start with https://');
          s2.docBaseUrl = url || null;
          Store.put('settings', 'owner', s2, 'edit');
          XT.closePanel(p);
        }
      },
      body:
        '<label class="field"><span>Largest File (MB, 1–50)</span><input id="gn-mb" inputmode="numeric" value="' +
        esc(s.maxFileMB || 20) +
        '"></label><label class="field"><span>Document Link Address</span><input id="gn-url" placeholder="' +
        esc(location.origin + location.pathname.replace(/[^/]*$/, '')) +
        '" value="' +
        esc(s.docBaseUrl || '') +
        '"></label><p class="muted small">Exports link to each original as <code>&lt;address&gt;documents/&lt;id&gt;</code>. Leave blank to use this app’s address. Only change it if the app moves, and keep the old address redirecting.</p>'
    });
  }

  // ---- Backup & Restore (ST-05) ----
  function lastText(s) {
    return s.lastBackupAt
      ? esc(new Date(s.lastBackupAt).toLocaleString('en-GB') + (s.lastBackupKind ? ' (' + s.lastBackupKind + ')' : ''))
      : '<span class="badge warn">Never</span>';
  }
  var COUNT_NAMES = {
    expenses: 'expenses',
    logs: 'logs',
    merchants: 'merchants',
    categories: 'categories',
    descriptions: 'descriptions',
    clients: 'clients',
    payments: 'payment methods',
    documents: 'files'
  };
  function backup() {
    var s = Store.settings();
    var b = Store.backup();
    var p = XT.panel({
      title: 'Backup & Restore',
      body:
        '<div class="card"><div><b>Last Successful Backup</b><br><span id="bk-last">' +
        lastText(s) +
        '</span>' +
        '</div><div class="muted small" style="margin-top:6px">' +
        Object.keys(COUNT_NAMES)
          .filter(function (k) {
            return b.counts[k];
          })
          .map(function (k) {
            return b.counts[k] + ' ' + COUNT_NAMES[k];
          })
          .join(' · ') +
        '</div></div>' +
        '<p class="muted small">Your records are also kept by Supabase, but a copy you hold yourself (e.g. in OneDrive) means you never depend on one company. Save the file somewhere outside this app. This app can’t back up on a schedule by itself; it reminds you when a backup is over 7 days old.</p>' +
        '<div class="btns"><button class="btn" id="bk-json">Records Only</button><button class="btn primary" id="bk-zip">Everything (ZIP)</button></div><p id="bk-msg" class="muted small" role="status"></p>' +
        '<div class="section-title">Restore</div><p class="muted small">Choose a backup (JSON or ZIP). You see what it holds before anything changes. Ids, dates and file links are kept.</p><input type="file" id="bk-file" accept=".json,.zip,application/json,application/zip"><div id="bk-preview"></div>' +
        '<div class="section-title">Copies on This Device</div><p class="muted small">Made automatically once a day and before any restore or import. Restoring one puts every record back as it was then; anything added since is kept.</p><div class="list" id="bk-snaps"><div class="empty">Loading…</div></div>'
    });
    var msg = XT.$('#bk-msg', p);
    Safety.list().then(function (snaps) {
      var el = XT.$('#bk-snaps', p);
      if (!el) return;
      el.innerHTML = snaps.length
        ? snaps
            .slice()
            .reverse()
            .map(function (s) {
              return (
                '<div class="row" style="cursor:default"><span class="main"><span class="t">' +
                esc(new Date(s.at).toLocaleString('en-GB')) +
                '</span><br><span class="s">' +
                esc(s.reason) +
                ' · ' +
                s.records +
                ' records</span></span><button class="btn" data-snap="' +
                esc(s.id) +
                '" data-at="' +
                esc(s.at) +
                '">Restore</button></div>'
              );
            })
            .join('')
        : '<div class="empty">None yet; the first is made today.</div>';
    });
    XT.onTap(p, '[data-snap]', function (b) {
      XT.confirmBox({
        title: 'Go Back to This Copy?',
        text:
          'Every record is put back as it was on ' +
          esc(new Date(b.dataset.at).toLocaleString('en-GB')) +
          '. Anything added since is kept, and a copy of now is made first.',
        ok: 'Restore'
      }).then(function (y) {
        if (!y) return;
        Safety.restore(b.dataset.snap)
          .then(function (n) {
            XT.toast('Restored ' + n + ' records.');
            XT.closeAllPanels();
            XT.go('#/logs');
          })
          .catch(function (e) {
            XT.toast(e.message);
          });
      });
    });
    function stamp(kind) {
      var s2 = Store.settings();
      s2.lastBackupAt = new Date().toISOString();
      s2.lastBackupKind = kind;
      Store.put('settings', 'owner', s2, null);
      XT.$('#bk-last', p).innerHTML = lastText(s2);
    }
    XT.$('#bk-json', p).onclick = function () {
      var data = JSON.stringify(Store.backup(), null, 1);
      Exports.deliver('xpensetrak-backup-' + Money.todayIso() + '.json', data, 'application/json').then(function () {
        stamp('records');
        msg.textContent = 'Backup ready. Keep it somewhere safe.';
      });
    };
    XT.$('#bk-zip', p).onclick = function () {
      var btn = this;
      btn.disabled = true;
      var bk = Store.backup();
      var docs = Store.all('documents');
      var files = [],
        mf = [],
        failed = [];
      docs
        .reduce(function (pr, d, i) {
          return pr.then(function () {
            msg.textContent = 'Fetching file ' + (i + 1) + ' of ' + docs.length + '…';
            return Files.blob(d)
              .then(function (bl) {
                return bl.arrayBuffer();
              })
              .then(function (buf) {
                return Files.sha256(buf).then(function (h) {
                  if (h !== d.sha256) throw new Error('hash differs');
                  var path = 'receipts/' + d.id + '.' + Files.ext(d);
                  files.push({name: path, data: new Uint8Array(buf)});
                  mf.push({path: path, documentId: d.id, sha256: h, bytes: buf.byteLength});
                });
              })
              .catch(function (e) {
                failed.push(d.originalName + ' (' + e.message + ')');
              });
          });
        }, Promise.resolve())
        .then(function () {
          if (failed.length) throw new Error('Not complete, so not saved: ' + failed.join('; '));
          var manifest = {app: 'Xpense Trak', schemaVersion: 1, createdAt: bk.exportedAt, counts: bk.counts, files: mf};
          var z = Csv.zip(
            [
              {name: 'backup.json', data: JSON.stringify(bk)},
              {name: 'manifest.json', data: JSON.stringify(manifest, null, 2)}
            ].concat(files)
          );
          return Exports.deliver('xpensetrak-full-backup-' + Money.todayIso() + '.zip', z, 'application/zip');
        })
        .then(function () {
          stamp('records and files');
          msg.textContent = 'Full backup ready: ' + docs.length + ' files, all hashes checked.';
        })
        .catch(function (e) {
          msg.textContent = e.message;
          msg.style.color = 'var(--bad)';
        })
        .then(function () {
          btn.disabled = false;
        });
    };
    XT.$('#bk-file', p).onchange = function () {
      var file = this.files[0];
      if (!file) return;
      file
        .arrayBuffer()
        .then(function (buf) {
          var u8 = new Uint8Array(buf);
          var entries = u8[0] === 0x50 && u8[1] === 0x4b ? unzip(u8) : {'backup.json': u8};
          var raw = entries['backup.json'];
          if (!raw) throw new Error('No backup.json in that ZIP.');
          var obj = JSON.parse(new TextDecoder().decode(raw));
          if (obj.app !== 'Xpense Trak') throw new Error('That isn’t an Xpense Trak backup.');
          previewRestore(p, obj, entries);
        })
        .catch(function (e) {
          XT.$('#bk-preview', p).innerHTML = '<p class="msg">' + esc(e.message) + '</p>';
        });
    };
  }
  function previewRestore(p, obj, entries) {
    var now = Store.backup().counts;
    var cols = Object.keys(obj.counts || {});
    var nFiles = Object.keys(entries).filter(function (k) {
      return k.indexOf('receipts/') === 0;
    }).length;
    XT.$('#bk-preview', p).innerHTML =
      '<div class="card"><h3>Backup From ' +
      esc(new Date(obj.exportedAt).toLocaleString('en-GB')) +
      '</h3><table class="t"><tr><th>Records</th><th>In Backup</th><th>Here Now</th></tr>' +
      cols
        .map(function (c) {
          return '<tr><td>' + esc(c) + '</td><td>' + obj.counts[c] + '</td><td>' + (now[c] || 0) + '</td></tr>';
        })
        .join('') +
      '</table>' +
      (nFiles ? '<p class="small">' + nFiles + ' original files included.</p>' : '') +
      '<label class="check"><input type="checkbox" id="rs-over"> Also replace records that were changed here after the backup</label><button class="btn primary wide" id="rs-go">Restore</button></div>';
    XT.$('#rs-go', p).onclick = function () {
      var over = XT.$('#rs-over', p).checked;
      XT.confirmBox({
        title: 'Restore This Backup?',
        text:
          'Records from the backup are written back with the same ids. ' +
          (over ? 'Newer changes here will be replaced.' : 'Anything changed here since the backup is kept.'),
        ok: 'Restore'
      }).then(function (y) {
        if (!y) return;
        Safety.snapshot('Before Restore');
        var n = Store.restore(obj, over);
        // put back any original file the cloud no longer has
        var docs = Store.all('documents');
        docs
          .reduce(function (pr, d) {
            var path = 'receipts/' + d.id + '.' + Files.ext(d);
            if (!entries[path]) return pr;
            return pr.then(function () {
              return Store.client.storage
                .from(Files.BUCKET)
                .download(d.objectKey)
                .then(function (r) {
                  if (!r.error) return;
                  return KV.set('files', d.id, new Blob([entries[path]], {type: d.mime})).then(function () {
                    return Files.upload(d).then(function (v) {
                      Store.put('documents', d.id, v, null);
                    });
                  });
                });
            });
          }, Promise.resolve())
          .then(function () {
            XT.toast('Restored ' + n + ' records.');
            XT.closeAllPanels();
            XT.go('#/logs');
          });
      });
    };
  }
  // Read a ZIP made by this app (stored, no compression) -> {name: Uint8Array}
  function unzip(u8) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength),
      out = {},
      i = 0;
    while (i + 30 <= u8.length && dv.getUint32(i, true) === 0x04034b50) {
      var method = dv.getUint16(i + 8, true),
        size = dv.getUint32(i + 18, true),
        nl = dv.getUint16(i + 26, true),
        xl = dv.getUint16(i + 28, true);
      var name = new TextDecoder().decode(u8.subarray(i + 30, i + 30 + nl));
      var start = i + 30 + nl + xl;
      if (method !== 0) throw new Error('This ZIP is compressed; use the ZIP exactly as Xpense Trak made it.');
      out[name] = u8.subarray(start, start + size);
      i = start + size;
    }
    return out;
  }

  // ---- Storage (ST-03) ----
  function storage() {
    var files = Files.usedBytes();
    var dbBytes = new Blob([JSON.stringify(Store.cache)]).size;
    var docs = Store.all('documents');
    var since = Money.addMonths(Money.todayIso(), -3);
    var recent = docs
      .filter(function (d) {
        return (d.createdAt || '') >= since;
      })
      .reduce(function (s, d) {
        return s + d.bytes;
      }, 0);
    var perYear = (recent / 3) * 12;
    function meter(label, used, cap, note) {
      var pc = used / cap;
      var cls = pc >= 0.95 ? 'bad' : pc >= 0.7 ? 'warn' : '';
      return (
        '<div class="card"><div class="grid2"><b>' +
        label +
        '</b><span style="text-align:right">' +
        fmtBytes(used) +
        ' of ' +
        fmtBytes(cap) +
        '</span></div><div class="meter ' +
        cls +
        '"><i style="width:' +
        Math.min(100, Math.max(0.5, pc * 100)).toFixed(1) +
        '%"></i></div><div class="muted small">' +
        (pc * 100).toFixed(1) +
        '% used' +
        (pc >= 0.95 ? ' · <b>Almost full</b>' : pc >= 0.85 ? ' · Over 85%' : pc >= 0.7 ? ' · Over 70%' : '') +
        (note ? ' · ' + note : '') +
        '</div></div>'
      );
    }
    XT.panel({
      title: 'Storage',
      body:
        '<p class="muted small">Supabase free plan: 1 GB of files and 500 MB of database, shared with Momentum and Milestone (which store no files and little data). Nothing upgrades or deletes itself: warnings appear at 70%, 85% and 95%.</p>' +
        meter('Original Files', files, FILE_FREE, docs.length + ' files') +
        meter('Records (Xpense Trak’s share)', dbBytes, DB_FREE, 'approximate') +
        '<div class="card"><b>Growth</b><p class="small" style="margin:6px 0 0">Last 3 months: ' +
        fmtBytes(recent) +
        ' of files, about ' +
        fmtBytes(perYear) +
        ' a year. ' +
        (perYear > 0
          ? 'At this rate the free 1 GB lasts about ' +
            Math.max(0, (FILE_FREE - files) / perYear).toFixed(1) +
            ' more years.'
          : '') +
        '</p><p class="small muted" style="margin:6px 0 0">Cost now: £0. If ever needed, Supabase Pro is $25/month (100 GB of files); you decide, nothing changes by itself.</p></div>' +
        '<div class="btns"><button class="btn" onclick="location.hash=\'#/more/backup\'">Backup Now</button></div>'
    });
  }

  // ---- Activity (audit trail) ----
  function activity() {
    var list = Store.all('audit')
      .sort(function (a, b) {
        return b.at.localeCompare(a.at);
      })
      .slice(0, 300);
    var NAMES = {
      expenses: 'Expense',
      logs: 'Log',
      entities: 'Business',
      categories: 'Category',
      merchants: 'Merchant',
      descriptions: 'Description',
      payments: 'Payment Method',
      clients: 'Client',
      vatcodes: 'VAT Rate',
      documents: 'File',
      settings: 'Settings',
      exports: 'Export'
    };
    var label = function (a) {
      var r = a.after || a.before || {};
      return a.col === 'expenses'
        ? (r.merchantName || r.description || 'Expense') + ' ' + Money.fmt(r.grossMinor, r.currency)
        : r.name || r.text || a.col;
    };
    var p = XT.panel({
      title: 'Activity',
      right: {
        label: 'CSV',
        fn: function () {
          var all = Store.all('audit').sort(function (a, b) {
            return a.at.localeCompare(b.at);
          });
          var csv = Csv.toCsv(
            ['At', 'Actor', 'Action', 'Collection', 'RecordID', 'Reason'],
            all.map(function (a) {
              return [a.at, Csv.text(a.actor), a.action, a.col, a.id, Csv.text(a.reason || '')];
            })
          );
          Exports.deliver('xpensetrak-activity-' + Money.todayIso() + '.csv', csv, 'text/csv;charset=utf-8');
        }
      },
      body:
        '<div class="list">' +
        list
          .map(function (a) {
            return (
              '<div class="row" style="cursor:default"><span class="main"><span class="t">' +
              esc((NAMES[a.col] || a.col) + ' · ' + a.action[0].toUpperCase() + a.action.slice(1)) +
              '</span><br><span class="s">' +
              esc(label(a)) +
              (a.reason ? ' · ' + esc(a.reason) : '') +
              '<br>' +
              esc(new Date(a.at).toLocaleString('en-GB')) +
              '</span></span></div>'
            );
          })
          .join('') +
        (list.length ? '' : '<div class="empty">Nothing yet.</div>') +
        '</div>'
    });
    return p;
  }
  function problems() {
    var list = AppErrors.list().reverse();
    var p = XT.panel({
      title: 'App Problems',
      right: {
        label: 'Clear',
        fn: function () {
          AppErrors.clear();
          XT.closePanel(p);
        }
      },
      body: list.length
        ? list
            .map(function (e) {
              return (
                '<div class="card small"><b>' +
                esc(e.message) +
                '</b><br><span class="muted">' +
                esc(new Date(e.at).toLocaleString('en-GB') + ' · ' + e.page + ' · ' + e.source) +
                '</span><pre class="code">' +
                esc(e.stack) +
                '</pre></div>'
              );
            })
            .join('')
        : '<div class="empty">No problems recorded.</div>'
    });
  }

  // ---- Import From XpenseTracker (S04, ST-06): map, preview, reconcile, then commit ----
  var FIELDS = [
    ['date', 'Date', /date/i],
    ['amount', 'Amount', /amount|total|gross|value|price/i],
    ['category', 'Category', /categ/i],
    ['merchant', 'Merchant', /merchant|establish|supplier|vendor|payee|shop|store/i],
    ['description', 'Description', /desc|item|title/i],
    ['payment', 'Payment', /payment|paid|method|account/i],
    ['client', 'Client / Project', /client|project|customer/i],
    ['notes', 'Notes', /note|memo|comment/i],
    ['currency', 'Currency', /curr/i],
    ['vat', 'VAT', /vat|tax/i],
    ['receipt', 'Receipt File Name', /receipt|image|photo|file|attach/i]
  ];
  function importer() {
    var st = {rows: null, head: null, map: {}, entityId: 'ent-amltd', files: {}};
    var p = XT.panel({title: 'Import', body: '<div id="im"></div>'});
    function draw() {
      var h =
        '<p class="muted small">In XpenseTracker, export your expenses as CSV (and any receipt images), save them to Files, then choose them here. Nothing is saved until you check the preview and tap Import.</p>' +
        '<label class="field"><span>CSV Export</span><input type="file" id="im-csv" accept=".csv,text/csv"></label>' +
        '<label class="field"><span>Receipt Files (optional, matched by file name)</span><input type="file" id="im-files" multiple accept="image/*,application/pdf"></label>';
      if (st.rows) {
        h +=
          '<label class="field"><span>Into</span><select id="im-ent">' +
          Store.all('entities')
            .map(function (e) {
              return (
                '<option value="' +
                esc(e.id) +
                '"' +
                (e.id === st.entityId ? ' selected' : '') +
                '>' +
                esc(e.name) +
                '</option>'
              );
            })
            .join('') +
          '</select></label><div class="card"><h3>Columns</h3>' +
          FIELDS.map(function (fd) {
            return (
              '<label class="field"><span>' +
              fd[1] +
              (fd[0] === 'date' || fd[0] === 'amount' ? ' *' : '') +
              '</span><select data-map="' +
              fd[0] +
              '"><option value="">(Not in File)</option>' +
              st.head
                .map(function (c, i) {
                  return (
                    '<option value="' +
                    i +
                    '"' +
                    (String(st.map[fd[0]]) === String(i) ? ' selected' : '') +
                    '>' +
                    esc(c) +
                    '</option>'
                  );
                })
                .join('') +
              '</select></label>'
            );
          }).join('') +
          '</div>';
        var pv = preview();
        h +=
          '<div class="card"><h3>Preview</h3><table class="t"><tr><td>Rows Ready</td><td>' +
          pv.ok.length +
          '</td></tr><tr><td>Total</td><td>' +
          Money.fmt(pv.total) +
          '</td></tr><tr><td>Months (Logs)</td><td>' +
          pv.months.length +
          '</td></tr><tr><td>Possible Duplicates (Skipped)</td><td>' +
          pv.dups.length +
          '</td></tr><tr><td>Receipts Matched</td><td>' +
          pv.matched +
          '</td></tr><tr><td>No Receipt (Flagged)</td><td>' +
          (pv.ok.length - pv.matched) +
          '</td></tr><tr><td>Rows With Problems</td><td>' +
          (pv.bad.length ? '<span class="badge bad">' + pv.bad.length + '</span>' : '0') +
          '</td></tr></table>' +
          (pv.bad.length
            ? '<p class="small msg">' +
              pv.bad
                .slice(0, 8)
                .map(function (b) {
                  return 'Row ' + b.n + ': ' + esc(b.why);
                })
                .join('<br>') +
              (pv.bad.length > 8 ? '<br>…' : '') +
              '</p>'
            : '') +
          (pv.dups.length
            ? '<p class="small muted">Duplicates: ' +
              pv.dups
                .slice(0, 5)
                .map(function (d) {
                  return esc(Money.ukDate(d.date) + ' ' + d.merchant + ' ' + Money.fmt(d.gross));
                })
                .join('; ') +
              '</p>'
            : '') +
          '<p class="small muted">Past months become archived logs; this month’s goes into the active log.</p><button class="btn primary wide" id="im-go"' +
          (pv.ok.length ? '' : ' disabled') +
          '>Import ' +
          pv.ok.length +
          ' Expenses</button><p id="im-msg" class="small muted"></p></div>';
      }
      var batches = {};
      Store.all('expenses').forEach(function (e) {
        if (e.importBatch) (batches[e.importBatch] = batches[e.importBatch] || []).push(e);
      });
      var keys = Object.keys(batches);
      if (keys.length)
        h +=
          '<div class="section-title">Earlier Imports</div><div class="list">' +
          keys
            .map(function (k) {
              var live = batches[k].filter(function (e) {
                return e.status !== 'void';
              });
              return (
                '<div class="row" style="cursor:default"><span class="main"><span class="t">' +
                esc(k.slice(0, 10)) +
                '</span><br><span class="s">' +
                live.length +
                ' of ' +
                batches[k].length +
                ' active · ' +
                Money.fmt(Money.totals(live).gross) +
                '</span></span>' +
                (live.length ? '<button class="btn" data-undo="' + esc(k) + '">Void All</button>' : '') +
                '</div>'
              );
            })
            .join('') +
          '</div>';
      XT.$('#im', p).innerHTML = h;
    }
    function cell(r, k) {
      var i = st.map[k];
      return i === undefined || i === '' ? '' : String(r[+i] || '').trim();
    }
    function preview() {
      var ok = [],
        bad = [],
        dups = [],
        seen = {},
        months = {},
        total = 0,
        matched = 0;
      var existing = {};
      Store.all('expenses').forEach(function (e) {
        if (e.status !== 'void') existing[e.date + '|' + e.grossMinor + '|' + Money.norm(e.merchantName)] = 1;
      });
      st.rows.forEach(function (r, i) {
        var date = Money.parseDate(cell(r, 'date'));
        var gross = Money.parseMinor(cell(r, 'amount'));
        if (!date) return bad.push({n: i + 2, why: 'date “' + cell(r, 'date') + '” not understood'});
        if (gross === null) return bad.push({n: i + 2, why: 'amount “' + cell(r, 'amount') + '” not understood'});
        var x = {
          n: i + 2,
          date: date,
          gross: gross,
          merchant: cell(r, 'merchant'),
          category: cell(r, 'category'),
          description: cell(r, 'description'),
          payment: cell(r, 'payment'),
          client: cell(r, 'client'),
          notes: cell(r, 'notes'),
          currency: (cell(r, 'currency') || 'GBP').toUpperCase().slice(0, 3),
          vat: cell(r, 'vat') === '' ? null : Money.parseMinor(cell(r, 'vat')),
          receipt: cell(r, 'receipt')
        };
        var key = date + '|' + gross + '|' + Money.norm(x.merchant);
        if (existing[key] || seen[key]) return dups.push(x);
        seen[key] = 1;
        if (x.receipt && st.files[x.receipt.toLowerCase()]) {
          x.file = st.files[x.receipt.toLowerCase()];
          matched++;
        }
        months[date.slice(0, 7)] = 1;
        total += x.currency === 'GBP' ? gross : 0;
        ok.push(x);
      });
      return {ok: ok, bad: bad, dups: dups, months: Object.keys(months), total: total, matched: matched};
    }
    p.addEventListener('change', function (ev) {
      var t = ev.target;
      if (t.id === 'im-csv' && t.files[0])
        return t.files[0].text().then(function (txt) {
          var rows = Csv.parse(txt);
          if (rows.length < 2) return XT.toast('That CSV has no rows.');
          st.head = rows[0];
          st.rows = rows.slice(1);
          st.map = {};
          FIELDS.forEach(function (fd) {
            var i = st.head.findIndex(function (c) {
              return (
                fd[2].test(c) &&
                !Object.keys(st.map).some(function (k) {
                  return st.map[k] === st.head.indexOf(c);
                })
              );
            });
            if (i >= 0) st.map[fd[0]] = i;
          });
          draw();
        });
      if (t.id === 'im-files') {
        Array.prototype.forEach.call(t.files, function (f) {
          // matched with or without the extension (the workbooks name receipts like Receipt_2026-05-01_30.09)
          st.files[f.name.toLowerCase()] = f;
          st.files[f.name.toLowerCase().replace(/\.[^.]+$/, '')] = f;
        });
        if (st.rows) draw();
        return;
      }
      if (t.id === 'im-ent') st.entityId = t.value;
      if (t.dataset.map) st.map[t.dataset.map] = t.value;
      draw();
    });
    XT.onTap(p, '#im-go,[data-undo]', function (b) {
      if (b.dataset.undo)
        return XT.confirmBox({
          title: 'Void This Import?',
          text: 'Every expense from this import is voided (kept, not deleted, and restorable).',
          reason: 'Reason',
          ok: 'Void All',
          danger: true
        }).then(function (why) {
          if (!why) return;
          Store.all('expenses')
            .filter(function (e) {
              return e.importBatch === b.dataset.undo && e.status !== 'void';
            })
            .forEach(function (e) {
              e.status = 'void';
              e.voidReason = why;
              Store.put('expenses', e.id, e, 'void', why);
            });
          draw();
        });
      b.disabled = true;
      Safety.snapshot('Before Import');
      commit(preview().ok, st.entityId, function (t) {
        XT.$('#im-msg', p).textContent = t;
      }).then(function (n) {
        XT.toast('Imported ' + n + ' expenses.');
        draw();
      });
    });
    draw();
  }
  function findOrMake(col, name, extra) {
    if (!name) return null;
    var n = Money.norm(name);
    var hit = Store.all(col).filter(function (r) {
      return (
        Money.norm(r.name) === n ||
        (r.aliases || []).some(function (a) {
          return Money.norm(a) === n;
        })
      );
    })[0];
    if (hit) return hit.id;
    var id = Money.uuid();
    Store.put(col, id, Object.assign({name: name, fav: false}, extra || {}), 'import');
    return id;
  }
  function commit(rows, entityId, progress) {
    var batch = new Date().toISOString();
    var thisMonth = Money.todayIso().slice(0, 7);
    var n = 0;
    return rows
      .reduce(function (pr, x, i) {
        return pr.then(function () {
          progress('Importing ' + (i + 1) + ' of ' + rows.length + '…');
          var month = x.date.slice(0, 7) + '-01';
          var logId = XT.logId(entityId, month);
          if (!Store.get('logs', logId)) {
            var l = XT.makeLog(
              entityId,
              month,
              Money.monthEnd(month),
              null,
              month.slice(0, 7) < thisMonth ? 'archived' : 'active'
            );
            if (l.status === 'archived') l.archivedAt = batch;
            Store.put('logs', logId, l, 'import');
          }
          var gross = x.gross;
          var allocs = [];
          if (x.vat !== null) {
            var vat = Math.abs(x.vat) * (gross < 0 ? -1 : 1);
            var code = ['vat-S', 'vat-R', 'vat-Z'].filter(function (c) {
              var r = XT.vatRateOn(c, x.date);
              return r !== null && Math.abs(Money.vatFromGross(gross, r).vat - vat) <= 1;
            })[0];
            allocs.push({
              codeId: code || 'vat-U',
              rateBp: code ? XT.vatRateOn(code, x.date) : null,
              method: 'inclusive',
              grossMinor: gross,
              vatMinor: vat,
              netMinor: gross - vat,
              source: 'import',
              taxPoint: x.date
            });
          }
          var ent = XT.get('entities', entityId);
          var recPct = ent && ent.vatRegistered && ent.type === 'business' ? 100 : 0;
          allocs.forEach(function (a) {
            a.recoveryPct = recPct;
            a.recoverableMinor = Money.recoverable(a.vatMinor, recPct);
          });
          var e = {
            logId: logId,
            entityId: entityId,
            status: 'confirmed',
            date: x.date,
            docType: x.file ? 'receipt' : 'none',
            merchantId: findOrMake('merchants', x.merchant, {aliases: [], defaults: {}}),
            merchantName: x.merchant,
            invoiceNumber: '',
            currency: x.currency,
            fxRate: x.currency === 'GBP' ? 1 : null,
            grossMinor: gross,
            vatMinor: allocs.length ? allocs[0].vatMinor : null,
            netMinor: allocs.length ? allocs[0].netMinor : null,
            allocations: allocs,
            recoveryPct: recPct,
            recoverableMinor: allocs.length ? allocs[0].recoverableMinor : null,
            categoryId: findOrMake('categories', x.category, {icon: '🧾', colour: '#8a94a6', order: 99}),
            paymentId: findOrMake('payments', x.payment),
            clientId: findOrMake('clients', x.client),
            description: x.description,
            notes: x.notes,
            docIds: [],
            lines: [],
            importBatch: batch,
            importRow: x.n
          };
          e.baseGrossMinor = Money.toBase(e.grossMinor, e.currency, e.fxRate);
          var id = Money.uuid();
          var attach = x.file
            ? Files.take(x.file).then(function (r) {
                Store.put('documents', r.doc.id, r.doc, 'import');
                e.docIds = [r.doc.id];
                return Files.commitDocs([r.doc.id]).catch(function () {
                  e.status = 'pending';
                  e.saveAs = 'confirmed';
                });
              })
            : Promise.resolve();
          return attach
            .catch(function (err) {
              e.notes = (e.notes ? e.notes + ' · ' : '') + 'Receipt not imported: ' + err.message;
            })
            .then(function () {
              e.evidence = e.docIds.length ? 'attached' : 'missing';
              Store.put('expenses', id, e, 'import', 'XpenseTracker row ' + x.n);
              n++;
            });
        });
      }, Promise.resolve())
      .then(function () {
        return n;
      });
  }

  window.More = {render: render, unzip: unzip, importCommit: commit};
})();
