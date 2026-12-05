/* Xpense Trak selectors (spec REF-01 to REF-03): one pattern for Merchants, Categories, Payment Methods and
   Clients: Search or type a name, Favourites | Recent | All, star to favourite, Add inline, tap to pick and go back.
   Descriptions add Replace / Append and a category filter. Nothing here changes the expense until you pick. */
(function () {
  'use strict';
  var esc = XT.esc;

  var LABEL = {
    merchants: ['Merchant', 'Merchants'],
    categories: ['Category', 'Categories'],
    payments: ['Payment Method', 'Payment'],
    clients: ['Client / Project', 'Clients'],
    descriptions: ['Description', 'Descriptions']
  };

  function byRecent(a, b) {
    return String(b.lastUsed || '').localeCompare(String(a.lastUsed || ''));
  }
  function byFav(a, b) {
    return (a.favOrder || 0) - (b.favOrder || 0) || String(a.name || a.text).localeCompare(String(b.name || b.text));
  }
  function byName(a, b) {
    return String(a.name || a.text).localeCompare(String(b.name || b.text));
  }

  // Add a merchant, but offer the existing one if the name matches (ignoring case, punctuation and "Ltd")
  function addMerchant(name) {
    var n = Money.norm(name);
    var same = Store.all('merchants').filter(function (m) {
      return (
        !m.archived &&
        (Money.norm(m.name) === n ||
          (m.aliases || []).some(function (a) {
            return Money.norm(a) === n;
          }))
      );
    })[0];
    if (same)
      return XT.confirmBox({
        title: 'Use Existing Merchant?',
        text: esc(same.name) + ' is already saved. Use it instead of adding another?',
        ok: 'Use ' + same.name,
        cancel: 'Add New Anyway'
      }).then(function (yes) {
        return yes ? same : create();
      });
    return Promise.resolve(create());
    function create() {
      var id = Money.uuid();
      Store.put('merchants', id, {name: name.trim(), aliases: [], defaults: {}, fav: false});
      return Store.get('merchants', id);
    }
  }
  function addSimple(col, name) {
    var id = Money.uuid();
    var rec = {name: name.trim(), fav: false};
    if (col === 'categories') {
      rec.icon = '🧾';
      rec.colour = '#8a94a6';
      rec.order = Store.all('categories').length;
    }
    Store.put(col, id, rec);
    return Promise.resolve(Store.get(col, id));
  }

  // opts: {col, current, onPick(rec|null), allowNone}
  function list(opts) {
    var col = opts.col,
      lab = LABEL[col];
    var items = XT.active(col);
    var hasFav = items.some(function (r) {
      return r.fav;
    });
    // short lists open on All (favourites first); long ones on Recent
    var tab =
      items.length > 30 &&
      items.some(function (r) {
        return r.lastUsed;
      })
        ? 'recent'
        : 'all';
    var hasFav = items.some(function (r) {
      return r.fav;
    });
    if (!hasFav && tab === 'fav') tab = 'all';
    // opts.defaultFor {entityId, key}: the business whose default this list can set
    var ent = opts.defaultFor && Store.get('entities', opts.defaultFor.entityId);
    var defId = ent && ent.defaults ? ent.defaults[opts.defaultFor.key] : null;
    var p = XT.panel({
      title: lab[0],
      body:
        '<div class="search"><input type="search" id="pk-q" placeholder="Search or Type a Name" autocomplete="off" enterkeyhint="done">' +
        '<div class="chips" style="margin-top:8px"><button class="chip" data-tab="fav">Favourites</button><button class="chip" data-tab="recent">Recent</button><button class="chip" data-tab="all">All</button></div>' +
        (ent
          ? '<label class="check"><input type="checkbox" id="pk-def"> Make My Choice the Default for ' +
            esc(ent.name) +
            '</label>'
          : '') +
        '</div><div id="pk-list"></div>' +
        '<button class="btn wide" id="pk-new" type="button">＋ New ' +
        lab[0] +
        '</button>'
    });
    var q = XT.$('#pk-q', p);
    function draw() {
      XT.$$('.chip', p).forEach(function (c) {
        c.classList.toggle('on', c.dataset.tab === tab && !q.value.trim());
      });
      var s = Money.norm(q.value);
      var rows = XT.active(col);
      if (s)
        rows = rows
          .filter(function (r) {
            return (
              Money.norm(r.name).indexOf(s) >= 0 ||
              (r.aliases || []).some(function (a) {
                return Money.norm(a).indexOf(s) >= 0;
              })
            );
          })
          .sort(byName);
      else if (tab === 'fav')
        rows = rows
          .filter(function (r) {
            return r.fav;
          })
          .sort(byFav);
      else if (tab === 'recent')
        rows = rows
          .filter(function (r) {
            return r.lastUsed;
          })
          .sort(byRecent)
          .slice(0, 30);
      else if (col !== 'categories')
        rows.sort(function (a, b) {
          return (b.fav ? 1 : 0) - (a.fav ? 1 : 0) || byName(a, b);
        });
      var exact = rows.some(function (r) {
        return Money.norm(r.name) === s;
      });
      var h = '<div class="list">';
      if (opts.allowNone !== false && !s)
        h +=
          '<button class="row" data-none="1"><span class="ico">∅</span><span class="main"><span class="t">' +
          (col === 'categories' ? 'Uncategorised' : 'None') +
          '</span></span>' +
          (!opts.current ? '<span class="chev">✓</span>' : '') +
          '</button>';
      rows.forEach(function (r) {
        h +=
          '<div class="row' +
          (r.id === opts.current ? ' sel' : '') +
          '" data-id="' +
          esc(r.id) +
          '">' +
          (col === 'categories'
            ? '<span class="ico" style="background:' + esc(r.colour) + '33">' + esc(r.icon || '•') + '</span>'
            : '') +
          '<span class="main"><span class="t">' +
          esc(r.name) +
          (r.id === defId ? ' <span class="badge ok">Default</span>' : '') +
          '</span>' +
          (col === 'merchants' && r.defaults && r.defaults.categoryId
            ? '<span class="s"> · ' + esc(XT.nameOf('categories', r.defaults.categoryId)) + '</span>'
            : '') +
          '</span><button class="star' +
          (r.fav ? ' on' : '') +
          '" data-star="' +
          esc(r.id) +
          '" aria-label="' +
          (r.fav ? 'Remove From Favourites' : 'Add to Favourites') +
          '">' +
          (r.fav ? '★' : '☆') +
          '</button></div>';
      });
      if (s && !exact)
        h +=
          '<button class="row" data-add="1"><span class="ico">＋</span><span class="main"><span class="t">Add ' +
          lab[0] +
          ': “' +
          esc(q.value.trim()) +
          '”</span></span></button>';
      if (!rows.length && !s)
        h +=
          '<div class="empty">' +
          (tab === 'fav'
            ? 'No favourites yet. Tap ☆ on any ' + lab[0].toLowerCase() + ' in All.'
            : tab === 'recent'
              ? 'Nothing used yet.'
              : 'Nothing saved yet. Type a name to add one.') +
          '</div>';
      XT.$('#pk-list', p).innerHTML = h + '</div>';
    }
    XT.onTap(p, '.chip', function (b) {
      tab = b.dataset.tab;
      q.value = '';
      draw();
    });
    q.addEventListener('input', draw);
    XT.onTap(p, '#pk-list .row, #pk-list .star', function (el, ev) {
      if (el.dataset.star) {
        ev.stopPropagation();
        var r = Store.get(col, el.dataset.star);
        r.fav = !r.fav;
        if (r.fav)
          r.favOrder = XT.active(col).filter(function (x) {
            return x.fav;
          }).length;
        Store.put(col, r.id, r);
        draw();
        return;
      }
      if (ev.target.closest('.star')) return;
      if (el.dataset.none) return done(null);
      if (el.dataset.add) return (col === 'merchants' ? addMerchant : addSimple.bind(null, col))(q.value).then(done);
      done(Store.get(col, el.dataset.id));
    });
    q.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      var first = XT.$('#pk-list [data-id]', p);
      if (first && q.value.trim()) first.click();
      else if (q.value.trim()) XT.$('#pk-list [data-add]', p).click();
    });
    XT.$('#pk-new', p).onclick = function () {
      XT.confirmBox({title: 'New ' + lab[0], reason: 'Name', ok: 'Add'}).then(function (name) {
        if (name) (col === 'merchants' ? addMerchant : addSimple.bind(null, col))(name).then(done);
      });
    };
    function done(rec) {
      var box = XT.$('#pk-def', p);
      if (box && box.checked) {
        var e = Store.get('entities', ent.id);
        e.defaults = e.defaults || {};
        e.defaults[opts.defaultFor.key] = rec ? rec.id : null;
        Store.put('entities', e.id, e, 'edit', 'Default ' + lab[0]);
        XT.toast((rec ? rec.name : 'None') + ' is now the default for ' + e.name + '.');
      }
      XT.closePanel(p);
      opts.onPick(rec);
    }
    draw();
    if (!items.length || col === 'merchants')
      setTimeout(function () {
        q.focus();
      }, 200);
    return p;
  }

  // Descriptions: Favourites | Recent | All, for this category or all; Replace or Append (REF-02)
  // opts: {text, categoryId, onPick(newText)}
  function descriptions(opts) {
    var tab = 'fav',
      scope = opts.categoryId ? 'cat' : 'all',
      mode = 'replace';
    var p = XT.panel({
      title: 'Description',
      right: {
        label: 'Done',
        fn: function () {
          finish(XT.$('#ds-text', p).value);
        }
      },
      body:
        '<label class="field"><span>Description</span><input id="ds-text" autocomplete="off" enterkeyhint="done"></label>' +
        '<label class="check"><input type="checkbox" id="ds-fav"> Add to Favourites</label>' +
        '<div class="chips"><button class="chip" data-mode="replace">Replace</button><button class="chip" data-mode="append">Append</button><span style="width:10px"></span>' +
        (opts.categoryId
          ? '<button class="chip" data-scope="cat">' + esc(XT.nameOf('categories', opts.categoryId)) + '</button>'
          : '') +
        '<button class="chip" data-scope="all">All Categories</button></div>' +
        '<div class="chips"><button class="chip" data-tab="fav">Favourites</button><button class="chip" data-tab="recent">Recent</button><button class="chip" data-tab="all">All</button></div>' +
        '<div id="ds-list"></div>'
    });
    var inp = XT.$('#ds-text', p);
    inp.value = opts.text || '';
    function draw() {
      XT.$$('[data-tab]', p).forEach(function (c) {
        c.classList.toggle('on', c.dataset.tab === tab);
      });
      XT.$$('[data-scope]', p).forEach(function (c) {
        c.classList.toggle('on', c.dataset.scope === scope);
      });
      XT.$$('[data-mode]', p).forEach(function (c) {
        c.classList.toggle('on', c.dataset.mode === mode);
      });
      var rows = Store.all('descriptions').filter(function (d) {
        return !d.archived && (scope === 'all' || !d.categoryId || d.categoryId === opts.categoryId);
      });
      if (tab === 'fav')
        rows = rows
          .filter(function (d) {
            return d.fav;
          })
          .sort(byFav);
      else if (tab === 'recent')
        rows = rows
          .filter(function (d) {
            return d.lastUsed;
          })
          .sort(byRecent);
      else rows.sort(byName);
      XT.$('#ds-list', p).innerHTML =
        '<div class="list">' +
        (rows.length
          ? rows
              .map(function (d) {
                return (
                  '<div class="row" data-id="' +
                  esc(d.id) +
                  '"><span class="main"><span class="t">' +
                  esc(d.text) +
                  '</span>' +
                  (d.categoryId ? '<span class="s"> · ' + esc(XT.nameOf('categories', d.categoryId)) + '</span>' : '') +
                  '</span><button class="star' +
                  (d.fav ? ' on' : '') +
                  '" data-star="' +
                  esc(d.id) +
                  '">' +
                  (d.fav ? '★' : '☆') +
                  '</button></div>'
                );
              })
              .join('')
          : '<div class="empty">' +
            (tab === 'fav' ? 'No favourite descriptions yet. Type one and tick Add to Favourites.' : 'None yet.') +
            '</div>') +
        '</div>';
    }
    XT.onTap(p, '.chip', function (b) {
      if (b.dataset.tab) tab = b.dataset.tab;
      if (b.dataset.scope) scope = b.dataset.scope;
      if (b.dataset.mode) mode = b.dataset.mode;
      draw();
    });
    XT.onTap(p, '#ds-list .row, #ds-list .star', function (el, ev) {
      if (el.dataset.star) {
        ev.stopPropagation();
        var d = Store.get('descriptions', el.dataset.star);
        d.fav = !d.fav;
        Store.put('descriptions', d.id, d);
        draw();
        return;
      }
      if (ev.target.closest('.star')) return;
      var d2 = Store.get('descriptions', el.dataset.id);
      var cur = inp.value.trim();
      inp.value = mode === 'append' && cur ? cur + ' ' + d2.text : d2.text;
      finish(inp.value, true);
    });
    inp.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') finish(inp.value);
    });
    function finish(text, picked) {
      text = text.trim();
      if (text && XT.$('#ds-fav', p).checked && !picked) saveDescription(text, opts.categoryId, true);
      XT.closePanel(p);
      opts.onPick(text);
    }
    draw();
  }
  function saveDescription(text, categoryId, fav) {
    var same = Store.all('descriptions').filter(function (d) {
      return d.text.toLowerCase() === text.toLowerCase() && (d.categoryId || null) === (categoryId || null);
    })[0];
    if (same) {
      if (fav && !same.fav) {
        same.fav = true;
        Store.put('descriptions', same.id, same);
      }
      return same;
    }
    var id = Money.uuid();
    Store.put('descriptions', id, {text: text, categoryId: categoryId || null, fav: !!fav});
    return Store.get('descriptions', id);
  }

  // A plain choice from a short list: [{id, name, sub}] (logs, entities, VAT codes, templates)
  function choose(title, items, current, onPick, empty) {
    var p = XT.panel({
      title: title,
      body:
        '<div class="list">' +
        (items.length
          ? items
              .map(function (it) {
                return (
                  '<button class="row' +
                  (it.id === current ? ' sel' : '') +
                  '" data-id="' +
                  esc(it.id) +
                  '">' +
                  (it.icon ? '<span class="ico">' + esc(it.icon) + '</span>' : '') +
                  '<span class="main"><span class="t">' +
                  esc(it.name) +
                  '</span>' +
                  (it.sub ? '<br><span class="s">' + esc(it.sub) + '</span>' : '') +
                  '</span>' +
                  (it.id === current ? '<span class="chev">✓</span>' : '') +
                  '</button>'
                );
              })
              .join('')
          : '<div class="empty">' + esc(empty || 'Nothing to choose.') + '</div>') +
        '</div>'
    });
    XT.onTap(p, '.row', function (b) {
      XT.closePanel(p);
      onPick(
        items.filter(function (it) {
          return it.id === b.dataset.id;
        })[0]
      );
    });
    return p;
  }

  // Mark reference items as used now (Recent lists), once an expense is saved
  function touch(col, id) {
    var r = id && Store.get(col, id);
    if (!r) return;
    r.lastUsed = new Date().toISOString();
    Store.put(col, id, r, null);
  }

  // Merchant defaults are suggestions: they only fill empty fields, and say what they filled (REF-01)
  function applyMerchantDefaults(f, m) {
    var d = m.defaults || {},
      filled = [];
    if (d.categoryId && !f.categoryId && XT.get('categories', d.categoryId)) {
      f.categoryId = d.categoryId;
      filled.push('Category');
    }
    if (d.paymentId && !f.paymentId) {
      f.paymentId = d.paymentId;
      filled.push('Payment');
    }
    if (d.clientId && !f.clientId) {
      f.clientId = d.clientId;
      filled.push('Client');
    }
    if (filled.length) XT.toast('Filled from ' + m.name + ': ' + filled.join(', ') + '. Change them if needed.');
  }

  window.Pickers = {
    applyMerchantDefaults: applyMerchantDefaults,
    list: list,
    descriptions: descriptions,
    saveDescription: saveDescription,
    choose: choose,
    touch: touch,
    addMerchant: addMerchant
  };
})();
