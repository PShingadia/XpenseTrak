/* Xpense Trak: keeps a short list of anything that breaks (last 30, on this device), shown in More › App Problems.
   Loaded first. Receipt text and amounts are never included (spec ST-04). */
(function () {
  'use strict';
  var KEY = 'xpense-errors';
  function load() {
    try {
      return JSON.parse(localStorage.getItem(KEY) || '[]');
    } catch (e) {
      return [];
    }
  }
  function record(msg, src, stack) {
    msg = String(msg || 'Unknown error').slice(0, 300);
    if (/ResizeObserver loop|Script error\.?$/.test(msg)) return;
    var a = load();
    a.push({
      at: new Date().toISOString(),
      message: msg,
      source: String(src || '')
        .replace(location.origin, '')
        .slice(0, 160),
      stack: String(stack || '').slice(0, 600),
      page: location.hash
    });
    try {
      localStorage.setItem(KEY, JSON.stringify(a.slice(-30)));
    } catch (e) {}
  }
  addEventListener('error', function (e) {
    record(e.message, e.filename + ':' + e.lineno, e.error && e.error.stack);
  });
  addEventListener('unhandledrejection', function (e) {
    var r = e.reason || {};
    record(r.message || String(r), 'promise', r.stack);
  });
  window.AppErrors = {
    list: load,
    clear: function () {
      localStorage.removeItem(KEY);
    },
    record: record
  };
})();
