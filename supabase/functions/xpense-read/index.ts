// Xpense Trak's Claude function (Supabase Edge Function "xpense-read"). Two jobs:
//  - mode "read" (default), Read With Claude (spec CAP-02 / CAP-03): reads a receipt or invoice (up to 4 images,
//    or a PDF) and returns its details as strict JSON. Unknown values are null (never guessed); each key field has
//    a confidence and the text it was read from. The app checks the arithmetic again; you confirm before saving.
//  - mode "ask", the Ask tab's assistant: one step of a conversation. Claude answers or asks the app to run one of
//    the tools below. The app runs them on your device (queries over your own records, or opening a form or a
//    suggestion for you to confirm) and sends the result back. Nothing is ever changed here.
// Nothing is stored or logged by this function.
//
// Deploy: Supabase > Edge Functions > Deploy a new function > name it xpense-read > paste this file > Deploy.
// Uses the same secret as the coach function: ANTHROPIC_API_KEY. Optional secret XPENSE_MODEL (default
// claude-sonnet-5-5). Needs supabase/xpense-setup.sql to have been run (the daily limit).

const MODEL = Deno.env.get('XPENSE_MODEL') || 'claude-sonnet-5-5';
const HARD_LIMIT = 50; // most receipts a day, whatever the app asks for
const MAX_BYTES = 9_000_000; // base64 characters sent to Claude, in total

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {status, headers: {...CORS, 'Content-Type': 'application/json'}});
}

// ---------- what Claude is asked to return ----------
const num = {type: ['number', 'null']};
const str = {type: ['string', 'null']};
export const SCHEMA = {
  type: 'object',
  properties: {
    documentType: {type: 'string', enum: ['receipt', 'invoice', 'credit_note', 'other']},
    merchant: str,
    description: {
      type: ['string', 'null'],
      description: 'What was bought, in a few words, e.g. "Lunch", "Train ticket London to Bristol", "Printer ink"'
    },
    merchantAddress: str,
    supplierVatNumber: str,
    invoiceNumber: str,
    date: {type: ['string', 'null'], description: 'Transaction or tax point date as YYYY-MM-DD'},
    currency: {type: ['string', 'null'], description: 'ISO 4217 code, e.g. GBP'},
    subtotal: num,
    discount: num,
    total: {type: ['number', 'null'], description: 'Amount paid including VAT; negative for a refund or credit note'},
    vat: {
      type: 'array',
      description: 'One entry per VAT rate printed on the document. Empty if no VAT is shown.',
      items: {
        type: 'object',
        properties: {ratePercent: num, net: num, vat: num, gross: num},
        required: ['ratePercent', 'net', 'vat', 'gross']
      }
    },
    paymentHint: {type: ['string', 'null'], description: 'e.g. card, contactless, cash, as printed'},
    lines: {
      type: 'array',
      items: {
        type: 'object',
        properties: {description: str, quantity: num, unitPrice: num, total: num},
        required: ['description', 'quantity', 'unitPrice', 'total']
      }
    },
    confidence: {
      type: 'object',
      description: '0 to 1: how sure you are of each value',
      properties: {merchant: num, date: num, amount: num, vat: num},
      required: ['merchant', 'date', 'amount', 'vat']
    },
    evidence: {
      type: 'object',
      description: 'The exact text each value was read from',
      properties: {merchant: str, date: str, amount: str, vat: str},
      required: ['merchant', 'date', 'amount', 'vat']
    }
  },
  required: [
    'documentType',
    'merchant',
    'description',
    'date',
    'currency',
    'total',
    'vat',
    'lines',
    'confidence',
    'evidence'
  ]
};

const SYSTEM = `You read UK receipts and invoices for a bookkeeping app. Always answer by calling record_document once.
Rules:
- Copy values exactly as printed. If a value is not printed or not legible, use null. Never guess or calculate a value that is not printed.
- VAT: list only what the document prints (rate, net, VAT, gross per rate). Never work VAT out from the total yourself. If no VAT is printed, return an empty list.
- Dates as YYYY-MM-DD; UK documents use day/month order.
- total is the final amount paid or due, including VAT. For a refund or credit note make it negative.
- Amounts are plain numbers in the document's currency (12.5 not "£12.50").
- description: a short plain summary of what was bought (a few words), from the items on the document.
- confidence: below 0.8 whenever the print is faint, cut off, handwritten or ambiguous.`;

