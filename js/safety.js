/* Xpense Trak safety net: automatic copies of every record kept on this device (IndexedDB), as Momentum's
   Undo & Restore. One a day (the last 7 days are kept), plus one just before a restore or an import (the last 5).
   More › Backup & Restore lists them; restoring one puts every record back as it was then. Anything added since
   is kept, so a restore never loses data. Files aren't copied: originals are never changed or deleted anyway. */
(function () {
  'use strict';
  var KEEP_DAILY = 7,
    KEEP_OTHER = 5;

  function key() {
    return 'snaps:' + (Store.user ? Store.user.id : 'anon');
  }
  function list() {
    return KV.get('kv', key()).then(function (v) {
      return v || [];
    });
  }
  function snapshot(reason) {
    var b = Store.backup();
    var n = Object.keys(b.counts).reduce(function (s, k) {
      return s + (k === 'audit' ? 0 : b.counts[k]);
    }, 0);
    if (!n) return Promise.resolve(null);
    return list().then(function (all) {
      all.push({id: Money.uuid(), at: b.exportedAt, reason: reason, records: n, data: b});
      var daily = all.filter(function (s) {
        return s.reason === 'Daily';
      });
      var other = all.filter(function (s) {
        return s.reason !== 'Daily';
      });
      var kept = daily
        .slice(-KEEP_DAILY)
        .concat(other.slice(-KEEP_OTHER))
        .sort(function (a, c) {
          return a.at.localeCompare(c.at);
        });
      return KV.set('kv', key(), kept).then(function () {
        return kept[kept.length - 1];
      });
    });
  }
  // once a day, on start-up
  function daily() {
    return list().then(function (all) {
      var last = all
        .filter(function (s) {
          return s.reason === 'Daily';
        })
        .pop();
      if (last && Date.now() - Date.parse(last.at) < 20 * 36e5) return null;
      return snapshot('Daily');
    });
  }
  // put every record back as it was in copy `id` (after keeping a copy of now)
  function restore(id) {
    return list().then(function (all) {
      var s = all.filter(function (x) {
        return x.id === id;
      })[0];
      if (!s) throw new Error('That copy is no longer on this device.');
      return snapshot('Before Restore').then(function () {
        return Store.restore(s.data, true);
      });
    });
  }

  window.Safety = {snapshot: snapshot, daily: daily, list: list, restore: restore};
})();
