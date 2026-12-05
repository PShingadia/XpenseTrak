/* Xpense Trak starting lists: names added once to an account that doesn't have them yet (matched without case or
   punctuation, so nothing is ever duplicated, and anything you archived stays archived). Raise VERSION when a
   list here changes; each account takes only the names it is missing. Add more yourself in More › Settings. */
(function () {
  'use strict';
  var VERSION = 1;
  var LISTS = {
    clients: ['MoD', 'Alexander Mansell Ltd'],
    descriptions: []
  };

  function apply() {
    var s = Store.settings();
    if ((s.starterVersion || 0) >= VERSION) return 0;
    var added = 0;
    Object.keys(LISTS).forEach(function (col) {
      var key = col === 'descriptions' ? 'text' : 'name';
      var have = {};
      Store.all(col).forEach(function (r) {
        have[Money.norm(r[key])] = 1;
      });
      LISTS[col].forEach(function (name) {
        if (have[Money.norm(name)]) return;
        var rec = {fav: false};
        rec[key] = name;
        if (col === 'descriptions') rec.categoryId = null;
        Store.put(col, Money.uuid(), rec, 'create', 'Starting list');
        added++;
      });
    });
    s.starterVersion = VERSION;
    Store.put('settings', 'owner', s, null);
    return added;
  }

  window.Starter = {apply: apply, LISTS: LISTS};
})();
