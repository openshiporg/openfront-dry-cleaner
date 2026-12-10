/**
 * Stands in for api.stripe.com at the HTTP boundary only (donor: Tutor
 * `tests/tutor/helpers.ts`). The product code under test is the real adapter
 * and the real commands; this answers the requests the adapter sends, the way
 * Stripe documents them, and lets a test decide what the "bank" does: pay a
 * page, decline a card, or drop the connection after taking the money.
 */
import { createHmac } from 'node:crypto'

type Intent = { id: string; object: 'payment_intent'; status: string; amount: number; currency: string; customer: string | null; metadata: Record<string, string>; last_payment_error: null | { code: string; decline_code: string; message: string } }
type Session = { id: string; object: 'checkout.session'; url: string; status: string; mode: string; payment_status: string; amount_total: number | null; currency: string | null; customer: string | null; metadata: Record<string, string>; payment_intent: string | null; setup_intent: null | { id: string; status: string; payment_method: { id: string; customer: string | null; card: { brand: string; last4: string; exp_month: number; exp_year: number } } } }
type Refund = { id: string; object: 'refund'; status: string; amount: number; payment_intent: string; failure_reason: string | null; metadata: Record<string, string> }

const nested = (form: URLSearchParams, prefix: string) => Object.fromEntries([...form.entries()].filter(([k]) => k.startsWith(`${prefix}[`) && k.endsWith(']') && !k.slice(prefix.length + 1, -1).includes('[')).map(([k, v]) => [k.slice(prefix.length + 1, -1), v]))

