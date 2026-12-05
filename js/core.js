/* Xpense Trak shared helpers: building the page safely, pop-ups (confirm, toast), full-screen panels, the router,
   look-ups by id, the starting lists (seed) and the monthly roll-over of logs (spec LOG-01). */
(function () {
  'use strict';

  // ---- page helpers ----
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c];
    });
  }
  function $(sel, el) {
    return (el || document).querySelector(sel);
  }
  function $$(sel, el) {
    return Array.prototype.slice.call((el || document).querySelectorAll(sel));
  }
  // Swap a view container for an empty copy, so a re-render never stacks up old tap handlers
  function fresh(el) {
    var n = document.createElement(el.tagName);
    n.className = el.className;
    if (el.id) n.id = el.id;
    el.replaceWith(n);
    return n;
  }
  // Run fn when anything matching sel inside el is tapped
  function onTap(el, sel, fn) {
    el.addEventListener('click', function (ev) {
      var t = ev.target.closest(sel);
      if (t && el.contains(t)) fn(t, ev);
    });
  }

  // ---- folding sections: tap a card's heading, a group's heading or a section title to fold it away ----
  // Remembered on this device by its heading. Applied after each screen is drawn (applyFolds).
  var FOLD_KEY = 'xpense-folds';
  function folds() {
    try {
      return JSON.parse(localStorage.getItem(FOLD_KEY) || '{}');
    } catch (e) {
      return {};
    }
  }
  function foldTarget(head) {
    if (head.matches('.card > h3')) return head.parentElement;
    if (head.matches('.group-head')) return head.parentElement;
    if (head.matches('.section-title') && head.nextElementSibling && head.nextElementSibling.matches('.list'))
      return head.nextElementSibling;
    return null;
  }
  function foldName(head) {
    // a group's heading is "label  £total": only the label names it
    var label = head.matches('.group-head') && head.firstElementChild ? head.firstElementChild : head;
    return (location.hash.split('/')[1] || 'logs') + ':' + label.textContent.trim();
  }
  function applyFolds(root) {
    var f = folds();
    $$('.card > h3, .group-head, .section-title', root).forEach(function (h) {
      var t = foldTarget(h);
      if (!t) return;
      h.classList.add('foldable');
      var on = !!f[foldName(h)];
      t.classList.toggle('folded', on);
      h.classList.toggle('is-folded', on);
    });
  }
  document.addEventListener('click', function (ev) {
    var h = ev.target.closest('.foldable');
    if (!h || ev.target.closest('button,a,input,select')) return;
    var t = foldTarget(h);
    if (!t) return;
    var on = !t.classList.contains('folded');
    t.classList.toggle('folded', on);
    h.classList.toggle('is-folded', on);
    var f = folds();
    if (on) f[foldName(h)] = 1;
    else delete f[foldName(h)];
    try {
      localStorage.setItem(FOLD_KEY, JSON.stringify(f));
    } catch (e) {}
  });

  // ---- line icons: simple strokes in the text colour (no emoji in the app's own controls) ----
  var ICONS = {
    logs: '<path d="M4 7h16M4 12h16M4 17h10"/><rect x="2.5" y="3.5" width="19" height="17" rx="3"/>',
    ask: '<path d="M4 5.5h16a1.5 1.5 0 0 1 1.5 1.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 3.5V17.5H4A1.5 1.5 0 0 1 2.5 16V7A1.5 1.5 0 0 1 4 5.5z"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    camera:
      '<path d="M3 8.5A1.5 1.5 0 0 1 4.5 7h3l1.5-2.5h6L16.5 7h3A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/><circle cx="12" cy="13.5" r="3.5"/>',
    image:
      '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.8"/><path d="M21 16l-5-5-9 9"/>',
    file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
    spark: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'
  };
  function icon(name) {
    return '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }

  // ---- toast: a short message at the bottom, optionally with an action ----
  var toastTimer;
  function toast(msg, action, label) {
    var el = $('#toast');
    el.innerHTML =
      '<span>' + esc(msg) + '</span>' + (action ? '<button type="button">' + esc(label || 'Undo') + '</button>' : '');
    el.hidden = false;
    if (action)
      $('button', el).onclick = function () {
        el.hidden = true;
        action();
      };
    clearTimeout(toastTimer);
    toastTimer = setTimeout(
      function () {
        el.hidden = true;
      },
      action ? 6000 : 3000
    );
  }

  // ---- confirm: resolves true / the typed reason, or false ----
  // opts: {title, text, ok, danger, reason: 'Reason label' (requires text), value (its starting text), cancel}
  function confirmBox(opts) {
    return new Promise(function (res) {
      var bg = document.createElement('div');
      bg.className = 'dialog-bg';
      bg.innerHTML =
        '<div class="dialog" role="alertdialog" aria-modal="true"><h3>' +
        esc(opts.title || 'Are You Sure?') +
        '</h3>' +
        (opts.text ? '<div class="dialog-text">' + opts.text + '</div>' : '') +
        (opts.reason
          ? '<label class="field"><span>' +
            esc(opts.reason) +
            '</span><input id="dlg-reason" autocomplete="off" value="' +
            esc(opts.value || '') +
            '"></label>'
          : '') +
        '<div class="dialog-btns">' +
        (opts.cancel === false
          ? ''
          : '<button type="button" class="btn ghost" data-v="0">' + esc(opts.cancel || 'Cancel') + '</button>') +
        '<button type="button" class="btn ' +
        (opts.danger ? 'danger' : 'primary') +
        '" data-v="1">' +
        esc(opts.ok || 'OK') +
        '</button></div></div>';
      document.body.appendChild(bg);
      var inp = $('#dlg-reason', bg);
      if (inp)
        setTimeout(function () {
          inp.focus();
        }, 50);
      onTap(bg, 'button', function (b) {
        if (b.dataset.v === '1' && inp && !inp.value.trim()) {
          inp.classList.add('bad');
          inp.focus();
          return;
        }
        bg.remove();
        res(b.dataset.v === '1' ? (inp ? inp.value.trim() : true) : false);
      });
    });
  }

  // ---- action sheet: a short list of choices from the bottom; resolves the chosen value, or null ----
  function actionSheet(title, options, note) {
    return new Promise(function (res) {
      var bg = document.createElement('div');
      bg.className = 'dialog-bg sheet-bg';
      bg.innerHTML =
        '<div class="dialog sheet" role="dialog" aria-modal="true"><h3>' +
        esc(title) +
        '</h3>' +
        options
          .map(function (o, i) {
            return (
              '<button type="button" class="btn wide" data-i="' +
              i +
              '">' +
              (o.icon ? icon(o.icon) + ' ' : '') +
              esc(o.label) +
              '</button>'
            );
          })
          .join('') +
        (note ? '<p class="muted small">' + esc(note) + '</p>' : '') +
        '<button type="button" class="btn ghost wide" data-i="-1">Cancel</button></div>';
      document.body.appendChild(bg);
      bg.addEventListener('click', function (ev) {
        var b = ev.target.closest('[data-i]');
        if (!b && ev.target !== bg) return;
        bg.remove();
        res(b && b.dataset.i !== '-1' ? options[+b.dataset.i].value : null);
      });
    });
  }

  // ---- full-screen panels (selectors, editors) stacked over the current screen ----
  var stack = [];
  // opts: {title, body (html), right: {label, fn}, onBack, cls}; returns the panel element
  function panel(opts) {
    var p = document.createElement('section');
    p.className = 'panel ' + (opts.cls || '');
    p.setAttribute('role', 'dialog');
    p.innerHTML =
      '<header class="bar"><button type="button" class="bar-btn back">‹ ' +
      esc(opts.back || 'Back') +
      '</button><h2>' +
      esc(opts.title) +
      '</h2>' +
      (opts.right
        ? '<button type="button" class="bar-btn right">' + esc(opts.right.label) + '</button>'
        : '<span class="bar-btn"></span>') +
      '</header><div class="panel-body">' +
      (opts.body || '') +
      '</div>';
    document.body.appendChild(p);
    stack.push(p);
    document.body.classList.add('has-panel');
    $('.back', p).onclick = function () {
      if (opts.onBack && opts.onBack() === false) return;
      closePanel(p);
    };
    if (opts.right)
      $('.right', p).onclick = function () {
        opts.right.fn(p);
      };
    requestAnimationFrame(function () {
      p.classList.add('in');
    });
    return p;
  }
  function closePanel(p) {
    p = p || stack[stack.length - 1];
    if (!p) return;
    stack.splice(stack.indexOf(p), 1);
    p.remove();
    if (!stack.length) document.body.classList.remove('has-panel');
  }
  function closeAllPanels() {
    while (stack.length) closePanel();
  }

  // ---- look-ups ----
  function get(col, id) {
    return id ? Store.get(col, id) : null;
  }
  function nameOf(col, id, none) {
    var r = get(col, id);
    return r ? r.name : none === undefined ? '' : none;
  }
  function active(col) {
    return Store.all(col)
      .filter(function (r) {
        return !r.archived;
      })
      .sort(function (a, b) {
        return (a.order || 0) - (b.order || 0) || String(a.name).localeCompare(String(b.name));
      });
  }
  function catIcon(id) {
    var c = get('categories', id);
    return c ? c.icon || '•' : '🧾';
  }
  // A category's badge: its initials in its colour on a soft tint (clean, no emoji)
  function catBadge(id) {
    var c = get('categories', id);
    var name = c ? c.name : 'Uncategorised';
    var ini = name
      .split(/[\s&/-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map(function (w) {
        return w.charAt(0).toUpperCase();
      })
      .join('');
    var col = (c && c.colour) || '#8a94a6';
    return '<span class="ico cat" style="color:' + esc(col) + ';background:' + esc(col) + '22">' + esc(ini) + '</span>';
  }
  function catColour(id) {
    var c = get('categories', id);
    return (c && c.colour) || '#8a94a6';
  }
  function logsActive() {
    return Store.all('logs').filter(function (l) {
      return l.status === 'active';
    });
  }
  function logExpenses(logId, withVoid) {
    return Store.all('expenses').filter(function (e) {
      return e.logId === logId && (withVoid || e.status !== 'void');
    });
  }
  function logTotal(logId) {
    return Money.totals(logExpenses(logId)).gross;
  }

  // ---- what a brand-new account starts with (stable ids, so two devices seeding at once agree) ----
  // the categories Pravin uses (from his XpenseTracker list), in his order
  var CATS = [
    ['airfare', 'Airfare', '✈️', '#5b8def'],
    ['bicycle-costs', 'Bicycle Costs', '🚲', '#57b85a'],
    ['books', 'Books', '📚', '#d4a72c'],
    ['breakfast', 'Breakfast', '🥐', '#e8a33a'],
    ['bus', 'Bus', '🚌', '#e85d5d'],
    ['business-meal', 'Business Meal', '🍽️', '#e0566b'],
    ['car-rental', 'Car Rental', '🚗', '#4c9ee8'],
    ['charity', 'Charity', '🎗️', '#e85d9c'],
    ['clothing', 'Clothing', '👔', '#6c7ae0'],
    ['coffee', 'Coffee', '☕', '#a0703f'],
    ['dinner', 'Dinner', '🍲', '#d9653b'],
    ['drinks', 'Drinks', '🍷', '#b0416b'],
    ['gifts', 'Gifts', '🎁', '#c46ad6'],
    ['incidentals', 'Incidentals', '🧾', '#8a94a6'],
    ['insurance', 'Insurance', '🛡️', '#3f7fb0'],
    ['internet-charges', 'Internet Charges', '🌐', '#36b37e'],
    ['legal', 'Legal', '⚖️', '#b07c3f'],
    ['lodging', 'Lodging', '🏨', '#9b6ee8'],
    ['lunch', 'Lunch', '🥪', '#e8833a'],
    ['medical', 'Medical', '🩺', '#e05656'],
    ['motor-repairs', 'Motor Repairs', '🔧', '#7c8db0'],
    ['office-refurbishment', 'Office Refurbishment', '🛠️', '#c98b5b'],
    ['office-supplies', 'Office Supplies', '📎', '#3fb6a8'],
    ['other', 'Other', '📦', '#8a94a6'],
    ['parking', 'Parking', '🅿️', '#5b7fbf'],
    ['postage', 'Postage', '✉️', '#a3a3a3'],
    ['subsistence', 'Subsistence', '🍴', '#d4704f'],
    ['telephone', 'Telephone', '📱', '#36a3b3'],
    ['taxi', 'Taxi', '🚕', '#e3b505'],
    ['train', 'Train', '🚆', '#5b8def']
  ];
  var PAYS = ['Business Debit Card', 'Business Credit Card', 'Cash', 'Bank Transfer'];
  // VAT-01 reference codes; rates are effective-dated versions
  var VATS = [
    ['S', 'Standard', 2000],
    ['R', 'Reduced', 500],
    ['Z', 'Zero-Rated', 0],
    ['E', 'Exempt', null],
    ['O', 'Outside Scope', null],
    ['N', 'No VAT Charged', null],
    ['U', 'Unknown', null]
  ];
  function seed() {
    var today = Money.todayIso();
    Store.put(
      'entities',
      'ent-amltd',
      {
        name: 'AM Ltd',
        type: 'business',
        vatRegistered: true,
        vatNumber: '',
        currency: 'GBP',
        fyStartMonth: 4,
        monthlyLogs: true,
        active: true
      },
      'create'
    );
    CATS.forEach(function (c, i) {
      Store.put(
        'categories',
        'cat-' + c[0],
        {name: c[1], icon: c[2], colour: c[3], order: i, parentId: null},
        'create'
      );
    });
    PAYS.forEach(function (p, i) {
      Store.put('payments', 'pay-' + i, {name: p, order: i, fav: i < 3}, 'create');
    });
    VATS.forEach(function (v, i) {
      Store.put(
        'vatcodes',
        'vat-' + v[0],
        {
          code: v[0],
          name: v[1],
          order: i,
          rated: v[2] !== null,
          versions: v[2] === null ? [] : [{rateBp: v[2], from: '2011-01-04', to: null}],
          active: true
        },
        'create'
      );
    });
    Store.put(
      'settings',
      'owner',
      {maxFileMB: 20, ocrConsent: false, ocrDailyCap: 10, logSort: 'date', lastLogId: null, seededAt: today},
      'create'
    );
  }

  // The rate a VAT code had on a date (spec VAT-01: effective-dated, never overwritten)
  function vatRateOn(codeId, date) {
    var c = get('vatcodes', codeId);
    if (!c || !c.rated) return null;
    var v = (c.versions || []).filter(function (x) {
      return x.from <= date && (!x.to || x.to >= date);
    })[0];
    return v ? v.rateBp : null;
  }

  // ---- logs: default names and the monthly roll-over ----
  function logId(entityId, month) {
    return 'log-' + entityId + '-' + month.slice(0, 7);
  }
  function makeLog(entityId, start, end, name, status) {
    var e = get('entities', entityId);
    var l = {
      name: name || (e ? e.name : 'Expenses') + ' - ' + Money.monthLabel(start),
      entityId: entityId,
      group: e && e.type === 'personal' ? 'Personal' : 'Business',
      start: start,
      end: end,
      currency: (e && e.currency) || 'GBP',
      status: status || 'active'
    };
    return l;
  }
  // On first launch in a new month: one log per monthly entity (idempotent by id). Never archives anything itself.
  function rollover() {
    var month = Money.monthStart(Money.todayIso()),
      made = [];
    Store.all('entities').forEach(function (e) {
      if (!e.active || !e.monthlyLogs) return;
      var id = logId(e.id, month);
      if (Store.get('logs', id)) return;
      Store.put('logs', id, makeLog(e.id, month, Money.monthEnd(month)), 'create', 'Monthly roll-over');
      made.push(id);
    });
    return made;
  }
  // Active logs from earlier months that are ready to be closed
  function closable() {
    var month = Money.monthStart(Money.todayIso());
    return logsActive().filter(function (l) {
      return l.end < month;
    });
  }

  // ---- routing: #/logs, #/archive, #/log/<id>, #/analytics, #/more ----
  function go(hash) {
    if (location.hash === hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
    else location.hash = hash;
  }

  window.XT = {
    esc: esc,
    $: $,
    $$: $$,
    fresh: fresh,
    icon: icon,
    applyFolds: applyFolds,
    onTap: onTap,
    toast: toast,
    confirmBox: confirmBox,
    actionSheet: actionSheet,
    panel: panel,
    closePanel: closePanel,
    closeAllPanels: closeAllPanels,
    get: get,
    nameOf: nameOf,
    active: active,
    catIcon: catIcon,
    catBadge: catBadge,
    catColour: catColour,
    logsActive: logsActive,
    logExpenses: logExpenses,
    logTotal: logTotal,
    seed: seed,
    CATS: CATS,
    vatRateOn: vatRateOn,
    logId: logId,
    makeLog: makeLog,
    rollover: rollover,
    closable: closable,
    go: go
  };
})();