// ---------- tidy what came back: right types only, nothing extra ----------
function n(v: unknown): number | null {
  const x = typeof v === 'string' ? Number(v.replace(/[£$€,\s]/g, '')) : v;
  return typeof x === 'number' && isFinite(x) ? Math.round(x * 100) / 100 : null;
}
function s(v: unknown, max = 200): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
}
function c(v: unknown): number {
  const x = n(v);
  return x === null ? 0 : Math.max(0, Math.min(1, x));
}
export function clean(raw: Record<string, unknown>) {
  const conf = (raw.confidence || {}) as Record<string, unknown>;
  const ev = (raw.evidence || {}) as Record<string, unknown>;
  const date = s(raw.date, 10);
  return {
    fields: {
      documentType: ['receipt', 'invoice', 'credit_note', 'other'].includes(String(raw.documentType))
        ? raw.documentType
        : 'receipt',
      merchant: s(raw.merchant, 80),
      description: s(raw.description, 80),
      merchantAddress: s(raw.merchantAddress, 200),
      supplierVatNumber: s(raw.supplierVatNumber, 30),
      invoiceNumber: s(raw.invoiceNumber, 60),
      date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
      currency: s(raw.currency, 3)?.toUpperCase() || null,
      subtotal: n(raw.subtotal),
      discount: n(raw.discount),
      total: n(raw.total),
      vat: (Array.isArray(raw.vat) ? raw.vat : []).slice(0, 6).map((v: Record<string, unknown>) => ({
        ratePercent: n(v.ratePercent),
        net: n(v.net),
        vat: n(v.vat),
        gross: n(v.gross)
      })),
      paymentHint: s(raw.paymentHint, 40),
      lines: (Array.isArray(raw.lines) ? raw.lines : []).slice(0, 60).map((l: Record<string, unknown>) => ({
        description: s(l.description, 120),
        quantity: n(l.quantity),
        unitPrice: n(l.unitPrice),
        total: n(l.total)
      }))
    },
    confidence: {merchant: c(conf.merchant), date: c(conf.date), amount: c(conf.amount), vat: c(conf.vat)},
    evidence: {merchant: s(ev.merchant), date: s(ev.date), amount: s(ev.amount), vat: s(ev.vat)}
  };
}

async function rpc(url: string, anon: string, auth: string, fn: string, args: unknown) {
  const r = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {apikey: anon, Authorization: auth, 'Content-Type': 'application/json'},
    body: JSON.stringify(args)
  });
  if (!r.ok) throw new Error(`${fn} failed (${r.status})`);
  return r.json();
}

// ---------- the assistant (mode "ask") ----------
const ASK_SYSTEM = `You are the assistant inside Xpense Trak, the owner's expense app (UK, GBP, British English).
Be quiet and practical: do what is asked, answer in a sentence or a short list, no greetings, no coaching, no
suggestions nobody asked for. Write money as £1,234.56 and dates as 5 Dec 2026.
- Figures: always get them with query_expenses; never estimate or do sums the tool has not done. Say which
  period and filters you used.
- Logging a receipt or an expense: call draft_expense. It opens the New Expense form filled in for the owner to
  check and save, so say it is ready to check, never that it is saved. With a photo, copy what is printed:
  amounts and VAT exactly as printed, null if not shown; never work VAT out yourself.
- Changing records (category, payment, client, description, merchant, log, notes): call propose_changes. The
  owner accepts each change; never say anything has been changed.
- To let the owner see the expenses behind an answer, call show_expenses with their ids.
- To prepare an export, call open_export.
- Use only the names in the lists below for businesses, logs, categories, payment methods and clients; if a name
  doesn't match, ask.`;

