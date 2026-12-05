/* Xpense Trak start-up (loaded last): sign-in (the same Supabase account as Momentum and Milestone), loading the
   device copy then the cloud copy, first-run lists, the monthly roll-over, finishing uploads, the router
   (#/logs, #/archive, #/log/<id>, #/analytics, #/more[/section]) and permanent document links
   (/documents/<id>, turned into ?doc=<id> by 404.html). */
(function () {
  'use strict';
  window.XT_VERSION = 'v16';
  var $ = XT.$;
  var renderTimer = null;

  // ---- router ----
  function parts() {
    return (location.hash || '#/logs').slice(2).split('/');
  }
  // Draw the screen for the current address into a new, empty view (so no old tap handlers linger)
  function draw(sub) {
    var p = parts();
    var view = document.createElement('div');
    $('#main').replaceChildren(view);
    if (p[0] === 'log') Logs.renderLog(view, p[1]);
    else if (p[0] === 'archive') Logs.renderArchive(view);
    else if (p[0] === 'ask') Assistant.render(view);
    else if (p[0] === 'analytics') {
      Analytics.wire(view);
      Analytics.render(view);
    } else if (p[0] === 'more') More.render(view, sub ? p[1] : null);
    else Logs.renderLogs(view);
    paintSync();
  }
  function route() {
    var p = parts();
    XT.closeAllPanels();
    var tab = p[0] === 'log' || p[0] === 'archive' ? 'logs' : p[0] || 'logs';
    XT.$$('[data-tab]').forEach(function (a) {
      a.classList.toggle('on', a.dataset.tab === tab);
    });
    if (p[0] === 'log' && route.lastLog !== p[1]) Logs.renderLog.reset();
    route.lastLog = p[1];
    draw(true);
    window.scrollTo(0, 0);
  }
  // Data changed (here, from the cloud, or an upload finished): redraw the screen behind any open panel
  function refresh() {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(function () {
      if (!Store.user || !start.done) return;
      if (parts()[0] === 'ask') return; // the Ask tab redraws itself (and keeps what you're typing)
      var y = window.scrollY;
      draw(false);
      window.scrollTo(0, y);
    }, 120);
  }
  function paintSync() {
    var pill = $('#sync-pill');
    if (!pill) return;
    var s = Store.status;
    pill.className = 'sync ' + s;
    var n = Store.pending();
    pill.querySelector('span').textContent =
      s === 'syncing'
        ? 'Saving…'
        : s === 'offline'
          ? n
            ? n + ' Waiting'
            : 'Offline'
          : s === 'error'
            ? 'Not Saved'
            : 'Saved';
    pill.onclick = function () {
      XT.toast(Store.statusMsg || (n ? n + ' changes waiting to sync.' : 'Everything is saved to your account.'));
      Store.pull();
    };
  }

  // ---- sign in ----
  function gate(show) {
    $('#signin').hidden = !show;
    $('#app').hidden = !!show;
  }
  $('#signin-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var msg = $('#si-msg');
    msg.textContent = 'Signing in…';
    Store.client.auth
      .signInWithPassword({email: $('#si-email').value.trim(), password: $('#si-pass').value})
      .then(function (r) {
        if (r.error) {
          msg.textContent =
            r.error.message === 'Invalid login credentials' ? 'That email and password don’t match.' : r.error.message;
          return;
        }
        msg.textContent = '';
        signedIn(r.data.user);
      });
  });

  function signedIn(user) {
    if (Store.user && Store.user.id === user.id) return;
    Store.user = user;
    gate(false);
    Store.load().then(function () {
      if (!Store.isEmpty()) start();
      else $('#main').innerHTML = '<div class="empty">Setting up…</div>';
      Store.pull().then(function (ok) {
        var seeded = false;
        if (Store.isEmpty()) {
          if (!ok) {
            // say what actually went wrong: no signal, or a cloud problem (e.g. the setup SQL not run yet)
            var why =
              Store.status === 'error'
                ? XT.esc(Store.statusMsg)
                : 'Connect to the internet once to set up Xpense Trak.';
            $('#main').innerHTML =
              '<div class="empty">' +
              why +
              '<br><br><button class="btn" onclick="location.reload()">Try Again</button></div>';
            return;
          }
          XT.seed();
          seeded = true;
        }
        Starter.apply();
        Safety.daily();
        var made = XT.rollover();
        if (made.length && !seeded)
          XT.toast(
            'Started ' +
              made
                .map(function (id) {
                  return XT.nameOf('logs', id);
                })
                .join(', ') +
              '.'
          );
        Files.syncPending();
        if (!start.done) start();
        else refresh();
      });
    });
  }
  function start() {
    start.done = true;
    if (openDocLink()) return;
    XT.rollover();
    route();
  }

  // A permanent link from a CSV: open the original after sign-in (a fresh short-lived link each time)
  function openDocLink() {
    var id = new URLSearchParams(location.search).get('doc');
    if (!id) return false;
    var d = Store.get('documents', id);
    var main = $('#main');
    history.replaceState(null, '', location.pathname + '#/logs');
    if (!d) {
      main.innerHTML = '<div class="empty">That receipt isn’t in your account. <a href="#/logs">Current Logs</a></div>';
      return true;
    }
    main.innerHTML = '<div class="empty">Opening ' + XT.esc(d.originalName) + '…</div>';
    Store.client.storage
      .from(Files.BUCKET)
      .createSignedUrl(d.objectKey, 120)
      .then(function (r) {
        if (r.error) throw r.error;
        location.replace(r.data.signedUrl);
      })
      .catch(function (e) {
        main.innerHTML =
          '<div class="empty">Couldn’t open it: ' + XT.esc(e.message) + ' <a href="#/logs">Current Logs</a></div>';
      });
    return true;
  }

  // ---- boot ----
  XT.$$('[data-icon]').forEach(function (el) {
    el.innerHTML = XT.icon(el.dataset.icon);
  });
  window.addEventListener('hashchange', function () {
    if (Store.user) route();
  });
  Store.on(function (col) {
    if (col !== 'audit') refresh();
  });
  Store.onStatus(paintSync);
  addEventListener('online', function () {
    Files.syncPending();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && Store.user) {
      var made = XT.rollover();
      if (made.length) refresh();
      Files.syncPending();
    }
  });
  if (!Store.init()) {
    gate(true);
    $('#si-msg').textContent = 'Couldn’t load the sign-in library. Check your connection and reopen the app.';
    return;
  }
  Store.client.auth.onAuthStateChange(function (ev, session) {
    if (ev === 'SIGNED_OUT') {
      Store.user = null;
      gate(true);
    } else if (session && session.user && ev === 'SIGNED_IN') signedIn(session.user);
  });
  Store.client.auth
    .getSession()
    .then(function (r) {
      var s = r && r.data && r.data.session;
      if (s) signedIn(s.user);
      else gate(true);
    })
    .catch(function () {
      gate(true);
    });
  if ('serviceWorker' in navigator && location.protocol === 'https:')
    navigator.serviceWorker.register('sw.js').catch(function () {});
})();
