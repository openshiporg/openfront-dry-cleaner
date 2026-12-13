import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { stripeSecretKey } from '../../features/integrations/payment/stripe'
import { cardConsentText, providerCustomerId, startCardSetup } from '../../features/keystone/utils/cards'
import { createCounterOrder } from '../../features/keystone/utils/orders'
import { refundPayment } from '../../features/keystone/utils/refunds'
import { chargeCardOnFile, confirmPaymentReturn, settlePayment, startCounterCheckout } from '../../features/keystone/utils/settlement'
import { setCustomerAutoChargeConsent, textId } from '../../features/keystone/utils/consent'
import { markReady } from '../../features/keystone/utils/workflow'
import { key, makeCustomer, makeStore, order, prisma, type Store } from './helpers'

/**
 * The same commands against Stripe itself. Runs only with a Stripe test key
 * (`sk_test_…` or `rk_test_…`) in STRIPE_SECRET_KEY; never with a live key.
 *
 * Two things cannot be done from here and are said plainly: typing a card
 * into Stripe's own page (so a card is put on the Stripe customer through
 * Stripe's API with its published test cards instead, and the row our
 * `confirmCardSetup` would write is written here), and Stripe calling our
 * webhook address (it cannot reach this machine).
 */
const stripeKey = stripeSecretKey()
const skip = !stripeKey ? 'STRIPE_SECRET_KEY is not set in .env: the tests that call Stripe itself did not run. Set a Stripe test key (sk_test_…) to run them.'
  : !/^(sk|rk)_test_/.test(stripeKey) ? 'STRIPE_SECRET_KEY is a live key: the tests that call Stripe run only with a test key (sk_test_…).' : false

type Pay = { paymentId: string; status: string; amount: number; failureMessage: string; orders: Array<{ balanceAmount: number; paymentStatus: string }> }
type Refunded = { refundId: string; status: string; amount: number; refundableAmount: number; paymentStatus: string }

let store: Store
before(async () => { if (skip) return; process.env.APP_URL ||= 'https://harborcleaners.invalid'; store = await makeStore() })
after(async () => { await prisma.$disconnect() })

/** Stripe's API, for the one step a person does on Stripe's page: putting a card on the customer. */
async function stripePost(path: string, body: Record<string, string>) {
  const response = await fetch(`https://api.stripe.com/v1${path}`, { method: 'POST', headers: { authorization: `Bearer ${stripeKey}`, 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(body) })
  const data = (await response.json()) as { id?: string; card?: { brand?: string; last4?: string; exp_month?: number; exp_year?: number }; error?: { message?: string } }
  assert.ok(response.ok, `Stripe refused ${path}: ${data.error?.message ?? response.status}`)
  return data
}

/** A customer with one of Stripe's test cards on file, stored the way `confirmCardSetup` stores it. */
async function customerWithCard(testCard: string) {
  const c = await makeCustomer(store)
  const stripeCustomer = await providerCustomerId(prisma, c.id)
  assert.match(stripeCustomer, /^cus_/)
  const method = await stripePost(`/payment_methods/${testCard}/attach`, { customer: stripeCustomer })
  await stripePost(`/payment_methods/${method.id}`, { 'metadata[app]': 'openfront-dry-cleaner' })
  await prisma.savedCard.create({ data: { customerId: c.id, provider: 'stripe', providerCustomerId: stripeCustomer, providerPaymentMethodId: method.id!, brand: method.card?.brand ?? '', last4: method.card?.last4 ?? '', expMonth: method.card?.exp_month ?? null, expYear: method.card?.exp_year ?? null, isDefault: true, status: 'active', consentAt: new Date(), consentText: cardConsentText('Harbor Cleaners') } })
  return c
}

const newOrder = async (customerId: string, product: string) => (await createCounterOrder(prisma, store.counter.session, { customerId, locationId: store.locationId, lines: [{ productId: store.product(product).id, quantity: 1 }], idempotencyKey: key() })) as { orderId: string; totalAmount: number }

test('Stripe: a pay page opens for the order total and reads back as not yet paid', { skip }, async () => {
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, 'Dress')
  const link = (await startCounterCheckout(prisma, store.counter.session, { orderIds: [o.orderId] })) as { paymentId: string; url: string; amount: number }
  assert.match(link.url, /^https:\/\/checkout\.stripe\.com\//)
  assert.equal(link.amount, o.totalAmount)
  const row = await prisma.payment.findUniqueOrThrow({ where: { id: link.paymentId } })
  assert.match(row.providerSessionId, /^cs_test_/)
  assert.equal((await confirmPaymentReturn(prisma, { sessionId: row.providerSessionId })).status, 'pending')
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid')
})

test('Stripe: a card setup page opens for the customer', { skip }, async () => {
  const c = await makeCustomer(store)
  const setup = (await startCardSetup(prisma, store.counter.session, { customerId: c.id })) as { url: string; setupId: string }
  assert.match(setup.url, /^https:\/\/checkout\.stripe\.com\//)
  assert.match((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).stripeCustomerId, /^cus_/)
})

test('Stripe: a saved Visa is charged for the order total, then part of it goes back to the card', { skip }, async () => {
  const c = await customerWithCard('pm_card_visa')
  const o = await newOrder(c.id, 'Dress')
  const k = key()
  const paid = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: k })) as Pay
  assert.equal(paid.status, 'succeeded', paid.failureMessage)
  assert.equal(paid.amount, o.totalAmount)
  const row = await prisma.payment.findUniqueOrThrow({ where: { id: paid.paymentId } })
  assert.match(row.providerPaymentId, /^pi_/)
  console.log(`stripe charge: ${row.providerPaymentId} ${row.amount} ${row.currencyCode} payment ${row.number}`)
  assert.equal((await order(o.orderId)).paymentStatus, 'paid')
  // The same key again is the same payment, not a second charge.
  assert.equal(((await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: k })) as Pay).paymentId, paid.paymentId)
  assert.equal(await prisma.payment.count({ where: { customerId: c.id } }), 1)

  const refund = (await refundPayment(prisma, store.manager.session, { paymentId: paid.paymentId, amount: 500, reason: 'Stain did not come out', method: 'provider', idempotencyKey: key() })) as Refunded
  assert.equal(refund.status, 'succeeded')
  assert.equal(refund.refundableAmount, o.totalAmount - 500)
  const stored = await prisma.refund.findUniqueOrThrow({ where: { id: refund.refundId } })
  assert.match(stored.providerRefundId, /^re_/)
  console.log(`stripe refund: ${stored.providerRefundId} ${stored.amount} of ${row.providerPaymentId}`)
  const after = await order(o.orderId)
  assert.equal(after.refundedAmount, 500)
  assert.equal(after.paidAmount, o.totalAmount - 500)
})

