/* Xpense Trak: Crop & Rotate for receipt photos (spec CAP-01).
   Crop.open(blob, edit) shows the photo full screen: drag the corners (or the box) to trim the edges, Rotate turns
   it a quarter turn anticlockwise, Reset goes back to the photo as taken. Done returns {blob, edit}: a new JPEG and
   the settings that made it ({rot, x, y, w, h}, the box as fractions of the turned photo), so editing again starts
   from the original, never from a copy of a copy. Reset returns 'reset'; Cancel returns null.
   The original is never touched: the caller keeps it and saves the edited copy as a new file linked to it. */
(function () {
  'use strict';

  var MIN = 0.05; // smallest box side, as a fraction of the photo

  // the box after a quarter turn anticlockwise
  function turn(r) {
    return {x: r.y, y: 1 - (r.x + r.w), w: r.h, h: r.w};
  }
  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  // draw the photo turned by rot degrees (0, 90, 180 or 270, anticlockwise) onto a canvas scaled by s
  function rotated(img, rot, s) {
    var side = rot % 180 !== 0,
      w = Math.round((side ? img.height : img.width) * s),
      h = Math.round((side ? img.width : img.height) * s);
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var g = c.getContext('2d');
    g.translate(w / 2, h / 2);
    g.rotate((-rot * Math.PI) / 180);
    g.drawImage(img, (-img.width * s) / 2, (-img.height * s) / 2, img.width * s, img.height * s);
    return c;
  }

  // the finished JPEG at full size
  function render(img, e) {
    var full = rotated(img, e.rot, 1);
    var out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(e.w * full.width));
    out.height = Math.max(1, Math.round(e.h * full.height));
    out
      .getContext('2d')
      .drawImage(full, e.x * full.width, e.y * full.height, out.width, out.height, 0, 0, out.width, out.height);
    return new Promise(function (res, rej) {
      out.toBlob(
        function (b) {
          if (b) res(b);
          else rej(new Error('Couldn’t make the cropped photo.'));
        },
        'image/jpeg',
        0.9
      );
    });
  }

  function open(blob, edit) {
    return createImageBitmap(blob).then(function (img) {
      return new Promise(function (resolve) {
        var e = edit ? Object.assign({}, edit) : {rot: 0, x: 0, y: 0, w: 1, h: 1};
        var el = document.createElement('div');
        el.className = 'crop';
        el.setAttribute('role', 'dialog');
        el.setAttribute('aria-label', 'Crop and Rotate');
        el.innerHTML =
          '<div class="crop-bar"><button class="btn ghost" data-c="cancel">Cancel</button><b>Crop &amp; Rotate</b>' +
          '<button class="btn primary" data-c="done">Done</button></div>' +
          '<div class="crop-stage"><div class="crop-img"><canvas></canvas><div class="crop-box">' +
          ['nw', 'ne', 'sw', 'se']
            .map(function (k) {
              return '<span class="crop-h ' + k + '" data-h="' + k + '"></span>';
            })
            .join('') +
          '</div></div></div>' +
          '<div class="crop-bar"><button class="btn ghost" data-c="reset">Reset</button>' +
          '<button class="btn" data-c="rotate">⟲ Rotate</button></div>';
        document.body.appendChild(el);
        var stage = el.querySelector('.crop-stage'),
          wrap = el.querySelector('.crop-img'),
          cv = el.querySelector('canvas'),
          box = el.querySelector('.crop-box'),
          W = 0,
          H = 0;

        // fit the turned photo in the stage and draw it there (a small copy is enough to look at)
        function layout() {
          var side = e.rot % 180 !== 0,
            iw = side ? img.height : img.width,
            ih = side ? img.width : img.height;
          var s = Math.min((stage.clientWidth - 32) / iw, (stage.clientHeight - 32) / ih, 1);
          W = Math.round(iw * s);
          H = Math.round(ih * s);
          var pic = rotated(img, e.rot, s);
          cv.width = W;
          cv.height = H;
          cv.getContext('2d').drawImage(pic, 0, 0);
          wrap.style.width = W + 'px';
          wrap.style.height = H + 'px';
          place();
        }
        function place() {
          box.style.left = e.x * W + 'px';
          box.style.top = e.y * H + 'px';
          box.style.width = e.w * W + 'px';
          box.style.height = e.h * H + 'px';
        }

        // drag a corner to resize, or inside the box to move it
        var drag = null;
        box.addEventListener('pointerdown', function (ev) {
          ev.preventDefault();
          box.setPointerCapture(ev.pointerId);
          drag = {h: ev.target.dataset.h || 'move', px: ev.clientX, py: ev.clientY, r: Object.assign({}, e)};
        });
        box.addEventListener('pointermove', function (ev) {
          if (!drag) return;
          var dx = (ev.clientX - drag.px) / W,
            dy = (ev.clientY - drag.py) / H,
            r = drag.r;
          if (drag.h === 'move') {
            e.x = clamp(r.x + dx, 0, 1 - r.w);
            e.y = clamp(r.y + dy, 0, 1 - r.h);
          } else {
            var left = r.x,
              top = r.y,
              right = r.x + r.w,
              bottom = r.y + r.h;
            if (drag.h[1] === 'w') left = clamp(r.x + dx, 0, right - MIN);
            if (drag.h[1] === 'e') right = clamp(right + dx, left + MIN, 1);
            if (drag.h[0] === 'n') top = clamp(r.y + dy, 0, bottom - MIN);
            if (drag.h[0] === 's') bottom = clamp(bottom + dy, top + MIN, 1);
            e.x = left;
            e.y = top;
            e.w = right - left;
            e.h = bottom - top;
          }
          place();
        });
        function stop() {
          drag = null;
        }
        box.addEventListener('pointerup', stop);
        box.addEventListener('pointercancel', stop);

        function close(v) {
          removeEventListener('resize', layout);
          el.remove();
          img.close && img.close();
          resolve(v);
        }
        el.addEventListener('click', function (ev) {
          var b = ev.target.closest('[data-c]');
          if (!b) return;
          var c = b.dataset.c;
          if (c === 'cancel') return close(null);
          if (c === 'reset') return close('reset');
          if (c === 'rotate') {
            var r = turn(e);
            e.x = r.x;
            e.y = r.y;
            e.w = r.w;
            e.h = r.h;
            e.rot = (e.rot + 90) % 360;
            return layout();
          }
          b.disabled = true;
          b.textContent = 'Saving…';
          render(img, e).then(
            function (out) {
              close({blob: out, edit: e});
            },
            function (err) {
              XT.toast(err.message);
              close(null);
            }
          );
        });
        addEventListener('resize', layout);
        layout();
      });
    });
  }

  // true when nothing was changed (the whole photo, not turned)
  function isWhole(e) {
    return !e || (e.rot === 0 && e.x < 0.001 && e.y < 0.001 && e.w > 0.999 && e.h > 0.999);
  }

  window.Crop = {open: open, turn: turn, isWhole: isWhole};
})();
