/* Xpense Trak: the Ask tab, a quiet assistant (Claude via the Supabase function xpense-read, mode "ask").
   You type a request (or attach a receipt photo); Claude answers or asks the app to run a tool. Tools run here, on
   your own records, and change nothing by themselves:
     query_expenses   totals, groups and lines, from Exports.select() and Money.totals() (the same as Analytics)
     draft_expense    opens New Expense filled in (with the photo) for you to check and Save
     propose_changes  shows suggested edits; each is applied only when you tap Accept
     show_expenses    lists expenses under the answer, each tappable
     open_export      opens the Export screen set up for a log or dates
   Sent to Claude: your request, the lists below (names of businesses, logs, categories, payments, clients) and the
   results of the tools it asks for. The conversation is kept on this device only. */
(function () {
  'use strict';
  var esc = XT.esc;
  var MAX_STEPS = 6; // tool rounds per request

  var Ask = {msgs: [], items: [], photos: [], busy: false, loaded: false, view: null};

  // ---- keeping the conversation (this device only; photos are not kept) ----
  function key() {
    return 'ask:' + (Store.user ? Store.user.id : 'anon');
  }
  function load() {
    if (Ask.loaded) return Promise.resolve();
    return KV.get('kv', key()).then(function (v) {
      Ask.loaded = true;
      if (v) {
        Ask.msgs = v.msgs || [];
        Ask.items = v.items || [];
      }
    });
  }
  function keep() {
    KV.set('kv', key(), {msgs: stripImages(Ask.msgs).slice(-60), items: Ask.items.slice(-80)}).catch(function () {});
  }
  // older photos are replaced by a note, so each request sends only its own photo
  function stripImages(msgs) {
    return msgs.map(function (m) {
      if (!Array.isArray(m.content)) return m;
      return {
        role: m.role,
        content: m.content.map(function (b) {
          return b.type === 'image' || b.type === 'document' ? {type: 'text', text: '[Receipt photo attached]'} : b;
        })
      };
    });
  }

  // ---- what Claude is told about the account (names only) ----
  function context() {
    var today = Money.todayIso();
    var line = function (col, f) {
      return XT.active(col).map(f).join('; ') || 'none';
    };
    var logs = Store.all('logs')
      .sort(function (a, b) {
        return b.start.localeCompare(a.start);
      })
      .slice(0, 40)
      .map(function (l) {
        return l.id + ' | ' + l.name + ' | ' + l.start + ' to ' + l.end + ' | ' + l.status;
      });
    return [
      'Today: ' + today + ' (' + new Date(today + 'T12:00').toLocaleDateString('en-GB', {weekday: 'long'}) + ').',
      'Businesses: ' +
        line('entities', function (e) {
          var d = (e.defaults || {}).vatCodeId;
          return (
            e.name +
            ' (' +
            (e.type === 'personal' ? 'personal' : 'business') +
            (e.vatRegistered ? ', VAT registered' : '') +
            ', default VAT ' +
            (d ? XT.nameOf('vatcodes', d) : 'Standard 20%') +
            ')'
          );
        }) +
        '.',
      'Logs (id | name | period | status), newest first:\n' + logs.join('\n'),
      'Categories: ' +
        line('categories', function (c) {
          return c.name + (c.parentId ? ' (in ' + XT.nameOf('categories', c.parentId) + ')' : '');
        }) +
        '.',
      'Payment methods: ' +
        line('payments', function (r) {
          return r.name;
        }) +
        '.',
      'Clients / projects: ' +
        line('clients', function (r) {
          return r.name;
        }) +
        '.',
      'VAT rates: ' +
        line('vatcodes', function (c) {
          var r = XT.vatRateOn(c.id, today);
          return c.name + (r !== null ? ' ' + r / 100 + '%' : '');
        }) +
        '.'
    ].join('\n');
  }

  // ---- matching names Claude uses to records ----
  function find(col, name) {
    if (!name) return null;
    var byId = Store.get(col, name);
    if (byId) return byId;
    var n = Money.norm(name);
    var all = Store.all(col).filter(function (r) {
      return !r.archived || col === 'logs';
    });
    var label = function (r) {
      return r.name || r.text || '';
    };
    return (
      all.filter(function (r) {
        return (
          Money.norm(label(r)) === n ||
          (r.aliases || []).some(function (a) {
            return Money.norm(a) === n;
          })
        );
      })[0] ||
      all.filter(function (r) {
        return Money.norm(label(r)).indexOf(n) === 0;
      })[0] ||
      all.filter(function (r) {
        return n && Money.norm(label(r)).indexOf(n) >= 0;
      })[0] ||
      null
    );
  }

  // ---- the tools ----
  function lineOf(e) {
    var l = XT.get('logs', e.logId);
    return {
      id: e.id,
      date: e.date,
      merchant: e.merchantName || '',
      description: e.description || '',
      category: XT.nameOf('categories', e.categoryId, 'Uncategorised'),
      payment: XT.nameOf('payments', e.paymentId),
      client: XT.nameOf('clients', e.clientId),
      amount: Csv.money(e.grossMinor) + (e.currency && e.currency !== 'GBP' ? ' ' + e.currency : ''),
      vat: e.vatMinor === null || e.vatMinor === undefined ? 'unknown' : Csv.money(e.vatMinor),
      log: l ? l.name : '',
      receipt: !!(e.docIds || []).length,
      status: e.status
    };
  }
  function queryExpenses(a) {
    var problems = [];
    var f = {
      basis: 'date',
      from: a.from || '1900-01-01',
      to: a.to || '2999-12-31',
      status: a.status === 'drafts' ? 'draft' : 'confirmed'
    };
    if (a.log) {
      var l = find('logs', a.log);
      if (!l) problems.push('No log called "' + a.log + '".');
      else {
        f.basis = 'log';
        f.logId = l.id;
      }
    }
    [
      ['entity', 'entities', 'entityId'],
      ['category', 'categories', 'categoryId'],
      ['client', 'clients', 'clientId'],
      ['payment', 'payments', 'paymentId']
    ].forEach(function (x) {
      if (!a[x[0]]) return;
      var r = find(x[1], a[x[0]]);
      if (r) f[x[2]] = r.id;
      else problems.push('No ' + x[0] + ' called "' + a[x[0]] + '".');
    });
    if (problems.length) return {error: problems.join(' '), hint: 'Use a name from the lists.'};
    var list = Exports.select(f).filter(function (e) {
      if (a.merchant && Money.norm(e.merchantName).indexOf(Money.norm(a.merchant)) < 0) return false;
      if (a.no_receipt && (e.docIds || []).length) return false;
      if (a.search) {
        var t = Money.norm([e.description, e.merchantName, e.notes, e.invoiceNumber].join(' '));
        if (
          !Money.norm(a.search)
            .split(' ')
            .every(function (w) {
              return t.indexOf(w) >= 0;
            })
        )
          return false;
      }
      return true;
    });
    var t = Money.totals(list);
    var out = {
      filters:
        Exports.describe(f) +
        (a.merchant ? ' · merchant contains "' + a.merchant + '"' : '') +
        (a.search ? ' · words "' + a.search + '"' : '') +
        (a.no_receipt ? ' · without receipt' : ''),
      count: list.length,
      totals_gbp: {
        gross: Money.fmt(t.gross),
        net: Money.fmt(t.net),
        vat: Money.fmt(t.vat),
        recoverable_vat: Money.fmt(t.recoverable),
        refunds: Money.fmt(t.refunds)
      },
      unknown_vat: t.unknownVat,
      without_receipt: t.missingEvidence,
      left_out_no_exchange_rate: t.fxMissing
    };
    var g = a.group_by && a.group_by !== 'none' ? a.group_by : null;
    if (g) {
      var keyOf = {
        category: function (e) {
          return XT.nameOf('categories', e.categoryId, 'Uncategorised');
        },
        merchant: function (e) {
          return e.merchantName || 'No merchant';
        },
        client: function (e) {
          return XT.nameOf('clients', e.clientId, 'No client');
        },
        payment: function (e) {
          return XT.nameOf('payments', e.paymentId, 'Not set');
        },
        month: function (e) {
          return e.date.slice(0, 7);
        },
        entity: function (e) {
          return XT.nameOf('entities', e.entityId);
        },
        log: function (e) {
          return XT.nameOf('logs', e.logId);
        }
      }[g];
      var groups = {};
      list.forEach(function (e) {
        var k = keyOf(e);
        (groups[k] = groups[k] || []).push(e);
      });
      out.groups = Object.keys(groups)
        .map(function (k) {
          var gt = Money.totals(groups[k]);
          return {name: k, count: groups[k].length, gross: gt.gross, vat: gt.vat};
        })
        .sort(function (x, y) {
          return g === 'month' ? x.name.localeCompare(y.name) : y.gross - x.gross;
        })
        .map(function (x) {
          return {name: x.name, count: x.count, gross: Money.fmt(x.gross), vat: Money.fmt(x.vat)};
        });
    }
    var n = Math.max(0, Math.min(100, a.limit === undefined ? 25 : Number(a.limit) || 0));
    out.lines = list
      .sort(function (x, y) {
        return y.date.localeCompare(x.date);
      })
      .slice(0, n)
      .map(lineOf);
    if (list.length > n) out.more_lines_not_shown = list.length - n;
    return out;
  }

  function draftExpense(a) {
    var ent = a.entity ? find('entities', a.entity) : null;
    var log = a.log ? find('logs', a.log) : null;
    if (log && log.status !== 'active')
      return {error: log.name + ' is archived; restore it first or choose another log.'};
    if (!log) {
      var month = (Money.parseDate(a.date) || Money.todayIso()).slice(0, 7);
      var cands = XT.logsActive().filter(function (l) {
        return !ent || l.entityId === ent.id;
      });
      log =
        cands.filter(function (l) {
          return l.start.slice(0, 7) <= month && l.end.slice(0, 7) >= month;
        })[0] ||
        XT.get('logs', Store.settings().lastLogId) ||
        cands[0];
    }
    var d = {
      fields: {
        date: a.date,
        total: a.total,
        currency: a.currency,
        vat: a.vat,
        merchant: a.merchant,
        description: a.description,
        invoiceNumber: a.invoiceNumber,
        documentType: a.documentType,
        lines: a.lines
      },
      confidence: a.confidence || {},
      docs: Ask.lastPhotos.slice(),
      notes: a.notes || ''
    };
    var missing = [];
    [
      ['category', 'categories', 'categoryId'],
      ['payment', 'payments', 'paymentId'],
      ['client', 'clients', 'clientId']
    ].forEach(function (x) {
      if (!a[x[0]]) return;
      var r = find(x[1], a[x[0]]);
      if (r) d[x[2]] = r.id;
      else missing.push(x[0] + ' "' + a[x[0]] + '"');
    });
    Expense.open({logId: log && log.id, draft: d});
    Ask.lastPhotos = [];
    return {
      result:
        'The New Expense form is open in ' +
        (log ? log.name : 'the default log') +
        ' for the owner to check and save. Nothing is saved yet.',
      not_found: missing.length ? 'Not in the lists, left blank: ' + missing.join(', ') : undefined,
      card: {
        type: 'draft',
        text:
          (a.merchant || 'Expense') +
          ' · ' +
          (a.total === null || a.total === undefined ? '' : Money.fmt(Money.parseMinor(a.total))),
        draft: d,
        logId: log && log.id
      }
    };
  }

  var FIELD = {
    category: ['categories', 'categoryId', 'Category'],
    payment: ['payments', 'paymentId', 'Payment'],
    client: ['clients', 'clientId', 'Client'],
    log: ['logs', 'logId', 'Log']
  };
  function proposeChanges(a) {
    var ok = [],
      bad = [];
    (a.changes || []).slice(0, 50).forEach(function (c) {
      var e = Store.get('expenses', c.expense_id);
      if (!e) return bad.push('no expense ' + c.expense_id);
      var log = XT.get('logs', e.logId);
      if (log && log.status !== 'active') return bad.push(c.expense_id + ' is in an archived log');
      var ch = {id: Money.uuid(), expenseId: e.id, field: c.field, reason: c.reason || '', state: 'open'};
      var m = FIELD[c.field];
      if (m) {
        var r = find(m[0], c.value);
        if (!r) return bad.push(c.field + ' "' + c.value + '" not found');
        ch.value = r.id;
        ch.label = r.name;
        ch.from = XT.nameOf(m[0], e[m[1]], 'None');
      } else if (['description', 'merchant', 'notes'].indexOf(c.field) >= 0) {
        ch.value = String(c.value).slice(0, 120);
        ch.label = ch.value;
        ch.from = (c.field === 'merchant' ? e.merchantName : e[c.field]) || 'None';
      } else return bad.push('field ' + c.field + ' can’t be changed');
      ok.push(ch);
    });
    return {
      result:
        ok.length +
        ' suggestion' +
        (ok.length === 1 ? ' is' : 's are') +
        ' shown to the owner to accept or reject. Nothing is changed yet.',
      skipped: bad.length ? bad.join('; ') : undefined,
      card: ok.length ? {type: 'changes', changes: ok} : null
    };
  }
  function applyChange(ch) {
    var e = Store.get('expenses', ch.expenseId);
    if (!e) throw new Error('That expense no longer exists.');
    var why = 'Assistant: ' + ch.reason;
    if (ch.field === 'log') return Logs.moveNow([e.id], ch.value, why);
    if (FIELD[ch.field]) e[FIELD[ch.field][1]] = ch.value;
    else if (ch.field === 'merchant') {
      var m = find('merchants', ch.value);
      e.merchantId = m ? m.id : null;
      e.merchantName = m ? m.name : ch.value;
    } else e[ch.field] = ch.value;
    Store.put('expenses', e.id, e, 'edit', why);
  }

  function showExpenses(a) {
    var ids = (a.expense_ids || []).filter(function (id) {
      return Store.get('expenses', id);
    });
    return {
      result: 'Shown ' + ids.length + ' expenses to the owner.',
      card: {type: 'list', title: a.title || 'Expenses', ids: ids.slice(0, 100)}
    };
  }
  function openExport(a) {
    var init = {};
    if (a.basis === 'log' || a.log) {
      var l = find('logs', a.log);
      if (!l) return {error: 'No log called "' + a.log + '".'};
      init.logId = l.id;
    } else {
      init.filters = {basis: 'date', from: a.from || Money.monthStart(Money.todayIso()), to: a.to || Money.todayIso()};
      var en = a.entity && find('entities', a.entity);
      if (en) init.filters.entityId = en.id;
    }
    Exports.open(init);
    return {result: 'The Export screen is open for the owner to check and download.'};
  }
  var TOOLS = {
    query_expenses: queryExpenses,
    draft_expense: draftExpense,
    propose_changes: proposeChanges,
    show_expenses: showExpenses,
    open_export: openExport
  };

  // ---- one request: ask, run any tools, ask again, until Claude answers ----
  function send(text) {
    if (Ask.busy) return;
    var s = Store.settings();
    if (!s.askConsent)
      return XT.confirmBox({
        title: 'Use the Assistant?',
        text: 'Your request, the names of your businesses, logs and lists, and the expense lines it looks up are sent through your Supabase function to Anthropic’s Claude. Receipt photos only when you attach one. Nothing changes without your tap. Up to 30 requests a day; about 1–2p each from your Claude API credit.',
        ok: 'Turn On'
      }).then(function (y) {
        if (!y) return;
        s.askConsent = true;
        s.askConsentAt = new Date().toISOString();
        Store.put('settings', 'owner', s);
        send(text);
      });
    var photos = Ask.photos.slice();
    if (!text.trim() && !photos.length) return;
    Ask.busy = true;
    Ask.photos = [];
    Ask.items.push({role: 'user', text: text.trim(), photos: photos.length});
    draw();
    Promise.all(photos.map(Files.forReading))
      .then(function (files) {
        var content = files.map(function (f) {
          return f.type === 'application/pdf'
            ? {type: 'document', source: {type: 'base64', media_type: f.type, data: f.data}}
            : {type: 'image', source: {type: 'base64', media_type: f.type, data: f.data}};
        });
        content.push({type: 'text', text: text.trim() || 'Log this receipt.'});
        Ask.lastPhotos = photos.length ? photos : Ask.lastPhotos || [];
        Ask.msgs = stripImages(Ask.msgs);
        Ask.msgs.push({role: 'user', content: content});
        return step(true, 0);
      })
      .catch(function (e) {
        Ask.items.push({role: 'note', text: 'Couldn’t ask: ' + (e.message || e)});
        // keep the conversation valid: drop the unanswered request
        if (Ask.msgs.length && Ask.msgs[Ask.msgs.length - 1].role === 'user') Ask.msgs.pop();
      })
      .then(function () {
        Ask.busy = false;
        keep();
        draw();
      });
  }
  function step(turn, n) {
    return Store.client.functions
      .invoke('xpense-read', {body: {mode: 'ask', turn: turn, messages: Ask.msgs, context: context(), limit: 30}})
      .then(function (r) {
        if (r.error)
          return Promise.resolve(r.error.context && r.error.context.json ? r.error.context.json() : {}).then(
            function (j) {
              throw new Error((j && j.message) || r.error.message);
            }
          );
        var content = (r.data && r.data.content) || [];
        Ask.msgs.push({role: 'assistant', content: content});
        var results = [];
        // text said on the way to a tool call ("I'll use 1 Jan to 5 Dec…") is a quiet working note, not an answer
        var working = content.some(function (b) {
          return b.type === 'tool_use';
        });
        content.forEach(function (b) {
          if (b.type === 'text' && b.text.trim())
            Ask.items.push({role: working ? 'working' : 'assistant', text: b.text});
          if (b.type !== 'tool_use') return;
          var out;
          try {
            out = TOOLS[b.name] ? TOOLS[b.name](b.input || {}) : {error: 'Unknown tool ' + b.name};
          } catch (e) {
            out = {error: e.message};
          }
          if (out && out.card) Ask.items.push({role: 'card', card: out.card});
          if (out) delete out.card;
          results.push({
            type: 'tool_result',
            tool_use_id: b.id,
            content: JSON.stringify(out),
            is_error: !!(out && out.error)
          });
        });
        draw();
        if (!results.length) return;
        Ask.msgs.push({role: 'user', content: results});
        if (n + 1 >= MAX_STEPS) {
          Ask.items.push({role: 'note', text: 'Stopped after ' + MAX_STEPS + ' steps.'});
          Ask.msgs.push({role: 'assistant', content: [{type: 'text', text: '(Stopped.)'}]});
          return;
        }
        return step(false, n + 1);
      });
  }

  // ---- the screen ----
  // a markdown table -> a real table (numbers right-aligned)
  function tableHtml(rows) {
    // the markdown alignment row (---:) says which columns are right-aligned
    var alignRow = rows.filter(function (r) {
      return /^\s*\|?\s*:?-{2,}/.test(r);
    })[0];
    var rightCol = alignRow
      ? alignRow
          .replace(/^\s*\|/, '')
          .replace(/\|\s*$/, '')
          .split('|')
          .map(function (c) {
            return /-:\s*$/.test(c);
          })
      : [];
    var cells = rows
      .filter(function (r) {
        return !/^\s*\|?\s*:?-{2,}/.test(r);
      })
      .map(function (r) {
        return r
          .replace(/^\s*\|/, '')
          .replace(/\|\s*$/, '')
          .split('|')
          .map(function (c) {
            return c.trim();
          });
      });
    var num = function (c) {
      return /^[−\-–]?[£$€]?[\d,.]+%?$/.test(c.replace(/<\/?b>|\*\*/g, '').trim());
    };
    // a column is numeric when most of its body cells are numbers; its heading then lines up on the right too
    var numCol = (cells[0] || []).map(function (_, j) {
      var body = cells.slice(1).filter(function (r) {
        return r[j];
      });
      return (
        rightCol[j] ||
        (body.length > 0 &&
          body.filter(function (r) {
            return num(r[j]);
          }).length *
            2 >
            body.length)
      );
    });
    return (
      '<div class="tbl-wrap"><table class="ask-t">' +
      cells
        .map(function (r, i) {
          var tag = i ? 'td' : 'th';
          return (
            '<tr>' +
            r
              .map(function (c, j) {
                return (
                  '<' +
                  tag +
                  (numCol[j] ? ' class="n"' : '') +
                  '>' +
                  c.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>') +
                  '</' +
                  tag +
                  '>'
                );
              })
              .join('') +
            '</tr>'
          );
        })
        .join('') +
      '</table></div>'
    );
  }
  function md(t) {
    // pull tables out first
    var src = esc(t).split('\n'),
      lines = [],
      tbl = [];
    src.forEach(function (l) {
      if (/^\s*\|.*\|\s*$/.test(l)) return tbl.push(l);
      if (tbl.length) {
        lines.push('\u0000' + tableHtml(tbl));
        tbl = [];
      }
      lines.push(l);
    });
    if (tbl.length) lines.push('\u0000' + tableHtml(tbl));
    return mdLines(lines);
  }
  function mdLines(lines) {
    var out = '',
      inList = false;
    lines.forEach(function (l) {
      if (l.charAt(0) === '\u0000') {
        if (inList) {
          out += '</ul>';
          inList = false;
        }
        out += l.slice(1);
        return;
      }
      var b = l.match(/^\s*[-•*]\s+(.*)/);
      if (b && !inList) {
        out += '<ul>';
        inList = true;
      }
      if (!b && inList) {
        out += '</ul>';
        inList = false;
      }
      var body = (b ? b[1] : l).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
      out += b ? '<li>' + body + '</li>' : body ? '<p>' + body + '</p>' : '';
    });
    return out + (inList ? '</ul>' : '');
  }
  function cardHtml(c, i) {
    if (c.type === 'draft')
      return (
        '<div class="card ask-card"><b>Ready to Check</b><p class="small muted">' +
        esc(c.text) +
        '</p><button class="btn" data-reopen="' +
        i +
        '">Open Again</button></div>'
      );
    if (c.type === 'list')
      return (
        '<div class="card ask-card"><b>' +
        esc(c.title) +
        '</b><div class="list" style="margin:8px 0 0">' +
        c.ids
          .map(function (id) {
            var e = Store.get('expenses', id);
            return e ? Logs.expRow(e) : '';
          })
          .join('') +
        '</div></div>'
      );
    if (c.type === 'changes') {
      var open = c.changes.filter(function (x) {
        return x.state === 'open';
      }).length;
      return (
        '<div class="card ask-card"><b>Suggested Changes</b>' +
        c.changes
          .map(function (x, j) {
            var e = Store.get('expenses', x.expenseId);
            var name = e
              ? (e.merchantName || e.description || 'Expense') +
                ', ' +
                Money.ukDate(e.date) +
                ', ' +
                Money.fmt(e.grossMinor, e.currency)
              : 'Expense';
            return (
              '<div class="ask-change"><div class="small"><b>' +
              esc(name) +
              '</b><br>' +
              esc(x.field[0].toUpperCase() + x.field.slice(1)) +
              ': ' +
              esc(x.from) +
              ' → <b>' +
              esc(x.label) +
              '</b>' +
              (x.reason ? '<br><span class="muted">' + esc(x.reason) + '</span>' : '') +
              '</div>' +
              (x.state === 'open'
                ? '<div class="btns"><button class="btn" data-ch="' +
                  i +
                  ':' +
                  j +
                  ':no">Reject</button><button class="btn primary" data-ch="' +
                  i +
                  ':' +
                  j +
                  ':yes">Accept</button></div>'
                : '<span class="badge ' +
                  (x.state === 'done' ? 'ok' : '') +
                  '">' +
                  (x.state === 'done' ? 'Accepted' : x.state === 'no' ? 'Rejected' : esc(x.state)) +
                  '</span>') +
              '</div>'
            );
          })
          .join('') +
        (open > 1 ? '<button class="btn primary wide" data-chall="' + i + '">Accept All ' + open + '</button>' : '') +
        '</div>'
      );
    }
    return '';
  }

  function render(view) {
    Ask.view = view;
    load().then(draw);
  }
  function draw() {
    var view = Ask.view;
    if (!view || !document.body.contains(view)) return;
    var h =
      '<div class="head"><div style="flex:1"><div class="eyebrow">Xpense Trak</div><h1>Ask</h1></div>' +
      (Ask.items.length ? '<button class="btn ghost" data-clear="1">Clear</button>' : '') +
      '</div><div class="ask-log">';
    if (!Ask.items.length)
      h +=
        '<p class="muted ask-intro">Ask a question or say what to do: “What did I spend on client meals this year?”, “Log this receipt for MoD” (with a photo), “Which expenses have no receipt?”. Nothing is saved or changed until you confirm.</p>';
    Ask.items.forEach(function (it, i) {
      if (it.role === 'user')
        h +=
          '<div class="bubble me">' +
          (it.photos
            ? '<div class="small">' +
              XT.icon('camera') +
              ' ' +
              it.photos +
              ' photo' +
              (it.photos === 1 ? '' : 's') +
              '</div>'
            : '') +
          esc(it.text) +
          '</div>';
      else if (it.role === 'assistant') h += '<div class="bubble ai">' + md(it.text) + '</div>';
      else if (it.role === 'working') h += '<p class="ask-working">' + esc(it.text) + '</p>';
      else if (it.role === 'note') h += '<p class="small msg">' + esc(it.text) + '</p>';
      else if (it.role === 'card') h += cardHtml(it.card, i);
    });
    if (Ask.busy) h += '<div class="bubble ai muted">Working…</div>';
    h +=
      '</div><div class="composer">' +
      (Ask.photos.length
        ? '<div class="small" style="width:100%">' +
          XT.icon('camera') +
          ' ' +
          Ask.photos.length +
          ' photo' +
          (Ask.photos.length === 1 ? '' : 's') +
          ' attached <button class="btn ghost" data-unphoto="1">Remove</button></div>'
        : '') +
      '<button class="icon-btn" data-photo="1" aria-label="Attach Receipt">' +
      XT.icon('camera') +
      '</button><input type="file" id="ask-file" accept="image/*,application/pdf" multiple hidden>' +
      '<textarea id="ask-text" rows="3" placeholder="Ask or Tell Me What to Do" enterkeyhint="send"></textarea>' +
      '<button class="btn primary" data-send="1"' +
      (Ask.busy ? ' disabled' : '') +
      '>Send</button></div>';
    var old = XT.$('#ask-text', view);
    var keepText = old ? old.value : '';
    view.innerHTML = h;
    var ta = XT.$('#ask-text', view);
    ta.value = keepText;
    if (!view._wired) wire(view);
    var log = XT.$('.ask-log', view);
    if (log) log.lastElementChild && log.lastElementChild.scrollIntoView({block: 'end'});
  }
  function wire(view) {
    view._wired = true;
    XT.onTap(
      view,
      '[data-send],[data-photo],[data-unphoto],[data-clear],[data-reopen],[data-ch],[data-chall],[data-exp]',
      function (b) {
        var d = b.dataset;
        if (d.exp) return Expense.open({id: d.exp});
        if (d.send) {
          var ta = XT.$('#ask-text', view);
          var t = ta.value;
          ta.value = '';
          return send(t);
        }
        if (d.photo) return XT.$('#ask-file', view).click();
        if (d.unphoto) {
          Ask.photos.forEach(Files.discard);
          Ask.photos = [];
          return draw();
        }
        if (d.clear)
          return XT.confirmBox({
            title: 'Clear the Conversation?',
            text: 'Only this chat is cleared; your expenses are not touched.',
            ok: 'Clear'
          }).then(function (y) {
            if (!y) return;
            Ask.msgs = [];
            Ask.items = [];
            keep();
            draw();
          });
        if (d.reopen) {
          var c = Ask.items[+d.reopen].card;
          return Expense.open({logId: c.logId, draft: c.draft});
        }
        if (d.ch || d.chall) {
          var idx = +(d.ch || d.chall).split(':')[0];
          var card = Ask.items[idx].card;
          var list = d.chall
            ? card.changes.filter(function (x) {
                return x.state === 'open';
              })
            : [card.changes[+d.ch.split(':')[1]]];
          var yes = d.chall || d.ch.split(':')[2] === 'yes';
          var before = [];
          list.forEach(function (x) {
            if (!yes) return (x.state = 'no');
            try {
              before.push(Store.get('expenses', x.expenseId));
              applyChange(x);
              x.state = 'done';
            } catch (e) {
              x.state = e.message;
            }
          });
          keep();
          draw();
          // Undo puts each expense back exactly as it was
          if (yes && before.length)
            XT.toast('Changed ' + before.length + ' expense' + (before.length === 1 ? '' : 's') + '.', function () {
              before.forEach(function (e) {
                if (e) Store.put('expenses', e.id, e, 'edit', 'Undo assistant change');
              });
              list.forEach(function (x) {
                if (x.state === 'done') x.state = 'open';
              });
              keep();
              draw();
            });
          return;
        }
      }
    );
    view.addEventListener('change', function (ev) {
      if (ev.target.id !== 'ask-file') return;
      var files = Array.prototype.slice.call(ev.target.files);
      ev.target.value = '';
      files
        .reduce(function (p, file) {
          return p.then(function () {
            return Files.take(file).then(function (r) {
              Ask.photos.push(r.doc);
            });
          });
        }, Promise.resolve())
        .catch(function (e) {
          XT.toast(e.message);
        })
        .then(draw);
    });
    view.addEventListener('keydown', function (ev) {
      if (ev.target.id === 'ask-text' && ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        var t = ev.target.value;
        ev.target.value = '';
        send(t);
      }
    });
  }

  Ask.lastPhotos = [];
  window.Assistant = {render: render, send: send, tools: TOOLS, context: context, state: Ask};
})();