test('Stripe: a declined card leaves the order unpaid with the bank\'s reason', { skip }, async () => {
  // `pm_card_chargeDeclined` is refused when it is attached, so it can never be a card on file; this one attaches and is declined when charged.
  const c = await customerWithCard('pm_card_chargeCustomerFail')
  const o = await newOrder(c.id, 'Tie')
  const declined = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() })) as Pay
  assert.equal(declined.status, 'failed')
  assert.match(declined.failureMessage, /declined/i)
  const row = await prisma.payment.findUniqueOrThrow({ where: { id: declined.paymentId } })
  assert.match(row.failureCode, /decline/)
  console.log(`stripe decline: ${row.providerPaymentId || '(no id)'} ${row.failureCode} payment ${row.number}`)
  const after = await order(o.orderId)
  assert.equal(after.paymentStatus, 'unpaid')
  assert.equal(after.paidAmount, 0)
})

test('Stripe: a charge whose answer never arrives is found again at Stripe and settled once', { skip }, async () => {
  const c = await customerWithCard('pm_card_visa')
  const o = await newOrder(c.id, 'Pants')
  // The request reaches Stripe; the answer is dropped on the way back, as a cut connection would.
  const real = globalThis.fetch
  let dropped = 0
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await real(input, init)
    if (init?.method === 'POST' && String(input).endsWith('/v1/payment_intents')) { dropped += 1; throw new Error('connection closed before the answer arrived') }
    return response
  }) as typeof fetch
  let lost: Pay
  try { lost = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() })) as Pay } finally { globalThis.fetch = real }
  assert.equal(dropped, 1)
  assert.equal(lost.status, 'unknown')
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid')
  await assert.rejects(chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() }), /still being confirmed/)

  const settled = (await settlePayment(prisma, store.counter.session, { paymentId: lost.paymentId })) as Pay
  assert.equal(settled.status, 'succeeded')
  const row = await prisma.payment.findUniqueOrThrow({ where: { id: lost.paymentId } })
  assert.match(row.providerPaymentId, /^pi_/)
  console.log(`stripe read back: ${row.providerPaymentId} ${row.amount} payment ${row.number}`)
  const after = await order(o.orderId)
  assert.equal(after.paymentStatus, 'paid')
  assert.equal(after.paidAmount, o.totalAmount)
  assert.equal(after.allocations.length, 1)
})

test('Stripe: marking an order ready charges a saved card only after the customer agreed to automatic charges', { skip }, async () => {
  await prisma.storeSettings.update({ where: { id: 1 }, data: { autoChargeOnReady: 'all' } })
  try {
    const c = await customerWithCard('pm_card_visa')
    // A saved card alone: Ready leaves the order unpaid and makes no charge.
    const first = await newOrder(c.id, 'Dress')
    await markReady(prisma, store.counter.session, { orderIds: [first.orderId], rackLabel: 'F1' })
    const unpaid = await order(first.orderId)
    assert.equal(unpaid.status, 'ready')
    assert.equal(unpaid.paymentStatus, 'unpaid')
    assert.equal(await prisma.payment.count({ where: { allocations: { some: { orderId: first.orderId } } } }), 0)
    assert.equal(await prisma.payment.count({ where: { customerId: c.id } }), 0)

    // The customer agrees, in person, to the exact words; the next Ready is charged.
    const words = (await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })).autoChargeConsentText
    await setCustomerAutoChargeConsent(prisma as never, store.counter.session, { customerId: c.id, scope: 'always', textId: textId(words), note: 'agreed in person at the counter' })
    const second = await newOrder(c.id, 'Pants')
    await markReady(prisma, store.counter.session, { orderIds: [second.orderId], rackLabel: 'F2' })
    let paid = await order(second.orderId)
    for (let i = 0; i < 20 && paid.paymentStatus !== 'paid'; i++) { await new Promise((r) => setTimeout(r, 1000)); paid = await order(second.orderId) }
    assert.equal(paid.paymentStatus, 'paid')
    assert.equal(paid.paidAmount, second.totalAmount)
    const row = await prisma.payment.findFirstOrThrow({ where: { allocations: { some: { orderId: second.orderId } } } })
    assert.match(row.providerPaymentId, /^pi_/)
    assert.equal((await order(first.orderId)).paymentStatus, 'unpaid')
    console.log(`auto charge proof: customer ${c.id} (${(await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).stripeCustomerId}); not charged order ${unpaid.ticketNumber} ${first.orderId}; charged order ${paid.ticketNumber} ${second.orderId} payment ${row.id} ${row.number} ${row.providerPaymentId}`)
  } finally {
    await prisma.storeSettings.update({ where: { id: 1 }, data: { autoChargeOnReady: 'never' } })
  }
})
