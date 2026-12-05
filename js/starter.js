/* Xpense Trak starting lists: names added once to an account that doesn't have them yet (matched without case or
   punctuation, so nothing is ever duplicated). Also lines the categories up with XT.CATS, names monthly logs like
   the reclaim workbooks, and makes MasterCard AM Ltd's default payment if none is set. Raise VERSION when a list
   here changes; each account takes only what it is missing. Add more yourself in More › Settings. */
(function () {
  'use strict';
  var VERSION = 2;
  // from Pravin's 2026 reclaim workbooks (merchants and descriptions, most used first) and XpenseTracker
  var LISTS = {
    clients: ['MoD', 'Alexander Mansell Ltd'],
    payments: ['MasterCard'],
    merchants: [
      'House Of Dosai',
      'Nandos',
      'The Foresters',
      'Pho',
      'Kokoro',
      'Tattva',
      'South West Train',
      'Shardana',
      'Heron On The Lake',
      'White Hart',
      'Rothley Court',
      'Zafari',
      'Nags Head',
      'Pheonix Inn',
      'Amazon UK',
      'Worplesdon Place',
      'Leather Bottle',
      'Greyhound In The Test',
      'Tax Optimiser',
      'The Farmers Dog',
      'Sarcens Stones',
      'The Queens Head',
      'Anthropic',
      'Taxi Service',
      'Burger King',
      'Cafe - Glasgow',
      'Classic India',
      'Beech Tree Inn',
      'Drymen Inn',
      'Rowandenna Hotel',
      'Oak Tree Inn',
      'The Royal Oak',
      'Global Adventure',
      'Notely Arms',
      'PurpleCV',
      'Barley Mow',
      'The Chequers',
      'The March Hare',
      'Hollister Arms',
      'MacDonald Hotel',
      'One.Com',
      'B&Q',
      'Air Kenya',
      'Village',
      'Hampshire Arms',
      'Holiday Inn',
      'TP Purslow',
      'Travel Lodge',
      'Tea Shop',
      'Courtyard Cafe',
      'Red Lion',
      'Hyderabad Wala',
      'Tiranga Restaurant',
      'Inversnaid Hotel',
      'Tyndrum Inn',
      'Inveroran',
      'Kingshouse Hotel',
      'The Tailrace Inn',
      'Highland Getaway',
      'Tuk Tuk',
      'Gaucho',
      'The Rose and Crown',
      'El Gordos',
      'La De Kitchen'
    ],
    descriptions: [
      'Client Meal',
      'Train to London Return',
      'Hotel - Leicester',
      'Software',
      'Trekking - Work Africa',
      'AI Subscription',
      'Taxi - Airport',
      'Self Improvement',
      'Train - London',
      'Hotel - Exmoor',
      'CV Update',
      'Power Lead',
      'Domain Hosting',
      'Gardening Services',
      'Flight - Africa',
      'Personal Development',
      'Sat Nav',
      'Hotel - Poland',
      'Car Service',
      'Hotel - Gatwick'
    ]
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
        if (col === 'merchants') {
          rec.aliases = [];
          rec.defaults = {};
        }
        Store.put(col, Money.uuid(), rec, 'create', 'Starting list');
        added++;
      });
    });
    added += categories();
    renameLogs();
    // AM Ltd pays by MasterCard unless another default was chosen
    var mc = Store.all('payments').filter(function (r) {
      return Money.norm(r.name) === 'mastercard';
    })[0];
    var am = Store.get('entities', 'ent-amltd');
    if (mc && am && !(am.defaults && am.defaults.paymentId)) {
      am.defaults = Object.assign({}, am.defaults, {paymentId: mc.id});
      Store.put('entities', am.id, am, 'edit', 'Starting list');
    }
    s = Store.settings();
    s.starterVersion = VERSION;
    Store.put('settings', 'owner', s, null);
    return added;
  }

  // The categories in XT.CATS, in that order: missing ones added; the first starting set's others archived if no
  // expense uses them (kept, never deleted, so they can be restored in More › Categories)
  function categories() {
    var n = 0,
      byName = {};
    Store.all('categories').forEach(function (c) {
      byName[Money.norm(c.name)] = c;
    });
    XT.CATS.forEach(function (c, i) {
      var have = byName[Money.norm(c[1])];
      if (have) {
        if (have.order !== i || have.archived) {
          have.order = i;
          have.archived = false;
          Store.put('categories', have.id, have, null);
        }
        return;
      }
      Store.put(
        'categories',
        'cat-' + c[0],
        {name: c[1], icon: c[2], colour: c[3], order: i, parentId: null},
        'create',
        'Starting list'
      );
      n++;
    });
    var keep = {};
    XT.CATS.forEach(function (c) {
      keep[Money.norm(c[1])] = 1;
    });
    Store.all('categories').forEach(function (c) {
      if (keep[Money.norm(c.name)] || c.archived || Settings.inUse('categories', c.id)) return;
      c.archived = true;
      Store.put('categories', c.id, c, 'archive', 'Replaced by your category list');
    });
    return n;
  }

  // "AM Ltd – December 2026" (the first naming) becomes "AM Ltd - December 2026", like the reclaim workbooks
  function renameLogs() {
    Store.all('logs').forEach(function (l) {
      var old = XT.nameOf('entities', l.entityId) + ' – ' + Money.monthLabel(l.start);
      if (l.name !== old) return;
      l.name = XT.makeLog(l.entityId, l.start, l.end).name;
      Store.put('logs', l.id, l, 'edit', 'Name matches the reclaim workbooks');
    });
  }

  window.Starter = {apply: apply, LISTS: LISTS};
})();
