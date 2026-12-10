import { createHmac, timingSafeEqual } from 'node:crypto'

import { ProviderError, type CapturePaymentArgs, type CreatePaymentArgs, type CreatePaymentResult, type PaymentStatusArgs, type ProviderPaymentState, type RefundPaymentArgs, type RefundResult, type WebhookArgs, type WebhookEvent } from './types'

// Stripe over its REST API with `fetch` (no SDK), as Tutor and Rideshare do.
// The secret key comes from STRIPE_SECRET_KEY. Money is only ever believed
// from Stripe's own answer: a Checkout Session or PaymentIntent read back
// with the secret key, never from the browser and never from an unsigned request.

const API = 'https://api.stripe.com/v1'

export function stripeSecretKey(env: NodeJS.ProcessEnv = process.env) {
  const key = String(env.STRIPE_SECRET_KEY || '').trim()
  return /^(sk|rk)_(test|live)_[A-Za-z0-9]{10,}$/.test(key) ? key : null
}
export const stripeConfigured = () => Boolean(stripeSecretKey())
export const stripeWebhookSecret = () => String(process.env.STRIPE_WEBHOOK_SECRET || '').trim()

function form(values: Record<string, string | number | undefined>) {
  const body = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) if (value !== undefined && value !== '') body.append(name, String(value))
  return body
}
/** Everything this app creates at Stripe says so, so its objects can be told apart on an account shared with other software. */
const APP = 'openfront-dry-cleaner'
const meta = (values: Record<string, string>, prefix = 'metadata') => Object.fromEntries(Object.entries({ app: APP, ...values }).map(([k, v]) => [`${prefix}[${k}]`, v]))

type StripeErrorBody = { error?: { type?: string; code?: string; decline_code?: string; message?: string; payment_intent?: Intent } }

async function call<T>(path: string, init: { method?: 'GET' | 'POST'; body?: URLSearchParams; idempotencyKey?: string } = {}): Promise<{ ok: true; data: T } | { ok: false; status: number; body: StripeErrorBody }> {
  const key = stripeSecretKey()
  if (!key) throw new ProviderError('Card payments are not connected.', true, 'not_configured')
  let response: Response
  try {
    response = await fetch(`${API}${path}`, {
      method: init.method ?? 'GET',
      headers: { authorization: `Bearer ${key}`, ...(init.body ? { 'content-type': 'application/x-www-form-urlencoded' } : {}), ...(init.idempotencyKey ? { 'idempotency-key': init.idempotencyKey } : {}) },
      body: init.body, redirect: 'error', signal: AbortSignal.timeout(20_000),
    })
  } catch (error) {
    // No answer: the request may or may not have reached Stripe.
    throw new ProviderError(error instanceof Error ? error.message.slice(0, 200) : 'No answer from the card processor.', false, 'no_answer')
  }
  const body = await response.json().catch(() => null) as unknown
  if (response.ok && body) return { ok: true, data: body as T }
  return { ok: false, status: response.status, body: (body ?? {}) as StripeErrorBody }
}

/** A refusal Stripe states plainly (bad request, declined, not found) is definite; a conflict, a rate limit or a server error is not. */
function refused(status: number, body: StripeErrorBody): ProviderError {
  const definite = status >= 400 && status < 500 && status !== 409 && status !== 429
  return new ProviderError(body.error?.message?.slice(0, 300) || `The card processor answered ${status}.`, definite, body.error?.code || String(status))
}
async function request<T>(path: string, init?: Parameters<typeof call>[1]): Promise<T> {
  const answer = await call<T>(path, init)
  if (!answer.ok) throw refused(answer.status, answer.body)
  return answer.data
}

type Intent = { id: string; status: string; amount: number; currency: string; customer: string | null; metadata: Record<string, string> | null; last_payment_error?: { code?: string; decline_code?: string; message?: string } | null }
type Checkout = { id: string; url: string | null; status: string | null; mode: string; payment_status: string; amount_total: number | null; currency: string | null; customer: string | null; metadata: Record<string, string> | null; payment_intent: null | string | Intent; setup_intent: null | string | { id: string; status: string; payment_method: null | string | Card } }
type Card = { id: string; customer: string | null; card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number } }
type Refund = { id: string; status: string; amount: number; failure_reason?: string | null; metadata?: Record<string, string> | null }

