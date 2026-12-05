/* Xpense Trak data layer.
   Every record is a row in the Supabase table `xpense_docs` (user_id, col, id, data, updated_at), protected by
   sign-in and row security, so only you can read or change your rows (supabase/xpense-setup.sql). A full copy is
   kept on the device in IndexedDB, so the app opens and records without signal; writes queue and are sent when
   signal returns (spec EXP-03). Every create, edit, void, move, archive and export is written to the `audit`
   collection with what it was before and after (spec ST-04).
   Collections: entities, logs, expenses, documents, merchants, categories, descriptions, payments, clients,
   templates, vatcodes, settings, audit, exports. */
(function () {
  'use strict';

  var TABLE = 'xpense_docs';

  // ---- a tiny IndexedDB key-value store (also used by files.js for receipts waiting to upload) ----
  var dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open('xpensetrak', 1);
      r.onupgradeneeded = function () {
        r.result.createObjectStore('kv');
        r.result.createObjectStore('files');
      };
      r.onsuccess = function () {
        res(r.result);
      };
      r.onerror = function () {
        rej(r.error);
      };
    });
    return dbp;
  }
  function tx(store, mode, fn) {
    return idb().then(function (db) {
      return new Promise(function (res, rej) {
        var t = db.transaction(store, mode),
          out;
        var req = fn(t.objectStore(store));
        if (req)
          req.onsuccess = function () {
            out = req.result;
          };
        t.oncomplete = function () {
          res(out);
        };
        t.onerror = function () {
          rej(t.error);
        };
        t.onabort = function () {
          rej(t.error || new Error('Storage refused the write'));
        };
      });
    });
  }
  var KV = {
    get: function (store, k) {
      return tx(store, 'readonly', function (s) {
        return s.get(k);
      });
    },
    set: function (store, k, v) {
      return tx(store, 'readwrite', function (s) {
        return s.put(v, k);
      });
    },
    del: function (store, k) {
      return tx(store, 'readwrite', function (s) {
        return s.delete(k);
      });
    },
    keys: function (store) {
      return tx(store, 'readonly', function (s) {
        return s.getAllKeys();
      });
    }
  };

  function clone(o) {
    return o === null || o === undefined ? o : JSON.parse(JSON.stringify(o));
  }
  function isOffline(err) {
    return navigator.onLine === false || /fetch|network|load failed|offline/i.test(String(err && err.message));
  }

  var Store = {
    client: null,
    user: null,
    cache: {},
    q: [], // writes waiting for the cloud: {col, id, data, at}
    listeners: [],
    status: 'idle',
    statusMsg: '',
    statusListeners: [],
    flushing: false,
    savingTimer: null,

    init: function () {
      var cfg = window.XPENSE_CONFIG || {};
      if (!cfg.supabaseUrl || !window.supabase || !window.supabase.createClient) return false;
      this.client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
        auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}
      });
      return true;
    },
    actor: function () {
      return this.user ? this.user.email || this.user.id : 'unknown';
    },
    key: function (name) {
      return name + ':' + (this.user ? this.user.id : 'anon');
    },
    load: function () {
      var self = this;
      return Promise.all([KV.get('kv', this.key('cache')), KV.get('kv', this.key('queue'))]).then(function (r) {
        self.cache = r[0] || {};
        self.q = r[1] || [];
      });
    },
    save: function () {
      var self = this;
      return Promise.all([KV.set('kv', this.key('cache'), this.cache), KV.set('kv', this.key('queue'), this.q)]).catch(
        function (e) {
          self.setStatus('error', 'This device’s storage is full: ' + e.message);
        }
      );
    },

    // ---- reading ----
    get: function (col, id) {
      var d = (this.cache[col] || {})[id];
      return d ? Object.assign({id: id}, clone(d)) : null;
    },
    all: function (col) {
      var c = this.cache[col] || {};
      return Object.keys(c).map(function (id) {
        return Object.assign({id: id}, c[id]);
      });
    },
    settings: function () {
      return Object.assign({}, (this.cache.settings || {}).owner || {});
    },
    isEmpty: function () {
      var c = this.cache;
      return !Object.keys(c).some(function (k) {
        return k !== 'audit' && Object.keys(c[k] || {}).length;
      });
    },

    // ---- writing: apply here, queue for the cloud, record in the audit trail ----
    // action: create | edit | void | restore | move | archive | export | import | delete (null = not audited)
    put: function (col, id, data, action, reason) {
      var before = (this.cache[col] || {})[id] || null;
      var now = new Date().toISOString();
      var rec = data === null ? null : clone(data);
      if (rec) {
        delete rec.id;
        rec.version = ((before && before.version) || 0) + 1;
        rec.createdAt = (before && before.createdAt) || rec.createdAt || now;
        rec.updatedAt = now;
      }
      this.raw(col, id, rec, now);
      if (action !== null && col !== 'audit') {
        var a = {at: now, actor: this.actor(), action: action || (before ? 'edit' : 'create'), col: col, id: id};
        if (reason) a.reason = reason;
        a.before = before ? clone(before) : null;
        a.after = rec;
        this.raw('audit', now.replace(/[^0-9]/g, '') + '-' + Math.random().toString(36).slice(2, 7), a, now);
      }
      this.changed(col);
      return rec;
    },
    raw: function (col, id, data, at) {
      this.cache[col] = this.cache[col] || {};
      if (data === null) delete this.cache[col][id];
      else this.cache[col][id] = data;
      this.q = this.q.filter(function (o) {
        return !(o.col === col && o.id === id);
      });
      this.q.push({col: col, id: id, data: data, at: at || new Date().toISOString()});
    },
    changed: function (col) {
      var self = this;
      this.save();
      this.listeners.forEach(function (fn) {
        try {
          fn(col);
        } catch (e) {
          console.error(e);
        }
      });
      clearTimeout(this.savingTimer);
      this.savingTimer = setTimeout(function () {
        self.flush();
      }, 150);
    },
    on: function (fn) {
      this.listeners.push(fn);
    },
    setStatus: function (s, msg) {
      this.status = s;
      this.statusMsg = msg || '';
      this.statusListeners.forEach(function (fn) {
        try {
          fn(s, msg || '');
        } catch (e) {}
      });
    },
    onStatus: function (fn) {
      this.statusListeners.push(fn);
      fn(this.status, this.statusMsg);
    },
    pending: function () {
      return this.q.length;
    },

    // ---- cloud sync ----
    flush: function () {
      var self = this;
      if (this.flushing || !this.client || !this.user) return Promise.resolve();
      if (!this.q.length) {
        this.setStatus('synced');
        return Promise.resolve();
      }
      if (navigator.onLine === false) {
        this.setStatus('offline', this.q.length + ' change' + (this.q.length === 1 ? '' : 's') + ' waiting');
        return Promise.resolve();
      }
      this.flushing = true;
      this.setStatus('syncing');
      var uid = this.user.id,
        batch = this.q.slice(0, 200);
      var ups = batch
        .filter(function (o) {
          return o.data !== null;
        })
        .map(function (o) {
          return {user_id: uid, col: o.col, id: o.id, data: o.data, updated_at: o.at};
        });
      var dels = batch.filter(function (o) {
        return o.data === null;
      });
      var p = ups.length
        ? this.client
            .from(TABLE)
            .upsert(ups, {onConflict: 'user_id,col,id'})
            .then(function (r) {
              if (r.error) throw r.error;
            })
        : Promise.resolve();
      return p
        .then(function () {
          return Promise.all(
            dels.map(function (o) {
              return self.client
                .from(TABLE)
                .delete()
                .match({user_id: uid, col: o.col, id: o.id})
                .then(function (r) {
                  if (r.error) throw r.error;
                });
            })
          );
        })
        .then(function () {
          var sent = {};
          batch.forEach(function (o) {
            sent[o.col + '/' + o.id + '@' + o.at] = 1;
          });
          self.q = self.q.filter(function (o) {
            return !sent[o.col + '/' + o.id + '@' + o.at];
          });
          self.flushing = false;
          return self.save().then(function () {
            return self.q.length ? self.flush() : self.setStatus('synced');
          });
        })
        .catch(function (err) {
          self.flushing = false;
          var n = self.q.length;
          self.setStatus(
            isOffline(err) ? 'offline' : 'error',
            isOffline(err)
              ? n + ' change' + (n === 1 ? '' : 's') + ' waiting'
              : 'Couldn’t save to the cloud: ' + ((err && err.message) || 'unknown error')
          );
        });
    },
    // Is a record safely in the cloud (nothing queued for it)?
    isDurable: function (col, id) {
      return !this.q.some(function (o) {
        return o.col === col && o.id === id;
      });
    },
    pull: function () {
      var self = this;
      if (!this.client || !this.user) return Promise.resolve(false);
      if (navigator.onLine === false) {
        this.setStatus('offline', 'Showing data saved on this device');
        return Promise.resolve(false);
      }
      var all = {},
        page = 1000;
      function get(from) {
        return self.client
          .from(TABLE)
          .select('col,id,data')
          .order('col')
          .order('id')
          .range(from, from + page - 1)
          .then(function (r) {
            if (r.error) throw r.error;
            (r.data || []).forEach(function (row) {
              (all[row.col] = all[row.col] || {})[row.id] = row.data;
            });
            if ((r.data || []).length === page) return get(from + page);
          });
      }
      this.setStatus('syncing');
      return get(0)
        .then(function () {
          // changes made here that haven't reached the cloud yet win
          self.q.forEach(function (o) {
            all[o.col] = all[o.col] || {};
            if (o.data === null) delete all[o.col][o.id];
            else all[o.col][o.id] = o.data;
          });
          self.cache = all;
          return self.save();
        })
        .then(function () {
          self.changed(null);
          return true;
        })
        .catch(function (err) {
          self.setStatus(
            isOffline(err) ? 'offline' : 'error',
            isOffline(err)
              ? 'Showing data saved on this device'
              : 'Couldn’t load from the cloud: ' + ((err && err.message) || 'unknown error')
          );
          return false;
        });
    },

    // ---- backup: every record, with a manifest (spec ST-05) ----
    backup: function () {
      var counts = {};
      Object.keys(this.cache).forEach(function (c) {
        counts[c] = Object.keys(this.cache[c] || {}).length;
      }, this);
      return {
        app: 'Xpense Trak',
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        counts: counts,
        docs: clone(this.cache)
      };
    },
    // Restore keeps every id as it was. Records newer here than in the backup are kept unless overwrite is set.
    restore: function (obj, overwrite) {
      if (!obj || obj.app !== 'Xpense Trak' || !obj.docs) throw new Error('That file isn’t an Xpense Trak backup.');
      var n = 0,
        self = this;
      Object.keys(obj.docs).forEach(function (col) {
        if (!/^[a-z]+$/.test(col)) return;
        Object.keys(obj.docs[col] || {}).forEach(function (id) {
          var d = obj.docs[col][id],
            cur = (self.cache[col] || {})[id];
          if (!d || typeof d !== 'object') return;
          if (cur && !overwrite && (cur.updatedAt || '') > (d.updatedAt || '')) return;
          self.raw(col, id, d);
          n++;
        });
      });
      this.put(
        'audit',
        'restore-' + Date.now(),
        {
          action: 'restore-backup',
          at: new Date().toISOString(),
          actor: this.actor(),
          backupAt: obj.exportedAt,
          records: n
        },
        null
      );
      this.changed(null);
      return n;
    }
  };

  addEventListener('online', function () {
    Store.flush();
  });
  addEventListener('offline', function () {
    Store.setStatus('offline', 'Changes will sync later');
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && Store.user) Store.pull();
  });

  window.KV = KV;
  window.Store = Store;
})();