export function stripeBoundary() {
  const before = { fetch: globalThis.fetch, key: process.env.STRIPE_SECRET_KEY, hook: process.env.STRIPE_WEBHOOK_SECRET, app: process.env.APP_URL }
  const secret = 'sk_test_boundaryOnly0000000000'
  const webhookSecret = 'whsec_boundaryOnly0000000000'
  process.env.STRIPE_SECRET_KEY = secret
  process.env.STRIPE_WEBHOOK_SECRET = webhookSecret
  process.env.APP_URL = 'https://harborcleaners.invalid'
  let n = 0
  const id = (prefix: string) => `${prefix}${String(++n).padStart(6, '0')}abcDEF`
  const sessions = new Map<string, Session>(), intents = new Map<string, Intent>(), refunds = new Map<string, Refund>(), byKey = new Map<string, unknown>()
  const calls: Array<{ method: string; path: string }> = []
  const state = {
    /** What the next saved-card charge does: `ok`, `decline`, or `lost` (the card is charged, the answer never arrives). */
    nextCharge: 'ok' as 'ok' | 'decline' | 'lost' | 'lost_before',
    nextRefund: 'ok' as 'ok' | 'refuse' | 'lost',
    down: false,
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const error = (status: number, e: Record<string, unknown>) => json({ error: e }, status)

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    if (url.hostname !== 'api.stripe.com') throw new Error(`Unexpected network call to ${url.hostname}`)
    const method = (init?.method ?? 'GET').toUpperCase()
    const path = url.pathname.replace(/^\/v1/, '')
    calls.push({ method, path })
    if (state.down) throw new TypeError('fetch failed')
    const headers = new Headers(init?.headers)
    if (headers.get('authorization') !== `Bearer ${secret}`) return error(401, { type: 'invalid_request_error', message: 'Invalid API Key provided' })
    const form = new URLSearchParams(String(init?.body ?? ''))
    const idem = headers.get('idempotency-key')
    if (method === 'POST' && idem && byKey.has(`${path}:${idem}`)) return json(byKey.get(`${path}:${idem}`))
    const keep = <T>(body: T) => { if (idem) byKey.set(`${path}:${idem}`, body); return body }

    if (method === 'POST' && path === '/customers') return json(keep({ id: id('cus_') }))
    if (method === 'POST' && path === '/checkout/sessions') {
      const mode = form.get('mode') || 'payment'
      const sid = id('cs_test_')
      const session: Session = { id: sid, object: 'checkout.session', url: `https://checkout.stripe.com/c/pay/${sid}`, status: 'open', mode, payment_status: mode === 'setup' ? 'no_payment_required' : 'unpaid', amount_total: mode === 'setup' ? null : Number(form.get('line_items[0][price_data][unit_amount]')), currency: form.get('line_items[0][price_data][currency]'), customer: form.get('customer'), metadata: nested(form, 'metadata'), payment_intent: null, setup_intent: null }
      sessions.set(sid, session)
      return json(keep(session))
    }
    const one = path.match(/^\/checkout\/sessions\/([^/]+)$/)
    if (method === 'GET' && one) {
      const s = sessions.get(one[1])
      if (!s) return error(404, { type: 'invalid_request_error', code: 'resource_missing', message: 'No such checkout.session' })
      return json({ ...s, payment_intent: s.payment_intent && url.searchParams.getAll('expand[]').includes('payment_intent') ? intents.get(s.payment_intent) : s.payment_intent })
    }
    if (method === 'POST' && path === '/payment_intents') {
      const mode = state.nextCharge
      state.nextCharge = 'ok'
      if (mode === 'lost_before') throw new TypeError('fetch failed')
      const intent: Intent = { id: id('pi_'), object: 'payment_intent', status: 'succeeded', amount: Number(form.get('amount')), currency: String(form.get('currency')), customer: form.get('customer'), metadata: nested(form, 'metadata'), last_payment_error: null }
      if (mode === 'decline') {
        intent.status = 'requires_payment_method'
        intent.last_payment_error = { code: 'card_declined', decline_code: 'insufficient_funds', message: 'Your card has insufficient funds.' }
        intents.set(intent.id, intent)
        return error(402, { type: 'card_error', code: 'card_declined', decline_code: 'insufficient_funds', message: 'Your card has insufficient funds.', payment_intent: intent })
      }
      intents.set(intent.id, intent)
      keep(intent)
      if (mode === 'lost') throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      return json(intent)
    }
    const pi = path.match(/^\/payment_intents\/([^/]+)$/)
    if (method === 'GET' && pi) { const i = intents.get(pi[1]); return i ? json(i) : error(404, { type: 'invalid_request_error', code: 'resource_missing', message: 'No such payment_intent' }) }
    if (method === 'GET' && path === '/payment_intents') return json({ data: [...intents.values()].filter((i) => i.customer === url.searchParams.get('customer')) })
    if (method === 'GET' && path === '/refunds') return json({ data: [...refunds.values()].filter((r) => r.payment_intent === url.searchParams.get('payment_intent')) })
    if (method === 'POST' && path === '/refunds') {
      const mode = state.nextRefund
      state.nextRefund = 'ok'
      const intent = intents.get(String(form.get('payment_intent')))
      if (!intent || mode === 'refuse') return error(400, { type: 'invalid_request_error', code: 'charge_already_refunded', message: 'This charge cannot be refunded.' })
      const refund: Refund = { id: id('re_'), object: 'refund', status: 'succeeded', amount: Number(form.get('amount')), payment_intent: intent.id, failure_reason: null, metadata: nested(form, 'metadata') }
      refunds.set(refund.id, refund)
      keep(refund)
      if (mode === 'lost') throw new TypeError('fetch failed')
      return json(refund)
    }
    if (method === 'POST' && /^\/payment_methods\/[^/]+\/detach$/.test(path)) return json({ id: path.split('/')[2], customer: null })
    return error(404, { type: 'invalid_request_error', message: `Unrecognized request URL (${method} ${path})` })
  }) as typeof fetch

  return {
    state, calls, sessions, intents, refunds, webhookSecret,
    count: (method: string, path: string) => calls.filter((c) => c.method === method && c.path === path).length,
    /** The customer pays on the page. `amount` lets a test make the processor report a different sum. */
    payPage(sessionId: string, amount?: number) {
      const s = sessions.get(sessionId)!
      const intent: Intent = { id: id('pi_'), object: 'payment_intent', status: 'succeeded', amount: amount ?? s.amount_total!, currency: s.currency!, customer: s.customer, metadata: s.metadata, last_payment_error: null }
      intents.set(intent.id, intent)
      Object.assign(s, { status: 'complete', payment_status: 'paid', payment_intent: intent.id, amount_total: amount ?? s.amount_total })
      return intent
    },
    expirePage(sessionId: string) { Object.assign(sessions.get(sessionId)!, { status: 'expired' }) },
    /** The customer saves a card on the setup page. */
    saveCardOnPage(sessionId: string, last4 = '4242') {
      const s = sessions.get(sessionId)!
      Object.assign(s, { status: 'complete', setup_intent: { id: id('seti_'), status: 'succeeded', payment_method: { id: id('pm_'), customer: s.customer, card: { brand: 'visa', last4, exp_month: 12, exp_year: 2031 } } } })
    },
    /** A webhook request signed the way Stripe signs them. */
    webhook(type: string, object: Record<string, unknown>, opts: { secret?: string; at?: number; eventId?: string } = {}) {
      const body = JSON.stringify({ id: opts.eventId ?? id('evt_'), type, data: { object } })
      const t = Math.floor((opts.at ?? Date.now()) / 1000)
      const v1 = createHmac('sha256', opts.secret ?? webhookSecret).update(`${t}.${body}`).digest('hex')
      return new Request('https://harborcleaners.invalid/api/payment-webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}`, 'content-type': 'application/json' }, body })
    },
    restore() {
      globalThis.fetch = before.fetch
      for (const [name, value] of [['STRIPE_SECRET_KEY', before.key], ['STRIPE_WEBHOOK_SECRET', before.hook], ['APP_URL', before.app]] as const) { if (value === undefined) delete process.env[name]; else process.env[name] = value }
    },
  }
}
export type StripeBoundary = ReturnType<typeof stripeBoundary>