const idOf = (value: null | string | { id: string }) => (typeof value === 'string' ? value : value?.id ?? '')
const sessionId = (id: string) => { if (!/^cs_(test|live)_[A-Za-z0-9]+$/.test(id)) throw new ProviderError('That payment page reference is not valid.', true, 'bad_reference'); return encodeURIComponent(id) }
const intentId = (id: string) => { if (!/^pi_[A-Za-z0-9_]+$/.test(id)) throw new ProviderError('That payment reference is not valid.', true, 'bad_reference'); return encodeURIComponent(id) }

function intentState(intent: Intent): ProviderPaymentState {
  const error = intent.last_payment_error
  const base = { amount: intent.amount, currency: intent.currency, paymentId: intent.id, failureCode: '', failureMessage: '' }
  if (intent.status === 'succeeded') return { ...base, status: 'succeeded' }
  if (intent.status === 'canceled') return { ...base, status: 'cancelled' }
  if (intent.status === 'processing') return { ...base, status: 'pending' }
  // The customer is not present to pass a bank check, so "needs action" is a failed charge with a pay link.
  if (intent.status === 'requires_action') return { ...base, status: 'failed', failureCode: 'authentication_required', failureMessage: 'The bank asked the cardholder to confirm this payment.' }
  if (intent.status === 'requires_payment_method' && error) return { ...base, status: 'failed', failureCode: String(error.decline_code || error.code || 'card_declined').slice(0, 80), failureMessage: String(error.message || 'The card was declined.').slice(0, 300) }
  return { ...base, status: 'pending' }
}

function checkoutState(session: Checkout): ProviderPaymentState {
  const intent = typeof session.payment_intent === 'object' ? session.payment_intent : null
  const base = { amount: session.amount_total, currency: session.currency, paymentId: idOf(session.payment_intent), failureCode: '', failureMessage: '' }
  if (session.payment_status === 'paid') return { ...base, status: 'succeeded' }
  if (session.status === 'expired') return { ...base, status: 'cancelled' }
  if (session.status === 'complete' && intent) { const state = intentState(intent); return state.status === 'succeeded' ? { ...base, status: 'pending' } : { ...state, amount: session.amount_total } }
  return { ...base, status: 'pending' }
}

/** A Stripe Checkout page for one amount. The customer pays there; we learn the result by reading the session back. */
export async function createPaymentFunction(args: CreatePaymentArgs): Promise<CreatePaymentResult> {
  if (!Number.isSafeInteger(args.amount) || args.amount <= 0) throw new ProviderError('The amount must be more than zero.', true)
  const session = await request<Checkout>('/checkout/sessions', { method: 'POST', idempotencyKey: args.idempotencyKey, body: form({
    mode: 'payment', success_url: args.successUrl, cancel_url: args.cancelUrl,
    ...(args.providerCustomerId ? { customer: args.providerCustomerId } : /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(args.customerEmail ?? '') ? { customer_email: args.customerEmail } : {}),
    'line_items[0][quantity]': 1, 'line_items[0][price_data][currency]': args.currency.toLowerCase(), 'line_items[0][price_data][unit_amount]': args.amount, 'line_items[0][price_data][product_data][name]': args.description.slice(0, 120),
    ...meta(args.metadata), ...meta(args.metadata, 'payment_intent_data[metadata]'),
  }) })
  if (!session.id || !session.url) throw new ProviderError('The payment page did not open.', false)
  return { id: session.id, url: session.url }
}

/**
 * Reads one payment back. By Checkout Session, by PaymentIntent, or (for a
 * saved-card charge whose answer was lost before we had an id) by looking for
 * the intent carrying our payment id and attempt number.
 */
