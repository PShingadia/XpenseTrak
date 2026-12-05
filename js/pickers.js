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

  // One simple list for every selector: type to filter, tap to choose, swipe left to Edit or Delete, add new.
  // opts: {col, current (id; for descriptions the current text), onPick(rec | text | null),
  //        defaultFor: {entityId, key} to offer "Make My Choice the Default"}
  function list(opts) {
    var col = opts.col,
      lab = LABEL[col],
      isDesc = col === 'descriptions',
      key = isDesc ? 'text' : 'name';
    var ent = opts.defaultFor && Store.get('entities', opts.defaultFor.entityId);
    var defId = ent && ent.defaults ? ent.defaults[opts.defaultFor.key] : null;
    var p = XT.panel({
      title: lab[0],
      right: isDesc
        ? {
            label: 'Done',
            fn: function () {
              // Done with nothing typed keeps what was there
              if (q.value.trim()) useText(q.value);
              else {
                XT.closePanel(p);
                opts.onPick(opts.current || '');
              }
            }
          }
        : null,
      body:
        '<div class="search"><input type="search" id="pk-q" placeholder="' +
        (isDesc ? 'Type or Choose a Description' : 'Type to Find or Add') +
        '" autocomplete="off" enterkeyhint="done">' +
        (ent
          ? '<label class="check"><input type="checkbox" id="pk-def"> Make My Choice the Default for ' +
            esc(ent.name) +
            '</label>'
          : '') +
        '</div><div id="pk-list"></div>' +
        '<button class="btn wide" id="pk-new" type="button">＋ New ' +
        lab[0] +
        '</button><p class="muted small" style="text-align:center">Swipe an item left to edit or delete it.</p>'
    });
    var q = XT.$('#pk-q', p);
    function rows() {
      var s = Money.norm(q.value);
      var all = XT.active(col).filter(function (r) {
        return (
          !s ||
          Money.norm(r[key]).indexOf(s) >= 0 ||
          (r.aliases || []).some(function (a) {
            return Money.norm(a).indexOf(s) >= 0;
          })
        );
      });
      if (col !== 'categories')
        all.sort(function (a, b) {
          return String(a[key]).localeCompare(String(b[key]));
        });
      return all;
    }
    function draw() {
      var s = Money.norm(q.value);
      var items = rows();
      var exact = items.some(function (r) {
        return Money.norm(r[key]) === s;
      });
      var h = '<div class="list">';
      if (!s)
        h +=
          '<button class="row" data-none="1"><span class="ico">∅</span><span class="main"><span class="t">' +
          (col === 'categories' ? 'Uncategorised' : isDesc ? 'No Description' : 'None') +
          '</span></span>' +
          (!opts.current ? '<span class="chev">✓</span>' : '') +
          '</button>';
      if (s && !exact)
        h +=
          '<button class="row" data-add="1"><span class="ico">＋</span><span class="main"><span class="t">' +
          (isDesc ? 'Use' : 'Add') +
          ' “' +
          esc(q.value.trim()) +
          '”</span></span></button>';
      items.forEach(function (r) {
        var on = isDesc ? r.text === opts.current : r.id === opts.current;
        h +=
          '<div class="swipe"><div class="swipe-acts"><button data-edit="' +
          esc(r.id) +
          '" class="sa-move">Edit</button><button data-del="' +
          esc(r.id) +
          '" class="sa-del">Delete</button></div><div class="swipe-row"><div class="row' +
          (on ? ' sel' : '') +
          '" data-id="' +
          esc(r.id) +
          '">' +
          (col === 'categories'
            ? '<span class="ico" style="background:' + esc(r.colour) + '33">' + esc(r.icon || '•') + '</span>'
            : '') +
          '<span class="main"><span class="t">' +
          esc(r[key]) +
          (r.id === defId ? ' <span class="badge ok">Default</span>' : '') +
          '</span></span>' +
          (on ? '<span class="chev">✓</span>' : '') +
          '</div></div></div>';
      });
      if (!items.length && !s) h += '<div class="empty">Nothing saved yet. Type a name to add one.</div>';
      XT.$('#pk-list', p).innerHTML = h + '</div>';
    }
    q.addEventListener('input', draw);
    q.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      ev.preventDefault();
      var first = XT.$('#pk-list [data-id]', p);
      if (isDesc)
        return useText(
          first && Money.norm(first.textContent) === Money.norm(q.value) ? first.textContent.trim() : q.value
        );
      if (first && q.value.trim()) return first.click();
      var add = XT.$('#pk-list [data-add]', p);
      if (add) add.click();
    });
    XT.onTap(
      p,
      '#pk-list [data-id], #pk-list [data-none], #pk-list [data-add], #pk-list [data-edit], #pk-list [data-del]',
      function (el) {
        if (el.dataset.edit) return rename(col, Store.get(col, el.dataset.edit), draw);
        if (el.dataset.del) return remove(col, Store.get(col, el.dataset.del), draw);
        if (el.dataset.none) return isDesc ? useText('') : done(null);
        if (el.dataset.add)
          return isDesc
            ? useText(q.value)
            : (col === 'merchants' ? addMerchant : addSimple.bind(null, col))(q.value).then(done);
        var r = Store.get(col, el.dataset.id);
        return isDesc ? useText(r.text) : done(r);
      }
    );
    XT.$('#pk-new', p).onclick = function () {
      XT.confirmBox({title: 'New ' + lab[0], reason: 'Name', ok: 'Add'}).then(function (name) {
        if (!name) return;
        if (isDesc) return useText(name);
        (col === 'merchants' ? addMerchant : addSimple.bind(null, col))(name).then(done);
      });
    };
    // descriptions: whatever is typed is kept in the list for next time
    function useText(t) {
      t = String(t || '').trim();
      if (t) saveDescription(t, null, false);
      XT.closePanel(p);
      opts.onPick(t);
    }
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
    setTimeout(function () {
      q.focus();
    }, 250);
    return p;
  }

  // Edit: rename an item (past expenses keep the merchant name they were saved with)
  function rename(col, r, after) {
    var key = col === 'descriptions' ? 'text' : 'name';
    XT.confirmBox({title: 'Edit ' + LABEL[col][0], reason: 'Name', value: r[key], ok: 'Save'}).then(function (name) {
      if (!name || name === r[key]) return;
      var before = Store.get(col, r.id);
      var cur = Store.get(col, r.id);
      cur[key] = name;
      Store.put(col, r.id, cur, 'edit', 'Renamed');
      after();
      XT.toast('Renamed to ' + name + '.', function () {
        Store.put(col, r.id, before, 'edit', 'Undo rename');
        after();
      });
    });
  }
  // Delete: asks first; an item used by past expenses is taken off the list but kept for them; Undo puts it back
  function remove(col, r, after) {
    var key = col === 'descriptions' ? 'text' : 'name';
    var used = col === 'descriptions' ? 0 : Settings.inUse(col, r.id);
    XT.confirmBox({
      title: 'Delete ' + esc(r[key]) + '?',
      text: used
        ? 'It’s on ' +
          used +
          ' past expense' +
          (used === 1 ? '' : 's') +
          ', which keep it. It’s just taken off this list.'
        : 'It isn’t used on any expense.',
      ok: 'Delete',
      danger: true
    }).then(function (y) {
      if (!y) return;
      var before = Store.get(col, r.id);
      if (used) {
        var cur = Store.get(col, r.id);
        cur.archived = true;
        Store.put(col, r.id, cur, 'archive', 'Deleted from the list');
      } else Store.put(col, r.id, null, 'delete');
      after();
      XT.toast('Deleted ' + r[key] + '.', function () {
        Store.put(col, r.id, before, 'restore', 'Undo');
        after();
      });
    });
  }

  // Descriptions use the same list
  function descriptions(opts) {
    return list({col: 'descriptions', current: opts.text, onPick: opts.onPick});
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
