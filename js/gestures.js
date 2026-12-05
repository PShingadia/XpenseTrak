/* Xpense Trak phone gestures (the same feel as Momentum):
   - swipe an expense row left for Move and Void (Restore on a voided one), right for Copy
   - pull down at the top of a screen to sync
   Rows that can be swiped are built by Logs.swipeRow(); the buttons carry data-swipe="copy|move|void|restore" and
   are handled by Logs. On a computer the same actions are in the expense's More section. */
(function () {
  'use strict';

  // ---- swipe a row ----
  var cur = null,
    x0 = 0,
    y0 = 0,
    dx = 0,
    mode = '',
    openEl = null,
    openX = 0,
    moved = false;
  function rightW(el) {
    var a = el && el.querySelector('.swipe-acts');
    return a ? a.offsetWidth : 0;
  }
  function leftW(el) {
    var a = el && el.querySelector('.swipe-left');
    return a ? a.offsetWidth : 0;
  }
  function setX(el, x, anim) {
    var r = el.querySelector('.swipe-row');
    r.style.transition = anim ? 'transform .2s ease' : 'none';
    r.style.transform = x ? 'translateX(' + x + 'px)' : '';
    el.classList.toggle('open', x < 0);
    el.classList.toggle('open-l', x > 0);
  }
  function closeOpen(except) {
    if (openEl && openEl !== except) {
      setX(openEl, 0, true);
      openEl = null;
      openX = 0;
    }
  }
  document.addEventListener(
    'touchstart',
    function (e) {
      var s = e.target.closest('.swipe');
      if (!s || e.target.closest('.swipe-acts,.swipe-left')) return;
      cur = s;
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      dx = 0;
      mode = '';
      moved = false;
      closeOpen(s);
    },
    {passive: true}
  );
  document.addEventListener(
    'touchmove',
    function (e) {
      if (!cur) return;
      var tx = e.touches[0].clientX - x0,
        ty = e.touches[0].clientY - y0;
      if (!mode) {
        if (Math.abs(tx) > 8 && Math.abs(tx) > Math.abs(ty) * 1.3) mode = 'h';
        else if (Math.abs(ty) > 8) mode = 'v';
      }
      if (mode !== 'h') return;
      e.preventDefault();
      moved = true;
      var base = cur === openEl ? openX : 0;
      dx = Math.max(-rightW(cur) * 1.3, Math.min(leftW(cur) * 1.3, base + tx));
      setX(cur, dx, false);
    },
    {passive: false}
  );
  document.addEventListener('touchend', function () {
    if (!cur) return;
    var rw = rightW(cur),
      lw = leftW(cur);
    if (mode === 'h') {
      if (rw && dx < -rw / 2) {
        setX(cur, -rw, true);
        openEl = cur;
        openX = -rw;
      } else if (lw && dx > lw / 2) {
        setX(cur, lw, true);
        openEl = cur;
        openX = lw;
      } else {
        setX(cur, 0, true);
        if (openEl === cur) {
          openEl = null;
          openX = 0;
        }
      }
    }
    var c = cur;
    cur = null;
    if (moved) {
      c.dataset.justSwiped = '1';
      setTimeout(function () {
        delete c.dataset.justSwiped;
      }, 350);
    }
  });
  // a tap anywhere closes an open row first (and isn't taken as opening the expense)
  document.addEventListener(
    'click',
    function (e) {
      var s = e.target.closest('.swipe');
      if (s && s.dataset.justSwiped) {
        e.stopPropagation();
        e.preventDefault();
        return;
      }
      if (openEl && !e.target.closest('.swipe.open .swipe-acts,.swipe.open-l .swipe-left')) {
        var was = openEl;
        closeOpen();
        if (s === was) {
          e.stopPropagation();
          e.preventDefault();
        }
      }
    },
    true
  );

  // ---- pull down to sync ----
  var ptr = document.createElement('div');
  ptr.id = 'ptr';
  ptr.innerHTML = '<span></span>';
  document.body.appendChild(ptr);
  var py0 = 0,
    pull = false,
    pd = 0,
    busy = false;
  document.addEventListener(
    'touchstart',
    function (e) {
      pull =
        !busy &&
        window.scrollY <= 0 &&
        !document.body.classList.contains('has-panel') &&
        !e.target.closest('.swipe,input,textarea,select,.composer');
      if (pull) {
        py0 = e.touches[0].clientY;
        pd = 0;
      }
    },
    {passive: true}
  );
  document.addEventListener(
    'touchmove',
    function (e) {
      if (!pull) return;
      pd = e.touches[0].clientY - py0;
      if (pd <= 0 || window.scrollY > 0) {
        ptr.style.transform = '';
        ptr.classList.remove('show', 'ready');
        return;
      }
      ptr.classList.add('show');
      ptr.style.transform = 'translate(-50%,' + Math.min(90, pd * 0.5) + 'px) rotate(' + pd * 2 + 'deg)';
      ptr.classList.toggle('ready', pd > 130);
    },
    {passive: true}
  );
  document.addEventListener('touchend', function () {
    if (!pull) return;
    pull = false;
    if (pd > 130 && Store.user) {
      busy = true;
      ptr.classList.add('spin');
      ptr.style.transform = 'translate(-50%,56px)';
      Store.pull()
        .then(function () {
          Files.syncPending();
          XT.toast(Store.status === 'synced' ? 'Up to date.' : Store.statusMsg || 'Synced.');
        })
        .then(function () {
          busy = false;
          ptr.classList.remove('spin', 'show', 'ready');
          ptr.style.transform = '';
        });
    } else {
      ptr.classList.remove('show', 'ready');
      ptr.style.transform = '';
    }
  });
})();