export async function getPaymentStatusFunction(args: PaymentStatusArgs): Promise<ProviderPaymentState> {
  if (args.paymentId) return intentState(await request<Intent>(`/payment_intents/${intentId(args.paymentId)}`))
  if (args.sessionId) return checkoutState(await request<Checkout>(`/checkout/sessions/${sessionId(args.sessionId)}?expand[]=payment_intent`))
  if (args.lookup) {
    const created = Math.floor(args.lookup.since.getTime() / 1000) - 300
    const list = await request<{ data: Intent[] }>(`/payment_intents?customer=${encodeURIComponent(args.lookup.providerCustomerId)}&created[gte]=${created}&limit=100`)
    const found = list.data.find((i) => i.metadata?.paymentId === args.lookup!.ourPaymentId && i.metadata?.attempt === String(args.lookup!.attempt))
    return found ? intentState(found) : { status: 'not_found', amount: null, currency: null, paymentId: '', failureCode: '', failureMessage: '' }
  }
  throw new ProviderError('There is nothing to look up for this payment.', true, 'bad_reference')
}

/** Charges a saved card with the customer away. A decline is an answer, not an error. The idempotency key makes a repeat return the first answer. */
export async function capturePaymentFunction(args: CapturePaymentArgs): Promise<ProviderPaymentState> {
  const answer = await call<Intent>('/payment_intents', { method: 'POST', idempotencyKey: args.idempotencyKey, body: form({
    amount: args.amount, currency: args.currency.toLowerCase(), customer: args.providerCustomerId, payment_method: args.paymentMethodId, off_session: 'true', confirm: 'true', description: args.description.slice(0, 200), ...meta(args.metadata),
  }) })
  if (answer.ok) return intentState(answer.data)
  const error = answer.body.error
  if (error?.type === 'card_error') {
    const intent = error.payment_intent
    return { status: 'failed', amount: intent?.amount ?? args.amount, currency: intent?.currency ?? args.currency.toLowerCase(), paymentId: intent?.id ?? '', failureCode: String(error.decline_code || error.code || 'card_declined').slice(0, 80), failureMessage: String(error.message || 'The card was declined.').slice(0, 300) }
  }
  throw refused(answer.status, answer.body)
}

async function intentOf(args: { sessionId?: string; paymentId?: string }) {
  if (args.paymentId) return intentId(args.paymentId)
  if (!args.sessionId) return ''
  return encodeURIComponent(idOf((await request<Checkout>(`/checkout/sessions/${sessionId(args.sessionId)}`)).payment_intent))
}

const refundResult = (refund: Refund): RefundResult => ({ status: refund.status === 'succeeded' ? 'succeeded' : refund.status === 'failed' || refund.status === 'canceled' ? 'failed' : 'pending', id: refund.id, failureMessage: String(refund.failure_reason || '').slice(0, 300) })

/**
 * Sends money back to the card. `refundKey` is stored on the Stripe refund, so
 * a refund whose answer was lost can be found again (`lookupOnly`) instead of
 * being sent twice: Stripe forgets idempotency keys after a day.
 */
export async function refundPaymentFunction(args: RefundPaymentArgs): Promise<RefundResult> {
  const intent = await intentOf(args)
  if (!intent) throw new ProviderError('This payment has nothing to refund at the card processor.', true)
  const list = await request<{ data: Refund[] }>(`/refunds?payment_intent=${intent}&limit=100`)
  const earlier = list.data.find((r) => r.metadata?.refundKey === args.refundKey)
  if (earlier) return refundResult(earlier)
  if (args.lookupOnly) return { status: 'not_found', id: '', failureMessage: '' }
  return refundResult(await request<Refund>('/refunds', { method: 'POST', idempotencyKey: `dc-refund:${args.refundKey}`, body: form({ payment_intent: decodeURIComponent(intent), amount: args.amount, ...meta({ refundKey: args.refundKey }) }) }))
}

/** Stripe's signature scheme: `t=<unix>,v1=<hex>` over `<t>.<raw body>`; old events are refused so a captured request cannot be replayed. */
export function verifyStripeSignature(rawBody: Uint8Array, header: string, secret: string, toleranceSeconds = 300, now = Date.now()) {
  if (!rawBody.byteLength || !secret || !header) return false
  const parts = header.split(',').map((p) => p.trim().split('='))
  const t = parts.find(([k]) => k === 't')?.[1]
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v).filter((v) => /^[a-f0-9]{64}$/i.test(v || ''))
  if (!t || !/^\d+$/.test(t) || !signatures.length) return false
  if (Math.abs(now / 1000 - Number(t)) > toleranceSeconds) return false
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest()
  return signatures.some((s) => { const got = Buffer.from(s, 'hex'); return got.length === expected.length && timingSafeEqual(got, expected) })
}

