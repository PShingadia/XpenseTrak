/* Xpense Trak: money, VAT and totals. Pure functions, no page or network, so they can be tested on their own
   (tests/unit.test.mjs). Amounts are whole pennies ("minor units"); rates are basis points (20% = 2000) so no
   floating-point sums ever touch money. Unknown values stay null and are never treated as zero (spec FIN-01). */
(function (root) {
  'use strict';

  // Divide and round half away from zero, in integers: roundDiv(5, 2) = 3, roundDiv(-5, 2) = -3.
  function roundDiv(a, b) {
    var sign = a < 0 !== b < 0 ? -1 : 1;
    var x = Math.abs(a),
      y = Math.abs(b);
    return sign * Math.floor((2 * x + y) / (2 * y));
  }

  // "12.34", "£1,234.5", "-3" -> pennies; '' or nonsense -> null
  function parseMinor(s) {
    if (s === null || s === undefined) return null;
    if (typeof s === 'number') return isFinite(s) ? Math.round(s * 100) : null;
    var t = String(s)
      .replace(/[£$€,\s]/g, '')
      .replace(/^\((.*)\)$/, '-$1');
    if (!/^-?\d*(\.\d{0,})?$/.test(t) || t === '' || t === '-' || t === '.') return null;
    var neg = t[0] === '-';
    if (neg) t = t.slice(1);
    var parts = t.split('.');
    var whole = parseInt(parts[0] || '0', 10);
    var frac = (parts[1] || '') + '000';
    var pence = parseInt(frac.slice(0, 2), 10);
    if (parseInt(frac[2], 10) >= 5) pence += 1; // round half up on a third decimal
    var v = whole * 100 + pence;
    return neg ? -v : v;
  }

  // pennies -> "12.34" (no symbol), for inputs and CSV
  function plain(minor) {
    if (minor === null || minor === undefined) return '';
    var neg = minor < 0,
      v = Math.abs(minor);
    return (neg ? '-' : '') + Math.floor(v / 100) + '.' + String(v % 100).padStart(2, '0');
  }

  var SYMBOL = {GBP: '£', EUR: '€', USD: '$'};
  // pennies -> "£1,234.56" for the screen
  function fmt(minor, cur) {
    if (minor === null || minor === undefined) return '—';
    cur = cur || 'GBP';
    var neg = minor < 0,
      v = Math.abs(minor);
    var whole = String(Math.floor(v / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var s = whole + '.' + String(v % 100).padStart(2, '0');
    var sym = SYMBOL[cur];
    return (neg ? '−' : '') + (sym ? sym + s : s + ' ' + cur);
  }

  // "20" or "17.5" (percent) -> basis points; null if blank
  function parseRateBp(s) {
    if (s === null || s === undefined || String(s).trim() === '') return null;
    var n = Number(String(s).replace('%', ''));
    return isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null;
  }

  // VAT-02: exclusive (net known) and inclusive (gross known). Returns {net, vat, gross}.
  function vatFromNet(netMinor, rateBp) {
    var vat = roundDiv(netMinor * rateBp, 10000);
    return {net: netMinor, vat: vat, gross: netMinor + vat};
  }
  function vatFromGross(grossMinor, rateBp) {
    var vat = roundDiv(grossMinor * rateBp, 10000 + rateBp);
    return {net: grossMinor - vat, vat: vat, gross: grossMinor};
  }

  // Recoverable VAT = confirmed VAT x approved recovery %, rounded. Null while VAT is unknown.
  function recoverable(vatMinor, pct) {
    if (vatMinor === null || vatMinor === undefined) return null;
    if (!pct) return 0;
    return roundDiv(vatMinor * Math.round(pct * 100), 10000);
  }

  // GBP equivalent using the stored rate (GBP per 1 unit of the expense currency). Null when the rate is missing.
  function toBase(minor, currency, fxRate) {
    if (minor === null || minor === undefined) return null;
    if (!currency || currency === 'GBP') return minor;
    var r = Number(fxRate);
    if (!fxRate || !isFinite(r) || r <= 0) return null;
    return Math.round(minor * r);
  }

  // Sum an expense's VAT allocations. vat is null if any allocation's VAT is unknown (or there are none).
  function sumAllocations(allocs) {
    var out = {net: 0, vat: 0, gross: 0};
    if (!allocs || !allocs.length) return {net: null, vat: null, gross: null};
    allocs.forEach(function (a) {
      out.gross += a.grossMinor || 0;
      if (out.vat !== null) out.vat = a.vatMinor === null || a.vatMinor === undefined ? null : out.vat + a.vatMinor;
      if (out.net !== null) out.net = a.netMinor === null || a.netMinor === undefined ? null : out.net + a.netMinor;
    });
    return out;
  }

  // Does a header gross reconcile to its parts within one penny?
  function reconciles(a, b) {
    if (a === null || b === null || a === undefined || b === undefined) return true;
    return Math.abs(a - b) <= 1;
  }

  // An expense counts towards spending only when confirmed (not draft, not void). Refunds are negative already.
  function counts(e) {
    return !!e && e.status === 'confirmed';
  }

  // FIN-01 totals over a list of expenses: confirmed only, in GBP; unresolved FX listed, not added.
  function totals(list) {
    var t = {
      count: 0,
      gross: 0,
      net: 0,
      vat: 0,
      recoverable: 0,
      refunds: 0,
      unknownVat: 0,
      fxMissing: 0,
      fxMissingItems: [],
      missingEvidence: 0,
      uncategorised: 0
    };
    (list || []).forEach(function (e) {
      if (!counts(e)) return;
      t.count++;
      var g = e.baseGrossMinor !== undefined ? e.baseGrossMinor : toBase(e.grossMinor, e.currency, e.fxRate);
      if (g === null || g === undefined) {
        t.fxMissing++;
        t.fxMissingItems.push({id: e.id, currency: e.currency, grossMinor: e.grossMinor});
      } else {
        t.gross += g;
        if (g < 0) t.refunds += g;
        var bv = e.vatMinor === null || e.vatMinor === undefined ? null : toBase(e.vatMinor, e.currency, e.fxRate);
        if (bv === null) t.unknownVat++;
        else t.vat += bv;
        t.net += bv === null ? g : g - bv;
        var r = e.recoverableMinor;
        if (r !== null && r !== undefined) t.recoverable += toBase(r, e.currency, e.fxRate) || 0;
      }
      if (!e.docIds || !e.docIds.length) t.missingEvidence++;
      if (!e.categoryId) t.uncategorised++;
    });
    return t;
  }

  // Percentage change; null when the earlier figure is zero (FIN-01)
  function pctChange(now, before) {
    if (!before) return null;
    return ((now - before) / Math.abs(before)) * 100;
  }

  // ---- dates (dd/mm/yyyy on screen, ISO YYYY-MM-DD stored) ----
  function iso(d) {
    return (
      d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
    );
  }
  function todayIso() {
    return iso(new Date());
  }
  function ukDate(s) {
    if (!s) return '';
    var p = s.split('-');
    return p[2] + '/' + p[1] + '/' + p[0];
  }
  var MONTHS = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December'
  ];
  var MON = MONTHS.map(function (m) {
    return m.slice(0, 3);
  });
  function monthStart(isoDate) {
    return isoDate.slice(0, 8) + '01';
  }
  function monthEnd(isoDate) {
    var y = +isoDate.slice(0, 4),
      m = +isoDate.slice(5, 7);
    return iso(new Date(y, m, 0));
  }
  function addMonths(isoDate, n) {
    var y = +isoDate.slice(0, 4),
      m = +isoDate.slice(5, 7) - 1 + n;
    return iso(new Date(y, m, 1));
  }
  function monthLabel(isoDate) {
    return MONTHS[+isoDate.slice(5, 7) - 1] + ' ' + isoDate.slice(0, 4);
  }
  // "1 Dec – 31 Dec 2026"
  function periodLabel(a, b) {
    var da = +a.slice(8, 10),
      db = +b.slice(8, 10);
    var ma = MON[+a.slice(5, 7) - 1],
      mb = MON[+b.slice(5, 7) - 1];
    var ya = a.slice(0, 4),
      yb = b.slice(0, 4);
    return da + ' ' + ma + (ya !== yb ? ' ' + ya : '') + ' – ' + db + ' ' + mb + ' ' + yb;
  }
  // "dd/mm/yyyy" or "yyyy-mm-dd" or "d/m/yy" -> ISO, or null
  function parseDate(s) {
    if (!s) return null;
    s = String(s).trim();
    var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return valid(+m[1], +m[2], +m[3]);
    m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/);
    if (m) {
      var y = +m[3];
      if (y < 100) y += 2000;
      return valid(y, +m[2], +m[1]);
    }
    return null;
    function valid(y, mo, d) {
      var dt = new Date(y, mo - 1, d);
      return dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d ? iso(dt) : null;
    }
  }

  // RFC 4122 v4 id
  function uuid() {
    if (root.crypto && root.crypto.randomUUID) return root.crypto.randomUUID();
    var b = new Uint8Array(16);
    (root.crypto || require('crypto').webcrypto).getRandomValues(b);
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map
      .call(b, function (x) {
        return x.toString(16).padStart(2, '0');
      })
      .join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }

  // merchant names compared without case, punctuation or "Ltd"
  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/\b(ltd|limited|plc|llp|inc|uk)\b/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  var Money = {
    roundDiv: roundDiv,
    parseMinor: parseMinor,
    plain: plain,
    fmt: fmt,
    parseRateBp: parseRateBp,
    vatFromNet: vatFromNet,
    vatFromGross: vatFromGross,
    recoverable: recoverable,
    toBase: toBase,
    sumAllocations: sumAllocations,
    reconciles: reconciles,
    counts: counts,
    totals: totals,
    pctChange: pctChange,
    iso: iso,
    todayIso: todayIso,
    ukDate: ukDate,
    MONTHS: MONTHS,
    MON: MON,
    monthStart: monthStart,
    monthEnd: monthEnd,
    addMonths: addMonths,
    monthLabel: monthLabel,
    periodLabel: periodLabel,
    parseDate: parseDate,
    uuid: uuid,
    norm: norm
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = Money;
  else root.Money = Money;
})(typeof window !== 'undefined' ? window : globalThis);
