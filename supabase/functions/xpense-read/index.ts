// Xpense Trak: "Read With Claude" (Supabase Edge Function "xpense-read"). Spec CAP-02 / CAP-03.
// Reads a receipt or invoice (up to 4 images, or a PDF) and returns its details as strict JSON. Unknown values are
// null (never guessed); each key field has a confidence and the text it was read from. The app checks the
// arithmetic again and you confirm everything before it is saved. Nothing here is stored or logged.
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
      vat: (Array.isArray(raw.vat) ? raw.vat : [])
        .slice(0, 6)
        .map((v: Record<string, unknown>) => ({
          ratePercent: n(v.ratePercent),
          net: n(v.net),
          vat: n(v.vat),
          gross: n(v.gross)
        })),
      paymentHint: s(raw.paymentHint, 40),
      lines: (Array.isArray(raw.lines) ? raw.lines : [])
        .slice(0, 60)
        .map((l: Record<string, unknown>) => ({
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

    // 2. the files: images or one PDF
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
    if (!content.length) return reply(400, {error: 'no_files', message: 'No receipt image or PDF was sent.'});
    content.push({
      type: 'text',
      text: `Today is ${String(body.today || '').slice(0, 10)}. Read this ${content.length > 1 ? 'multi-page document' : 'document'} and call record_document.`
    });

    // 3. daily limit
    const limit = Math.min(HARD_LIMIT, Math.max(1, Number(body.limit) || 10));
    let used: number;
    try {
      used = await rpc(url, anon, auth, 'xpense_take', {p_limit: limit});
    } catch {
      return reply(500, {error: 'usage_table', message: 'Run supabase/xpense-setup.sql in Supabase first.'});
    }
    if (used < 0)
      return reply(429, {
        error: 'limit',
        message: `You’ve read ${limit} receipts today; the limit resets at midnight.`
      });

    // 4. ask Claude
    const reqBody: Record<string, unknown> = {
      model: MODEL,
      max_tokens: 4000,
      system: SYSTEM,
      tools: [{name: 'record_document', description: 'Record what the receipt or invoice says.', input_schema: SCHEMA}],
      messages: [{role: 'user', content}]
    };
    if (/^claude-sonnet-5-5/.test(MODEL)) reqBody.thinking = {type: 'between_tools'};
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json'},
      body: JSON.stringify(reqBody)
    });
    if (!r.ok) {
      await rpc(url, anon, auth, 'xpense_refund', {}).catch(() => {});
      const t = await r.text();
      const msg =
        r.status === 401
          ? 'The Claude API key wasn’t accepted.'
          : /credit|billing|balance/i.test(t)
            ? 'Your Claude API credit has run out. Top up at console.anthropic.com.'
            : r.status === 429 || r.status === 529
              ? 'Claude is busy; try again in a minute.'
              : 'Claude couldn’t read it just now.';
      return reply(502, {error: 'claude', message: msg, status: r.status});
    }
    const data = await r.json();
    const call = (data.content || []).find(
      (b: Record<string, unknown>) => b.type === 'tool_use' && b.name === 'record_document'
    );
    if (!call) {
      await rpc(url, anon, auth, 'xpense_refund', {}).catch(() => {});
      return reply(502, {
        error: 'no_result',
        message: 'Claude didn’t return the details. Try again or enter them yourself.'
      });
    }
    return reply(200, {...clean(call.input || {}), model: MODEL, used, limit});
  });