/** Verifies a webhook and returns only what the handler needs. The event names a payment to read back; it is never itself proof of money. */
export async function handleWebhookFunction({ rawBody, signature }: WebhookArgs): Promise<WebhookEvent> {
  const secret = stripeWebhookSecret()
  if (!secret || !verifyStripeSignature(rawBody, signature, secret)) throw new ProviderError('The webhook signature is not valid.', true, 'bad_signature')
  let event: { id?: unknown; type?: unknown; data?: { object?: { id?: unknown; object?: unknown; mode?: unknown; metadata?: unknown } } }
  try { event = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBody)) } catch { throw new ProviderError('The webhook body is not valid.', true, 'bad_body') }
  const object = event.data?.object
  if (typeof event.id !== 'string' || typeof event.type !== 'string' || typeof object?.id !== 'string') throw new ProviderError('The webhook body is not valid.', true, 'bad_body')
  const metadata = object.metadata && typeof object.metadata === 'object' ? Object.fromEntries(Object.entries(object.metadata as Record<string, unknown>).filter(([, v]) => typeof v === 'string').slice(0, 20)) as Record<string, string> : {}
  return { id: event.id, type: event.type, object: typeof object.object === 'string' ? object.object : '', objectId: object.id, mode: typeof object.mode === 'string' ? object.mode : '', metadata }
}

// ── Saved cards ─────────────────────────────────────────────────────────────
// A customer saves a card once on Stripe's own page (Checkout in setup mode,
// which runs any bank check itself). Card numbers never reach this server.

export type SavedCardDetails = { paymentMethodId: string; providerCustomerId: string; brand: string; last4: string; expMonth: number | null; expYear: number | null; metadata: Record<string, string> }

export async function createStripeCustomer(input: { ownerKey: string; email?: string; name?: string; phone?: string }) {
  return (await request<{ id: string }>('/customers', { method: 'POST', idempotencyKey: `dc-customer:${input.ownerKey}`, body: form({ email: input.email, name: input.name, phone: input.phone, ...meta({ ownerKey: input.ownerKey }) }) })).id
}

export async function createCardSetupSession(input: { providerCustomerId: string; successUrl: string; cancelUrl: string; metadata: Record<string, string> }): Promise<CreatePaymentResult> {
  const session = await request<Checkout>('/checkout/sessions', { method: 'POST', body: form({ mode: 'setup', customer: input.providerCustomerId, 'payment_method_types[0]': 'card', success_url: input.successUrl, cancel_url: input.cancelUrl, ...meta(input.metadata) }) })
  if (!session.id || !session.url) throw new ProviderError('The card page did not open.', false)
  return { id: session.id, url: session.url }
}

/** The card a finished setup page saved, or null while the page is still open. */
export async function readCardSetup(id: string): Promise<SavedCardDetails | null> {
  const session = await request<Checkout>(`/checkout/sessions/${sessionId(id)}?expand[]=setup_intent.payment_method`)
  const setup = typeof session.setup_intent === 'object' ? session.setup_intent : null
  const method = setup && typeof setup.payment_method === 'object' ? setup.payment_method : null
  if (session.mode !== 'setup' || session.status !== 'complete' || setup?.status !== 'succeeded' || !method || !session.customer) return null
  return { paymentMethodId: method.id, providerCustomerId: session.customer, brand: method.card?.brand ?? '', last4: method.card?.last4 ?? '', expMonth: method.card?.exp_month ?? null, expYear: method.card?.exp_year ?? null, metadata: session.metadata ?? {} }
}

export async function detachPaymentMethod(paymentMethodId: string) {
  if (!/^pm_[A-Za-z0-9_]+$/.test(paymentMethodId)) throw new ProviderError('That saved card is not valid.', true)
  await request<Card>(`/payment_methods/${encodeURIComponent(paymentMethodId)}/detach`, { method: 'POST', body: form({}) })
}