const filt = {
  from: {type: 'string', description: 'YYYY-MM-DD, inclusive'},
  to: {type: 'string', description: 'YYYY-MM-DD, inclusive'},
  entity: {type: 'string', description: 'Business or Personal name'},
  log: {type: 'string', description: 'Log name or id (log basis: everything in that log)'},
  category: str,
  merchant: {type: ['string', 'null'], description: 'Part of a merchant name'},
  client: str,
  payment: str,
  search: {type: ['string', 'null'], description: 'Words in the description, merchant or notes'}
};
const ASK_TOOLS = [
  {
    name: 'query_expenses',
    description:
      'Totals and expense lines from the owner’s records (confirmed expenses unless status says drafts). Refunds are negative and netted off. Returns count, totals, optional groups and up to 100 lines.',
    input_schema: {
      type: 'object',
      properties: {
        ...filt,
        status: {type: 'string', enum: ['confirmed', 'drafts']},
        no_receipt: {type: 'boolean', description: 'Only expenses without a receipt'},
        group_by: {
          type: 'string',
          enum: ['none', 'category', 'merchant', 'client', 'payment', 'month', 'entity', 'log']
        },
        limit: {type: 'number', description: 'Lines to return, 0–100 (default 25)'}
      }
    }
  },
  {
    name: 'draft_expense',
    description:
      'Open the New Expense form filled in with these details (and the photo the owner attached, if any) for the owner to check and save.',
    input_schema: {
      type: 'object',
      properties: {
        log: {type: ['string', 'null'], description: 'Log name or id; default: the current month for the business'},
        entity: str,
        date: {type: ['string', 'null'], description: 'YYYY-MM-DD'},
        total: {type: ['number', 'null'], description: 'Amount including VAT; negative for a refund'},
        currency: str,
        vat: SCHEMA.properties.vat,
        merchant: str,
        description: str,
        category: str,
        payment: str,
        client: str,
        notes: str,
        invoiceNumber: str,
        documentType: SCHEMA.properties.documentType,
        lines: SCHEMA.properties.lines,
        confidence: SCHEMA.properties.confidence
      },
      required: ['date', 'total', 'merchant', 'description']
    }
  },
  {
    name: 'propose_changes',
    description: 'Suggest changes to existing expenses. The owner accepts or rejects each one.',
    input_schema: {
      type: 'object',
      properties: {
        changes: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              expense_id: {type: 'string'},
              field: {
                type: 'string',
                enum: ['category', 'payment', 'client', 'description', 'merchant', 'log', 'notes']
              },
              value: {type: 'string', description: 'The new value (a name from the lists, or text)'},
              reason: {type: 'string'}
            },
            required: ['expense_id', 'field', 'value', 'reason']
          }
        }
      },
      required: ['changes']
    }
  },
  {
    name: 'show_expenses',
    description: 'Show the owner a list of expenses (by id) under your answer, each one tappable.',
    input_schema: {
      type: 'object',
      properties: {title: {type: 'string'}, expense_ids: {type: 'array', items: {type: 'string'}}},
      required: ['title', 'expense_ids']
    }
  },
  {
    name: 'open_export',
    description: 'Open the Export screen set up for a log or a date range, for the owner to check and download.',
    input_schema: {
      type: 'object',
      properties: {basis: {type: 'string', enum: ['log', 'date']}, log: str, from: str, to: str, entity: str}
    }
  }
];

// Only well-formed conversation turns go to Claude; images only from the owner, within the size limit
function askMessages(raw: unknown) {
  const out: {role: string; content: unknown}[] = [];
  let bytes = 0;
  for (const m of (Array.isArray(raw) ? raw : []).slice(-40) as Record<string, unknown>[]) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const content = Array.isArray(m.content) ? m.content : [{type: 'text', text: String(m.content || '')}];
    for (const b of content as Record<string, unknown>[]) {
      const src = b && (b.source as Record<string, unknown>);
      if (src && typeof src.data === 'string') bytes += src.data.length;
    }
    out.push({role: m.role as string, content});
  }
  if (bytes > MAX_BYTES) throw new Error('too_big');
  return out;
}

async function claude(key: string, body: Record<string, unknown>) {
  if (/^claude-sonnet-5-5/.test(MODEL)) body.thinking = {type: 'between_tools'};
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
    body: JSON.stringify({model: MODEL, ...body})
  });
  if (r.ok) return {ok: true, data: await r.json()};
  const t = await r.text();
  const message =
    r.status === 401
      ? 'The Claude API key wasn’t accepted.'
      : /credit|billing|balance/i.test(t)
        ? 'Your Claude API credit has run out. Top up at console.anthropic.com.'
        : r.status === 429 || r.status === 529
          ? 'Claude is busy; try again in a minute.'
          : 'Claude couldn’t answer just now.';
  return {ok: false, status: r.status, message};
}

