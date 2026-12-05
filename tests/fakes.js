/* A stand-in for supabase-js used only by the tests (tests/run.js serves it in place of the real library).
   It keeps a pretend "cloud" (table rows and stored files) in localStorage so it survives reloads, signs in a
   made-up user, and can be switched offline (window.__offline = true) or made to fail uploads
   (window.__failUploads = true). Never talks to a real account. */
(function () {
  'use strict';
  var KEY = 'fake-cloud';
  var USER = {id: '11111111-2222-4333-8444-555555555555', email: 'test.user@example.com'};
  function cloud() {
    try {
      return JSON.parse(localStorage.getItem(KEY)) || {rows: {}, files: {}, signedIn: true, reads: 0};
    } catch (e) {
      return {rows: {}, files: {}, signedIn: true, reads: 0};
    }
  }
  function save(c) {
    localStorage.setItem(KEY, JSON.stringify(c));
  }
  function net() {
    return new Promise(function (res, rej) {
      setTimeout(function () {
        if (window.__offline) rej(new TypeError('Failed to fetch'));
        else res();
      }, 5);
    });
  }
  function b64(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var s = '',
        u = new Uint8Array(buf);
      for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
      return btoa(s);
    });
  }
  function unb64(s, type) {
    var bin = atob(s),
      u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return new Blob([u], {type: type});
  }

  function query(table) {
    var q = {
      _range: [0, 999],
      select: function () {
        return q;
      },
      order: function () {
        return q;
      },
      range: function (a, b) {
        q._range = [a, b];
        return q;
      },
      then: function (res, rej) {
        return net()
          .then(function () {
            var c = cloud();
            var rows = Object.keys(c.rows)
              .sort()
              .map(function (k) {
                return c.rows[k];
              })
              .filter(function (r) {
                return r.table === table;
              });
            return {data: rows.slice(q._range[0], q._range[1] + 1), error: null};
          })
          .then(res, rej);
      },
      upsert: function (rows) {
        return net().then(function () {
          var c = cloud();
          rows.forEach(function (r) {
            c.rows[table + '/' + r.col + '/' + r.id] = {table: table, col: r.col, id: r.id, data: r.data};
          });
          save(c);
          return {error: null};
        });
      },
      delete: function () {
        return {
          match: function (m) {
            return net().then(function () {
              var c = cloud();
              delete c.rows[table + '/' + m.col + '/' + m.id];
              save(c);
              return {error: null};
            });
          }
        };
      }
    };
    return q;
  }

  var listeners = [];
  window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () {
            return Promise.resolve({data: {session: cloud().signedIn ? {user: USER} : null}});
          },
          signInWithPassword: function (o) {
            if (o.password !== 'right') return Promise.resolve({error: {message: 'Invalid login credentials'}});
            var c = cloud();
            c.signedIn = true;
            save(c);
            return Promise.resolve({data: {user: USER}});
          },
          signOut: function () {
            var c = cloud();
            c.signedIn = false;
            save(c);
            listeners.forEach(function (f) {
              f('SIGNED_OUT', null);
            });
            return Promise.resolve({});
          },
          onAuthStateChange: function (f) {
            listeners.push(f);
          }
        },
        from: query,
        storage: {
          from: function () {
            return {
              upload: function (key, blob, opts) {
                return net().then(function () {
                  if (window.__failUploads) return {error: {message: 'Upload failed (test)'}};
                  var c = cloud();
                  if (c.files[key]) return {error: {message: 'The resource already exists', statusCode: '409'}};
                  return b64(blob).then(function (d) {
                    c = cloud();
                    c.files[key] = {data: d, type: opts.contentType};
                    save(c);
                    return {data: {path: key}, error: null};
                  });
                });
              },
              download: function (key) {
                return net().then(function () {
                  var f = cloud().files[key];
                  return f
                    ? {data: unb64(f.data, f.type), error: null}
                    : {data: null, error: {message: 'Object not found'}};
                });
              },
              createSignedUrl: function (key) {
                return net().then(function () {
                  return {
                    data: {signedUrl: location.origin + '/tests/signed.html#' + encodeURIComponent(key)},
                    error: null
                  };
                });
              }
            };
          }
        },
        functions: {
          invoke: function (name, o) {
            return net().then(function () {
              var c = cloud();
              c.reads = (c.reads || 0) + 1;
              save(c);
              if (o.body.mode === 'ask') {
                window.__askCalls = (window.__askCalls || []).concat([o.body]);
                return {data: window.__fakeAsk(o.body), error: null};
              }
              window.__lastInvoke = {name: name, files: o.body.files.length};
              return window.__fakeRead
                ? {data: window.__fakeRead, error: null}
                : {data: null, error: {message: 'not set up'}};
            });
          }
        }
      };
    }
  };
})();
