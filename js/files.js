/* Xpense Trak receipts and invoices (spec ST-04, CAP-01, CAP-05, CAP-06).
   The original file is never changed: its exact bytes, type, size and SHA-256 are kept, under a permanent id.
   Until it is safely in your private Supabase Storage bucket (`xpense`, no public access) the file waits on the
   device in IndexedDB, so nothing is lost offline or if the app is closed. Upload, then download again and check
   the SHA-256 matches, and only then is the expense marked Saved. */
(function () {
  'use strict';

  var BUCKET = 'xpense';
  var TYPES = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/heic': 'heic',
    'image/heif': 'heif',
    'application/pdf': 'pdf'
  };

  function hex(buf) {
    return Array.prototype.map
      .call(new Uint8Array(buf), function (x) {
        return x.toString(16).padStart(2, '0');
      })
      .join('');
  }
  function sha256(buf) {
    return crypto.subtle.digest('SHA-256', buf).then(hex);
  }
  function mimeOf(file) {
    var t = (file.type || '').toLowerCase();
    if (TYPES[t]) return t;
    var ext = (file.name || '').split('.').pop().toLowerCase();
    return (
      {
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        heic: 'image/heic',
        heif: 'image/heif',
        pdf: 'application/pdf'
      }[ext] || t
    );
  }

  var Files = {
    BUCKET: BUCKET,
    sha256: sha256,
    maxBytes: function () {
      return (Store.settings().maxFileMB || 20) * 1024 * 1024;
    },

    // Take a picked/photographed/dropped file: check it, fingerprint it and keep it on the device.
    // Returns a document record (not saved yet: it's saved with its expense) plus any exact duplicate found.
    take: function (file) {
      var mime = mimeOf(file);
      if (!TYPES[mime])
        return Promise.reject(new Error(file.name + ' isn’t a photo or PDF (JPEG, PNG, HEIC or PDF only).'));
      if (file.size > Files.maxBytes())
        return Promise.reject(
          new Error(
            file.name +
              ' is ' +
              (file.size / 1048576).toFixed(1) +
              ' MB; the limit is ' +
              (Store.settings().maxFileMB || 20) +
              ' MB.'
          )
        );
      return file.arrayBuffer().then(function (buf) {
        return sha256(buf).then(function (hash) {
          var id = Money.uuid();
          var doc = {
            id: id,
            originalName: file.name || 'receipt.' + TYPES[mime],
            mime: mime,
            bytes: buf.byteLength,
            sha256: hash,
            objectKey: Store.user.id + '/' + id + '.' + TYPES[mime],
            uploadState: 'pending',
            createdAt: new Date().toISOString()
          };
          var dup = Store.all('documents').filter(function (d) {
            return d.sha256 === hash;
          })[0];
          return KV.set('files', id, new Blob([buf], {type: mime})).then(function () {
            return {doc: doc, duplicate: dup || null};
          });
        });
      });
    },
    ext: function (doc) {
      return TYPES[doc.mime] || 'bin';
    },

    // The file's bytes: from this device if still waiting, otherwise from the cloud.
    blob: function (doc) {
      return KV.get('files', doc.id).then(function (b) {
        if (b) return b;
        return Store.client.storage
          .from(BUCKET)
          .download(doc.objectKey)
          .then(function (r) {
            if (r.error) throw r.error;
            return r.data;
          });
      });
    },
    // A short-lived link to open the original (never stored anywhere: CSVs use the permanent app link instead)
    open: function (doc) {
      var w = window.open('', '_blank');
      return Files.blob(doc)
        .then(function (b) {
          var u = URL.createObjectURL(b);
          if (w) w.location = u;
          else location.href = u;
        })
        .catch(function (e) {
          if (w) w.close();
          throw e;
        });
    },
    // permanent link for exports: works for you after sign-in (404.html turns /documents/<id> into ?doc=<id>)
    link: function (docId) {
      var base = (Store.settings().docBaseUrl || location.origin + location.pathname.replace(/[^/]*$/, '')).replace(
        /\/?$/,
        '/'
      );
      return base + 'documents/' + docId;
    },

    // Upload, then read it back and check the fingerprint. Safe to repeat: a second try finds it already there.
    upload: function (doc) {
      var store = Store.client.storage.from(BUCKET);
      return KV.get('files', doc.id).then(function (b) {
        var put = b
          ? store.upload(doc.objectKey, b, {contentType: doc.mime, upsert: false}).then(function (r) {
              if (r.error && !/exist|duplicate|409/i.test(String(r.error.message || r.error.statusCode || r.error)))
                throw r.error;
            })
          : Promise.resolve();
        return put
          .then(function () {
            return store.download(doc.objectKey);
          })
          .then(function (r) {
            if (r.error) throw r.error;
            return r.data.arrayBuffer();
          })
          .then(sha256)
          .then(function (h) {
            if (h !== doc.sha256)
              throw new Error('The uploaded copy of ' + doc.originalName + ' didn’t match; it will be tried again.');
            doc.uploadState = 'verified';
            doc.verifiedAt = new Date().toISOString();
            return KV.del('files', doc.id);
          })
          .then(function () {
            return doc;
          });
      });
    },
    // Forget a file that was picked but never saved with an expense
    discard: function (doc) {
      if (doc && doc.uploadState === 'pending') return KV.del('files', doc.id);
      return Promise.resolve();
    },

    // Expenses saved while offline wait as 'pending'; send their files and mark them Saved (run on start and online).
    busy: false,
    syncPending: function () {
      if (Files.busy || !Store.user || navigator.onLine === false) return Promise.resolve(0);
      var waiting = Store.all('expenses').filter(function (e) {
        return e.status === 'pending';
      });
      if (!waiting.length) return Promise.resolve(0);
      Files.busy = true;
      var done = 0;
      return waiting
        .reduce(function (p, e) {
          return p.then(function () {
            return Files.commitDocs(e.docIds || []).then(function () {
              var cur = Store.get('expenses', e.id);
              if (cur && cur.status === 'pending') {
                cur.status = cur.saveAs || 'confirmed';
                delete cur.saveAs;
                Store.put('expenses', e.id, cur, 'edit', 'Files uploaded');
                done++;
              }
            });
          });
        }, Promise.resolve())
        .catch(function (e) {
          console.warn(e);
        })
        .then(function () {
          Files.busy = false;
          return done;
        });
    },
    // Make sure each document is verified in the cloud and its record saved, with the original of a cropped photo
    commitDocs: function (ids) {
      var all = [];
      ids.forEach(function (id) {
        var d = Store.get('documents', id);
        if (d && d.editedFrom && all.indexOf(d.editedFrom) < 0) all.push(d.editedFrom);
        if (all.indexOf(id) < 0) all.push(id);
      });
      return all.reduce(function (p, id) {
        return p.then(function () {
          var d = Store.get('documents', id);
          if (!d || d.uploadState === 'verified') return;
          return Files.upload(d).then(function (v) {
            Store.put('documents', id, v, null);
          });
        });
      }, Promise.resolve());
    },

    // Images for Claude to read: scaled down JPEGs (the original stays untouched)
    forReading: function (doc) {
      return Files.blob(doc).then(function (b) {
        if (doc.mime === 'application/pdf')
          return toB64(b).then(function (d) {
            return {type: 'application/pdf', data: d};
          });
        return createImageBitmap(b)
          .then(function (img) {
            var s = Math.min(1, 1600 / Math.max(img.width, img.height));
            var c = document.createElement('canvas');
            c.width = Math.round(img.width * s);
            c.height = Math.round(img.height * s);
            c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
            return new Promise(function (res) {
              c.toBlob(res, 'image/jpeg', 0.85);
            });
          })
          .then(toB64)
          .then(function (d) {
            return {type: 'image/jpeg', data: d};
          });
      });
    },

    // bytes of every original we hold (for the storage meter)
    usedBytes: function () {
      return Store.all('documents').reduce(function (s, d) {
        return s + (d.bytes || 0);
      }, 0);
    }
  };
  function toB64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () {
        res(String(r.result).split(',')[1]);
      };
      r.onerror = rej;
      r.readAsDataURL(blob);
    });
  }

  addEventListener('online', function () {
    Files.syncPending();
  });
  window.Files = Files;
})();
