/* Xpense Trak settings lists (spec REF-01 to REF-04, VAT-01, S05 Settings): Merchants, Categories, Descriptions,
   Payment Methods, Clients / Projects, Quick Templates, Entities (with VAT registration) and VAT Rates.
   One generic list + form, driven by SCHEMA below. Anything used by an expense is archived, never deleted, so old
   records keep their meaning; merchants can be merged after review. VAT rate changes add a new dated version. */
(function () {
  'use strict';
  var esc = XT.esc;

  function refOpts(col, none) {
    return function () {
      return [['', none || 'None']].concat(
        XT.active(col).map(function (r) {
          return [r.id, r.name];
        })
      );
    };
  }
  var MONTHS = Money.MONTHS.map(function (m, i) {
    return [String(i + 1), m];
  });

  // field types: text, select, check, colour, number, date
  var SCHEMA = {
    merchants: {
      title: ['Merchant', 'Merchants'],
      name: 'name',
      fields: [
        {k: 'name', label: 'Name', type: 'text', req: true},
        {k: 'fav', label: 'Favourite', type: 'check'},
        {k: 'address', label: 'Address', type: 'text'},
        {k: 'vatNumber', label: 'VAT Number', type: 'text'},
        {k: 'aliases', label: 'Also Known As (comma separated)', type: 'list'},
        {k: 'defaults.categoryId', label: 'Default Category', type: 'select', options: refOpts('categories')},
        {k: 'defaults.paymentId', label: 'Default Payment', type: 'select', options: refOpts('payments')},
        {k: 'defaults.clientId', label: 'Default Client', type: 'select', options: refOpts('clients')},
        {k: 'defaults.entityId', label: 'Usual Entity (suggestion only)', type: 'select', options: refOpts('entities')}
      ],
      note: 'Defaults only fill empty fields on a new expense, and never change the VAT or amounts on a receipt.'
    },
    categories: {
      title: ['Category', 'Categories'],
      name: 'name',
      ordered: true,
      fields: [
        {k: 'name', label: 'Name', type: 'text', req: true},
        {k: 'icon', label: 'Icon (an emoji)', type: 'text'},
        {k: 'colour', label: 'Colour', type: 'colour'},
        {
          k: 'parentId',
          label: 'Part of (for a subcategory)',
          type: 'select',
          options: refOpts('categories', 'Top Level')
        },
        {k: 'fav', label: 'Favourite', type: 'check'}
      ]
    },
    descriptions: {
      title: ['Description', 'Descriptions'],
      name: 'text',
      fields: [
        {k: 'text', label: 'Description', type: 'text', req: true},
        {
          k: 'categoryId',
          label: 'Category (blank = any)',
          type: 'select',
          options: refOpts('categories', 'Any Category')
        },
        {k: 'fav', label: 'Favourite', type: 'check'}
      ]
    },
    payments: {
      title: ['Payment Method', 'Payment Methods'],
      name: 'name',
      ordered: true,
      fields: [
        {k: 'name', label: 'Name', type: 'text', req: true},
        {k: 'fav', label: 'Favourite', type: 'check'}
      ]
    },
    clients: {
      title: ['Client / Project', 'Clients & Projects'],
      name: 'name',
      fields: [
        {k: 'name', label: 'Name', type: 'text', req: true},
        {k: 'fav', label: 'Favourite', type: 'check'}
      ]
    },
    templates: {
      title: ['Quick Template', 'Quick Templates'],
      name: 'name',
      fields: [
        {k: 'name', label: 'Template Name', type: 'text', req: true},
        {k: 'merchantId', label: 'Merchant', type: 'select', options: refOpts('merchants')},
        {k: 'description', label: 'Description', type: 'text'},
        {k: 'categoryId', label: 'Category', type: 'select', options: refOpts('categories')},
        {k: 'paymentId', label: 'Payment', type: 'select', options: refOpts('payments')},
        {k: 'clientId', label: 'Client', type: 'select', options: refOpts('clients')},
        {k: 'vatCodeId', label: 'VAT Rate (a suggestion)', type: 'select', options: refOpts('vatcodes', 'None')}
      ],
      note: 'A template fills in who, what and how. It never sets a date, an amount or a receipt, and never posts anything by itself.'
    },
    entities: {
      title: ['Entity', 'Businesses & Personal'],
      name: 'name',
      fields: [
        {k: 'name', label: 'Name', type: 'text', req: true},
        {
          k: 'type',
          label: 'Type',
          type: 'select',
          options: function () {
            return [
              ['business', 'Business'],
              ['personal', 'Personal']
            ];
          }
        },
        {k: 'vatRegistered', label: 'VAT Registered', type: 'check'},
        {k: 'vatNumber', label: 'VAT Number', type: 'text'},
        {k: 'vatRegisteredFrom', label: 'VAT Registered From (optional)', type: 'date'},
        {
          k: 'fyStartMonth',
          label: 'Financial Year Starts',
          type: 'select',
          options: function () {
            return MONTHS;
          },
          num: true
        },
        {
          k: 'currency',
          label: 'Reporting Currency',
          type: 'select',
          options: function () {
            return [['GBP', 'GBP']];
          }
        },
        {
          k: 'defaults.vatCodeId',
          label: 'Default VAT Rate',
          type: 'select',
          options: refOpts('vatcodes', 'Standard (20%)')
        },
        {k: 'defaults.paymentId', label: 'Default Payment Method', type: 'select', options: refOpts('payments')},
        {k: 'defaults.clientId', label: 'Default Client / Project', type: 'select', options: refOpts('clients')},
        {k: 'defaults.categoryId', label: 'Default Category', type: 'select', options: refOpts('categories')},
        {k: 'monthlyLogs', label: 'Make a Log Each Month', type: 'check'},
        {k: 'active', label: 'Active', type: 'check'}
      ],
      note: 'Defaults fill in each new expense for this business; you can change them on any expense. VAT is only reclaimable for a VAT-registered business, from its registration date.',
      noArchive: true
    }
  };

  function getPath(o, k) {
    return k.split('.').reduce(function (a, p) {
      return a ? a[p] : undefined;
    }, o);
  }
  function setPath(o, k, v) {
    var ps = k.split('.'),
      last = ps.pop();
    var t = ps.reduce(function (a, p) {
      return (a[p] = a[p] || {});
    }, o);
    t[last] = v;
  }
  function inUse(col, id) {
    var key = {
      merchants: 'merchantId',
      categories: 'categoryId',
      payments: 'paymentId',
      clients: 'clientId',
      entities: 'entityId'
    }[col];
    if (!key) return 0;
    return Store.all('expenses').filter(function (e) {
      return e[key] === id;
    }).length;
  }

  // ---- list ----
  function manage(col) {
    var sc = SCHEMA[col];
    var showArchived = false;
    var p = XT.panel({
      title: sc.title[1],
      right: {
        label: 'Add',
        fn: function () {
          edit(col, null, draw);
        }
      },
      body: '<div id="mg"></div>'
    });
    function draw() {
      var all = Store.all(col);
      var act = all
        .filter(function (r) {
          return !r.archived;
        })
        .sort(function (a, b) {
          if (sc.ordered) return (a.order || 0) - (b.order || 0);
          return (
            (b.fav ? 1 : 0) - (a.fav ? 1 : 0) ||
            (a.favOrder || 0) - (b.favOrder || 0) ||
            String(a[sc.name]).localeCompare(String(b[sc.name]))
          );
        });
      var arch = all.filter(function (r) {
        return r.archived;
      });
      var h = sc.note ? '<p class="muted small">' + esc(sc.note) + '</p>' : '';
      h += '<div class="list">';
      h += act
        .map(function (r, i) {
          var canMove = sc.ordered || r.fav;
          return (
            '<div class="row" data-id="' +
            esc(r.id) +
            '">' +
            (col === 'categories'
              ? '<span class="ico" style="background:' +
                esc(r.colour || '#888') +
                '33">' +
                esc(r.icon || '•') +
                '</span>'
              : '') +
            '<span class="main"><span class="t">' +
            (r.parentId ? '↳ ' : '') +
            esc(r[sc.name]) +
            (r.fav ? ' ★' : '') +
            '</span>' +
            (col === 'entities'
              ? '<br><span class="s">' +
                (r.type === 'personal' ? 'Personal' : 'Business') +
                (r.vatRegistered ? ' · VAT Registered' : ' · Not VAT Registered') +
                (r.active ? '' : ' · Inactive') +
                '</span>'
              : '') +
            '</span>' +
            (canMove
              ? '<button class="icon-btn" data-up="' +
                i +
                '" aria-label="Move Up">↑</button><button class="icon-btn" data-down="' +
                i +
                '" aria-label="Move Down">↓</button>'
              : '<span class="chev">›</span>') +
            '</div>'
          );
        })
        .join('');
      if (!act.length) h += '<div class="empty">None yet. Tap Add.</div>';
      h += '</div>';
      if (arch.length)
        h +=
          '<button class="btn wide" data-arch="1">' +
          (showArchived ? 'Hide' : 'Show') +
          ' Archived (' +
          arch.length +
          ')</button>' +
          (showArchived
            ? '<div class="list" style="margin-top:10px">' +
              arch
                .map(function (r) {
                  return (
                    '<div class="row" data-id="' +
                    esc(r.id) +
                    '" style="opacity:.6"><span class="main t">' +
                    esc(r[sc.name]) +
                    '</span><span class="chev">›</span></div>'
                  );
                })
                .join('') +
              '</div>'
            : '');
      if (col !== 'entities')
        h += '<button class="btn wide" data-paste="1" style="margin-top:10px">Paste a List</button>';
      XT.$('#mg', p).innerHTML = h;
      p._act = act;
    }
    XT.onTap(p, '#mg .row, #mg [data-up], #mg [data-down], #mg [data-arch], #mg [data-paste]', function (el, ev) {
      if (el.dataset.paste) return pasteList(col, draw);
      if (el.dataset.arch) {
        showArchived = !showArchived;
        return draw();
      }
      if (el.dataset.up || el.dataset.down) {
        ev.stopPropagation();
        return reorder(col, p._act, +(el.dataset.up || el.dataset.down), el.dataset.up ? -1 : 1, draw);
      }
      if (ev.target.closest('.icon-btn')) return;
      edit(col, el.dataset.id, draw);
    });
    draw();
  }
  // Paste a List: one name per line; names already there (ignoring case and punctuation) are skipped
  function pasteList(col, after) {
    var sc = SCHEMA[col];
    var p = XT.panel({
      title: 'Paste ' + sc.title[1],
      right: {label: 'Add', fn: add},
      body: '<p class="muted small">One per line. Any already in the list are skipped.</p><textarea id="pl-text" rows="12" style="min-height:240px"></textarea>'
    });
    function add() {
      var have = {},
        n = 0;
      Store.all(col).forEach(function (r) {
        have[Money.norm(r[sc.name])] = 1;
      });
      XT.$('#pl-text', p)
        .value.split(/\r?\n/)
        .map(function (t) {
          return t.trim();
        })
        .filter(Boolean)
        .forEach(function (name) {
          var k = Money.norm(name);
          if (!k || have[k]) return;
          have[k] = 1;
          var rec = {fav: false};
          rec[sc.name] = name.slice(0, 120);
          if (col === 'merchants') {
            rec.aliases = [];
            rec.defaults = {};
          }
          if (col === 'categories') {
            rec.icon = '🧾';
            rec.colour = '#8a94a6';
            rec.order = Store.all('categories').length;
          }
          Store.put(col, Money.uuid(), rec, 'create', 'Pasted list');
          n++;
        });
      XT.closePanel(p);
      XT.toast('Added ' + n + '.');
      after();
    }
  }

  // Reorder: categories and payments by `order`; favourites by `favOrder` (the order shown in Favourites)
  function reorder(col, list, i, dir, after) {
    var sc = SCHEMA[col],
      j = i + dir;
    if (j < 0 || j >= list.length) return;
    var key = sc.ordered ? 'order' : 'favOrder';
    if (!sc.ordered && !list[j].fav) return;
    list.forEach(function (r, n) {
      r[key] = n;
    });
    var a = list[i],
      b = list[j];
    var t = a[key];
    a[key] = b[key];
    b[key] = t;
    list.forEach(function (r) {
      Store.put(col, r.id, r, null);
    });
    after();
  }

  // ---- form ----
  function edit(col, id, after) {
    var sc = SCHEMA[col];
    var r = id
      ? Store.get(col, id)
      : {
          fav: false,
          active: true,
          monthlyLogs: true,
          type: 'business',
          fyStartMonth: 4,
          currency: 'GBP',
          aliases: [],
          defaults: {}
        };
    var h = sc.fields
      .map(function (fd) {
        var v = getPath(r, fd.k);
        var idA = 'fd-' + fd.k.replace('.', '-');
        if (fd.type === 'check')
          return (
            '<label class="check"><input type="checkbox" id="' +
            idA +
            '"' +
            (v ? ' checked' : '') +
            '> ' +
            esc(fd.label) +
            '</label>'
          );
        if (fd.type === 'select')
          return (
            '<label class="field"><span>' +
            esc(fd.label) +
            '</span><select id="' +
            idA +
            '">' +
            fd
              .options()
              .filter(function (o) {
                return !(col === 'categories' && o[0] === id);
              })
              .map(function (o) {
                return (
                  '<option value="' +
                  esc(o[0]) +
                  '"' +
                  (String(v === undefined || v === null ? '' : v) === String(o[0]) ? ' selected' : '') +
                  '>' +
                  esc(o[1]) +
                  '</option>'
                );
              })
              .join('') +
            '</select></label>'
          );
        var type = fd.type === 'colour' ? 'color' : fd.type === 'date' ? 'date' : 'text';
        var val =
          fd.type === 'list'
            ? (v || []).join(', ')
            : v === undefined || v === null
              ? fd.type === 'colour'
                ? '#8a94a6'
                : ''
              : v;
        return (
          '<label class="field"><span>' +
          esc(fd.label) +
          '</span><input type="' +
          type +
          '" id="' +
          idA +
          '" value="' +
          esc(val) +
          '" autocomplete="off"></label>'
        );
      })
      .join('');
    if (id) {
      var n = inUse(col, id);
      h +=
        '<p class="muted small">' +
        (n ? 'Used by ' + n + ' expense' + (n === 1 ? '' : 's') + '.' : 'Not used by any expense.') +
        '</p>';
      h += '<div class="list">';
      if (col === 'merchants' && !r.archived)
        h +=
          '<button class="row" data-merge="1"><span class="main t">Merge Into Another Merchant…</span><span class="chev">›</span></button>';
      if (!sc.noArchive)
        h +=
          '<button class="row" data-archive="1"><span class="main t">' +
          (r.archived ? 'Restore' : 'Archive') +
          '</span></button>';
      if (!n && !sc.noArchive)
        h += '<button class="row" data-delete="1"><span class="main t" style="color:var(--bad)">Delete</span></button>';
      h += '</div>';
    }
    var p = XT.panel({
      title: (id ? 'Edit ' : 'New ') + sc.title[0],
      right: {label: 'Save', fn: save},
      body: h
    });
    function save() {
      var out = id ? Store.get(col, id) : r;
      var bad = false;
      sc.fields.forEach(function (fd) {
        var el = XT.$('#fd-' + fd.k.replace('.', '-'), p);
        var v =
          fd.type === 'check'
            ? el.checked
            : fd.type === 'list'
              ? el.value
                  .split(',')
                  .map(function (s) {
                    return s.trim();
                  })
                  .filter(Boolean)
              : el.value.trim();
        if (fd.num) v = +v;
        if (fd.type === 'select' && v === '') v = null;
        if (fd.req && !v) bad = true;
        setPath(out, fd.k, v);
      });
      if (bad) return XT.toast('Please fill in the name.');
      if (col === 'merchants') {
        var nn = Money.norm(out.name);
        var dupe = Store.all('merchants').filter(function (m) {
          return m.id !== id && !m.archived && Money.norm(m.name) === nn;
        })[0];
        if (dupe && !confirm2) {
          confirm2 = true;
          return XT.toast(dupe.name + ' already exists. Merge them, or tap Save again to keep both.');
        }
      }
      Store.put(col, id || Money.uuid(), out);
      XT.closePanel(p);
      after();
    }
    var confirm2 = false;
    XT.onTap(p, '[data-merge],[data-archive],[data-delete]', function (b) {
      if (b.dataset.archive) {
        var cur = Store.get(col, id);
        cur.archived = !cur.archived;
        Store.put(col, id, cur, cur.archived ? 'archive' : 'restore');
        XT.closePanel(p);
        after();
        if (cur.archived)
          XT.toast('Archived ' + (cur[sc.name] || '') + '.', function () {
            var back = Store.get(col, id);
            back.archived = false;
            Store.put(col, id, back, 'restore', 'Undo');
            after();
          });
        return;
      }
      if (b.dataset.delete)
        return XT.confirmBox({
          title: 'Delete?',
          text: 'It isn’t used by any expense, so nothing else changes.',
          ok: 'Delete',
          danger: true
        }).then(function (y) {
          if (!y) return;
          Store.put(col, id, null, 'delete');
          XT.closePanel(p);
          after();
        });
      if (b.dataset.merge)
        merge(id, function () {
          XT.closePanel(p);
          after();
        });
    });
  }

  // Merge merchant `id` into another: its expenses point to the target (names on records kept), its name becomes
  // an alias of the target, and it's archived with a note of where it went.
  function merge(id, after) {
    var src = Store.get('merchants', id);
    Pickers.choose(
      'Merge ' + src.name + ' Into',
      XT.active('merchants')
        .filter(function (m) {
          return m.id !== id;
        })
        .map(function (m) {
          return {id: m.id, name: m.name, sub: inUse('merchants', m.id) + ' expenses'};
        }),
      null,
      function (it) {
        var n = inUse('merchants', id);
        XT.confirmBox({
          title: 'Merge Merchants?',
          text:
            n +
            ' expense' +
            (n === 1 ? '' : 's') +
            ' will point to <b>' +
            esc(it.name) +
            '</b>. ' +
            esc(src.name) +
            ' becomes one of its names and is archived. The names on past expenses stay as they were.',
          ok: 'Merge'
        }).then(function (y) {
          if (!y) return;
          var dst = Store.get('merchants', it.id);
          dst.aliases = (dst.aliases || []).concat([src.name], src.aliases || []).filter(function (a, i, arr) {
            return arr.indexOf(a) === i && Money.norm(a) !== Money.norm(dst.name);
          });
          Store.put('merchants', dst.id, dst, 'edit', 'Merged ' + src.name);
          Store.all('expenses')
            .filter(function (e) {
              return e.merchantId === id;
            })
            .forEach(function (e) {
              e.merchantId = dst.id;
              Store.put('expenses', e.id, e, 'edit', 'Merchant merged into ' + dst.name);
            });
          src.archived = true;
          src.mergedInto = dst.id;
          Store.put('merchants', id, src, 'archive', 'Merged into ' + dst.name);
          XT.toast('Merged into ' + dst.name + '.');
          after();
        });
      },
      'No other merchants.'
    );
  }

  // ---- VAT rates (VAT-01): new dated versions, never overwritten, no overlaps ----
  function vatRates() {
    var p = XT.panel({
      title: 'VAT Rates',
      right: {label: 'Add', fn: addCode},
      body: '<div id="vr"></div>'
    });
    function draw() {
      var codes = Store.all('vatcodes').sort(function (a, b) {
        return (a.order || 0) - (b.order || 0);
      });
      XT.$('#vr', p).innerHTML =
        '<p class="muted small">UK rates from gov.uk/vat-rates. A rate change is added as a new version from a date; expenses keep the rate they were recorded with.</p><div class="list">' +
        codes
          .map(function (c) {
            var vs = (c.versions || []).slice().sort(function (a, b) {
              return b.from.localeCompare(a.from);
            });
            return (
              '<button class="row" data-id="' +
              esc(c.id) +
              '"' +
              (c.active ? '' : ' style="opacity:.6"') +
              '><span class="main"><span class="t">' +
              esc(c.code + ' · ' + c.name) +
              (c.active ? '' : ' (Archived)') +
              '</span><br><span class="s">' +
              (c.rated
                ? vs
                    .map(function (v) {
                      return (
                        v.rateBp / 100 + '% from ' + Money.ukDate(v.from) + (v.to ? ' to ' + Money.ukDate(v.to) : '')
                      );
                    })
                    .join('; ')
                : 'No rate (VAT is 0 or unknown)') +
              '</span></span><span class="chev">›</span></button>'
            );
          })
          .join('') +
        '</div>';
    }
    function addCode() {
      XT.confirmBox({
        title: 'New VAT Code',
        text: 'A short code and name, e.g. “X · Custom 12.5%”. You add its rate next.',
        reason: 'Name',
        ok: 'Next'
      }).then(function (name) {
        if (!name) return;
        var id = 'vat-' + Money.uuid().slice(0, 8);
        Store.put('vatcodes', id, {
          code: name.slice(0, 3).toUpperCase(),
          name: name,
          rated: true,
          versions: [],
          active: true,
          order: 50
        });
        draw();
        editCode(id);
      });
    }
    function editCode(id) {
      var c = Store.get('vatcodes', id);
      var q = XT.panel({
        title: c.name,
        body:
          (c.rated
            ? '<div class="card"><h3>Add a Rate Version</h3><div class="grid2"><label class="field"><span>Rate %</span><input id="vv-rate" inputmode="decimal"></label><label class="field"><span>From</span><input type="date" id="vv-from" value="' +
              Money.todayIso() +
              '"></label></div><button class="btn primary wide" id="vv-add">Add Version</button></div>'
            : '') +
          '<button class="btn wide" id="vv-arch">' +
          (c.active ? 'Archive This Code' : 'Restore This Code') +
          '</button><p class="muted small">Archived codes stay on the expenses that use them.</p>'
      });
      XT.onTap(q, '#vv-add,#vv-arch', function (b) {
        var cur = Store.get('vatcodes', id);
        if (b.id === 'vv-arch') {
          cur.active = !cur.active;
          Store.put('vatcodes', id, cur, cur.active ? 'restore' : 'archive');
          XT.closePanel(q);
          return draw();
        }
        var bp = Money.parseRateBp(XT.$('#vv-rate', q).value),
          from = XT.$('#vv-from', q).value;
        if (bp === null || !from) return XT.toast('Enter a rate (0–100) and a start date.');
        var vs = cur.versions || [];
        if (
          vs.some(function (v) {
            return v.from >= from;
          })
        )
          return XT.toast('A version already starts on or after that date. Versions can’t overlap.');
        var dayBefore = Money.iso(new Date(Date.parse(from + 'T12:00') - 864e5));
        vs.forEach(function (v) {
          if (!v.to || v.to >= from) v.to = dayBefore;
        });
        vs.push({rateBp: bp, from: from, to: null});
        cur.versions = vs;
        Store.put('vatcodes', id, cur, 'edit', 'New rate version');
        XT.closePanel(q);
        draw();
      });
    }
    XT.onTap(p, '#vr .row', function (b) {
      editCode(b.dataset.id);
    });
    draw();
  }

  window.Settings = {manage: manage, vatRates: vatRates, SCHEMA: SCHEMA, merge: merge, inUse: inUse};
})();