if (typeof Deno !== 'undefined' && Deno.serve)
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response('ok', {headers: CORS});
    if (req.method !== 'POST') return reply(405, {error: 'Use POST.'});
    const key = Deno.env.get('ANTHROPIC_API_KEY');
    if (!key) return reply(503, {error: 'not_configured', message: 'Add the ANTHROPIC_API_KEY secret in Supabase.'});
    const url = Deno.env.get('SUPABASE_URL')!,
      anon = Deno.env.get('SUPABASE_ANON_KEY')!,
      auth = req.headers.get('Authorization') || '';

    // 1. signed in?
    const u = await fetch(`${url}/auth/v1/user`, {headers: {apikey: anon, Authorization: auth}});
    if (!u.ok) return reply(401, {error: 'signed_out', message: 'Please sign in again.'});

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return reply(400, {error: 'bad_request', message: 'Bad request.'});
    }
    const ask = body.mode === 'ask';

    // 2. daily limit: each receipt read, and each question asked (not the tool steps that follow it)
    const limit = Math.min(HARD_LIMIT, Math.max(1, Number(body.limit) || (ask ? 30 : 10)));
    let used = 0;
    if (!ask || body.turn === true) {
      try {
        used = await rpc(url, anon, auth, 'xpense_take', {p_limit: limit});
      } catch {
        return reply(500, {error: 'usage_table', message: 'Run supabase/xpense-setup.sql in Supabase first.'});
      }
      if (used < 0)
        return reply(429, {
          error: 'limit',
          message: `You’ve reached today’s limit of ${limit}; it resets at midnight.`
        });
    }
    const refund = () => rpc(url, anon, auth, 'xpense_refund', {}).catch(() => {});

    // 3a. the assistant: one step
    if (ask) {
      let messages;
      try {
        messages = askMessages(body.messages);
      } catch {
        if (body.turn === true) await refund();
        return reply(413, {error: 'too_big', message: 'That’s too much to send at once; try one photo.'});
      }
      if (!messages.length) return reply(400, {error: 'bad_request', message: 'Nothing to answer.'});
      const context = String(body.context || '').slice(0, 60_000);
      const r = await claude(key, {
        max_tokens: 3000,
        system: ASK_SYSTEM + '\n\n' + context,
        tools: ASK_TOOLS,
        messages
      });
      if (!r.ok) {
        if (body.turn === true) await refund();
        return reply(502, {error: 'claude', message: r.message, status: r.status});
      }
      return reply(200, {content: r.data.content || [], stop_reason: r.data.stop_reason, model: MODEL, used, limit});
    }

    // 3b. Read With Claude: the files, images or one PDF
    const content: unknown[] = [];
    let bytes = 0;
    for (const f of (Array.isArray(body.files) ? body.files : []).slice(0, 4) as Record<string, unknown>[]) {
      if (!f || typeof f.data !== 'string') continue;
      bytes += f.data.length;
      if (bytes > MAX_BYTES) break;
      if (/^image\/(jpeg|png|webp)$/.test(String(f.type)))
        content.push({type: 'image', source: {type: 'base64', media_type: f.type, data: f.data}});
      else if (f.type === 'application/pdf')
        content.push({type: 'document', source: {type: 'base64', media_type: 'application/pdf', data: f.data}});
    }
    if (!content.length) {
      await refund();
      return reply(400, {error: 'no_files', message: 'No receipt image or PDF was sent.'});
    }
    content.push({
      type: 'text',
      text: `Today is ${String(body.today || '').slice(0, 10)}. Read this ${content.length > 1 ? 'multi-page document' : 'document'} and call record_document.`
    });
    const r = await claude(key, {
      max_tokens: 4000,
      system: SYSTEM,
      tools: [{name: 'record_document', description: 'Record what the receipt or invoice says.', input_schema: SCHEMA}],
      messages: [{role: 'user', content}]
    });
    if (!r.ok) {
      await refund();
      return reply(502, {error: 'claude', message: r.message, status: r.status});
    }
    const call = (r.data.content || []).find(
      (b: Record<string, unknown>) => b.type === 'tool_use' && b.name === 'record_document'
    );
    if (!call) {
      await refund();
      return reply(502, {
        error: 'no_result',
        message: 'Claude didn’t return the details. Try again or enter them yourself.'
      });
    }
    return reply(200, {...clean(call.input || {}), model: MODEL, used, limit});
  });
