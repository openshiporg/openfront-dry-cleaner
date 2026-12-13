import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { handlePaymentWebhook } from '../../features/keystone/api/payment-webhook'
import { approveWithPin } from '../../features/keystone/utils/approvals'
import { confirmCardSetup, removeCard, startCardSetup } from '../../features/keystone/utils/cards'
import { adjustCredit, customerCredit, sellCredit } from '../../features/keystone/utils/credit'
import { closeDay, dayCloseSummary, recordDrawerPayout, reopenDay } from '../../features/keystone/utils/dayclose'
import { runAllJobs } from '../../features/keystone/utils/jobs'
import { createCounterOrder } from '../../features/keystone/utils/orders'
import { recordPayment } from '../../features/keystone/utils/payments'
import { refundPayment, settleRefund } from '../../features/keystone/utils/refunds'
import { chargeCardOnFile, confirmPaymentReturn, payByToken, payMyOrders, retryCharge, settlePayment, startCounterCheckout } from '../../features/keystone/utils/settlement'
import { findPayments, paymentDetail } from '../../features/keystone/utils/views'
import { markReady } from '../../features/keystone/utils/workflow'
import { COUNTER_ROLE, CUSTOMER_ROLE } from '../../features/keystone/access'
import { key, makeCustomer, makeStaff, makeStore, order, prisma, type Store } from './helpers'
import { stripeBoundary, type StripeBoundary } from './stripe-boundary'

/**
 * Dossier 5.10 invariants 4, 6 and 10, plus the rest of the money milestone.
 * The commands, the adapter and the database are the real ones; only
 * api.stripe.com is answered locally (stripe-boundary.ts), so these run
 * without network and without keys.
 */

let store: Store
let stripe: StripeBoundary
before(async () => { stripe = stripeBoundary(); store = await makeStore({}, { autoChargeOnReady: 'never' }) })
after(async () => { stripe.restore(); await prisma.$disconnect() })

type Created = { orderId: string; ticketNumber: string; totalAmount: number; balanceAmount: number }
type Pay = { paymentId: string; number: string; status: string; amount: number; url?: string; replayed?: boolean; nextRetryAt?: string | null; failureMessage?: string }
type Refunded = { refundId: string; status: string; amount: number; replayed: boolean; refundableAmount: number; paymentStatus: string }
const newOrder = async (customerId: string, product = 'Dress', quantity = 1, extra: Record<string, unknown> = {}) => (await createCounterOrder(prisma, store.counter.session, { customerId, locationId: store.locationId, lines: [{ productId: store.product(product).id, quantity }], idempotencyKey: key(), ...extra })) as Created
const pin = async (action: string, subjectId?: string) => ((await approveWithPin(prisma, store.counter.session, { pin: '4821', action, subjectId })) as { approvalToken: string }).approvalToken
const payment = (id: string) => prisma.payment.findUniqueOrThrow({ where: { id }, include: { allocations: true, refunds: true } })
const sessionOfPayment = async (id: string) => (await payment(id)).providerSessionId
const post = (request: Request) => handlePaymentWebhook(request, 'stripe', prisma as never)

async function cardFor(customerId: string) {
  const setup = (await startCardSetup(prisma, store.counter.session, { customerId })) as { url: string; setupId: string }
  stripe.saveCardOnPage(setup.setupId)
  return (await confirmCardSetup(prisma, store.counter.session, { setupId: setup.setupId, customerId })) as { cardId: string; last4: string }
}

test('pay link: nothing is paid until the processor says so; return and webhook together record it once', async () => {
  const c = await makeCustomer(store)
  const o = await newOrder(c.id)
  const link = (await startCounterCheckout(prisma, store.counter.session, { orderIds: [o.orderId] })) as Pay
  assert.match(link.url!, /^https:\/\/checkout\.stripe\.com\//)
  assert.equal(link.amount, o.totalAmount)
  // Asking again gives the same page, not a second one.
  const again = (await startCounterCheckout(prisma, store.counter.session, { orderIds: [o.orderId] })) as Pay
  assert.equal(again.paymentId, link.paymentId)
  assert.equal(again.url, link.url)
  const sessionId = await sessionOfPayment(link.paymentId)

  // The browser comes back before paying: still unpaid.
  assert.equal((await confirmPaymentReturn(prisma, { sessionId })).status, 'pending')
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid')
  await assert.rejects(confirmPaymentReturn(prisma, { sessionId: 'cs_test_unknown000' }), /not found/)

  // Unsigned, wrongly signed and stale webhooks are refused and change nothing.
  const object = { id: sessionId, object: 'checkout.session', mode: 'payment' }
  assert.equal((await post(stripe.webhook('checkout.session.completed', object, { secret: 'whsec_someone_else' }))).status, 400)
  assert.equal((await post(stripe.webhook('checkout.session.completed', object, { at: Date.now() - 3_600_000 }))).status, 400)
  assert.equal((await post(new Request('https://harborcleaners.invalid/api/payment-webhooks/stripe', { method: 'POST', body: JSON.stringify({ id: 'evt_x', type: 'checkout.session.completed', data: { object } }) }))).status, 400)
  assert.equal((await post(stripe.webhook('checkout.session.completed', object))).status === 200 && (await order(o.orderId)).paymentStatus, 'unpaid', 'a signed event is still not proof: the page is unpaid at the processor')
  assert.equal((await handlePaymentWebhook(stripe.webhook('checkout.session.completed', object), 'manual', prisma as never)).status, 404)

  stripe.payPage(sessionId)
  const event = { eventId: 'evt_paid_once_000001' }
  const [hook, back, hook2] = await Promise.all([post(stripe.webhook('checkout.session.completed', object, event)), confirmPaymentReturn(prisma, { sessionId }), post(stripe.webhook('checkout.session.completed', object, event))])
  assert.equal(hook.status, 200)
  assert.equal(hook2.status, 200)
  assert.equal(back.status, 'succeeded')
  const after = await order(o.orderId)
  assert.equal(after.paymentStatus, 'paid')
  assert.equal(after.paidAmount, o.totalAmount)
  assert.equal(after.balanceAmount, 0)
  assert.equal(after.events.filter((e) => e.kind === 'payment').length, 1)
  assert.equal(after.allocations.length, 1)
  assert.equal(await prisma.paymentWebhookEvent.count({ where: { eventId: 'pp_stripe:evt_paid_once_000001' } }), 1)
  assert.equal(await prisma.notificationLog.count({ where: { kind: 'receipt', deliveryKey: { contains: link.paymentId } } }) > 0, true)
  // Settling again, any number of times, changes nothing (invariant 4).
  await Promise.all([settlePayment(prisma, store.counter.session, { paymentId: link.paymentId }), settlePayment(prisma, store.counter.session, { paymentId: link.paymentId })])
  assert.equal((await order(o.orderId)).events.filter((e) => e.kind === 'payment').length, 1)
  await assert.rejects(startCounterCheckout(prisma, store.counter.session, { orderIds: [o.orderId] }), /Nothing is owed/)
})

test('pay link by token; a different amount at the processor is never recorded as paid; an expired page is cancelled', async () => {
  const c = await makeCustomer(store)
  const [a, b] = [await newOrder(c.id, 'Tie', 2), await newOrder(c.id, 'Pants')]
  const other = await newOrder((await makeCustomer(store)).id, 'Skirt')
  const token = (await order(a.orderId)).publicToken!
  await assert.rejects(payByToken(prisma, { token: 'x'.repeat(30) }), /not valid/)
  // The token cannot pay (or learn about) another customer's order.
  await assert.rejects(payByToken(prisma, { token, orderIds: [a.orderId, other.orderId] }), /different customers|not found/)

  const first = (await payByToken(prisma, { token, orderIds: [a.orderId, b.orderId] })) as Pay
  assert.equal(first.amount, a.totalAmount + b.totalAmount)
  const s1 = await sessionOfPayment(first.paymentId)
  stripe.payPage(s1, first.amount - 100)
  assert.equal((await confirmPaymentReturn(prisma, { sessionId: s1 })).status, 'unknown')
  assert.equal((await order(a.orderId)).paymentStatus, 'unpaid')
  assert.equal((await payment(first.paymentId)).failureCode, 'amount_mismatch')

  const second = (await payByToken(prisma, { token })) as Pay
  assert.notEqual(second.paymentId, first.paymentId)
  const s2 = await sessionOfPayment(second.paymentId)
  stripe.expirePage(s2)
  assert.equal((await confirmPaymentReturn(prisma, { sessionId: s2 })).status, 'cancelled')
  assert.equal((await order(a.orderId)).paidAmount, 0)
})

test('saved card: set up on the processor page, charged once for one key, removed', async () => {
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, 'Sweater')
  await assert.rejects(chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() }), /no card on file/)
  const setup = (await startCardSetup(prisma, store.counter.session, { customerId: c.id })) as { setupId: string; consentText: string }
  await assert.rejects(confirmCardSetup(prisma, store.counter.session, { setupId: setup.setupId, customerId: c.id }), /not saved/)
  stripe.saveCardOnPage(setup.setupId, '1881')
  // Another customer cannot take the card from this setup page.
  const stranger = await makeCustomer(store)
  await assert.rejects(confirmCardSetup(prisma, store.counter.session, { setupId: setup.setupId, customerId: stranger.id }), /someone else/)
  const [card, twice] = (await Promise.all([1, 2].map(() => confirmCardSetup(prisma, store.counter.session, { setupId: setup.setupId, customerId: c.id })))) as Array<{ cardId: string; last4: string }>
  assert.equal(card.cardId, twice.cardId)
  assert.equal(card.last4, '1881')
  assert.equal(await prisma.savedCard.count({ where: { customerId: c.id } }), 1)
  assert.match((await prisma.savedCard.findUniqueOrThrow({ where: { id: card.cardId } })).consentText, /Harbor Cleaners/)

  // Invariant 4: the same key twice, at the same moment, is one charge.
  const k = key()
  const posts = stripe.count('POST', '/payment_intents')
  const [p1, p2] = (await Promise.all([1, 2].map(() => chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: k })))) as Pay[]
  assert.equal(p1.paymentId, p2.paymentId)
  assert.equal(stripe.count('POST', '/payment_intents') - posts, 1)
  assert.equal((await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: k }) as Pay).status, 'succeeded')
  assert.equal(stripe.count('POST', '/payment_intents') - posts, 1)
  const paid = await order(o.orderId)
  assert.equal(paid.paymentStatus, 'paid')
  assert.equal(paid.allocations.length, 1)
  assert.equal(await prisma.payment.count({ where: { customerId: c.id, tender: 'card_on_file' } }), 1)

  assert.deepEqual(await removeCard(prisma, store.counter.session, { cardId: card.cardId, customerId: c.id }), { cardId: card.cardId, removed: true })
  assert.equal(stripe.count('POST', `/payment_methods/${(await prisma.savedCard.findUniqueOrThrow({ where: { id: card.cardId } })).providerPaymentMethodId}/detach`), 1)
  const next = await newOrder(c.id, 'Tie')
  await assert.rejects(chargeCardOnFile(prisma, store.counter.session, { orderIds: [next.orderId], idempotencyKey: key() }), /no card on file/)
})

test('invariant 10: a processor timeout leaves the payment unknown; the read-back resolves it; the card is never charged twice', async () => {
  const c = await makeCustomer(store)
  await cardFor(c.id)
  const o = await newOrder(c.id, 'Comforter')
  const posts = stripe.count('POST', '/payment_intents')

  // The processor takes the money and the answer is lost.
  stripe.state.nextCharge = 'lost'
  const lost = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() })) as Pay
  assert.equal(lost.status, 'unknown')
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid')
  // Charging again while that is undecided is refused, and reaches no processor.
  await assert.rejects(chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() }), /still being confirmed/)
  assert.equal(stripe.count('POST', '/payment_intents') - posts, 1)
  // The processor is still unreachable: stays unknown.
  stripe.state.down = true
  assert.equal(((await settlePayment(prisma, store.counter.session, { paymentId: lost.paymentId })) as Pay).status, 'unknown')
  stripe.state.down = false
  const [s1, s2] = (await Promise.all([1, 2].map(() => settlePayment(prisma, store.counter.session, { paymentId: lost.paymentId })))) as Pay[]
  assert.equal(s1.status, 'succeeded')
  assert.equal(s2.status, 'succeeded')
  const paid = await order(o.orderId)
  assert.equal(paid.paymentStatus, 'paid')
  assert.equal(paid.events.filter((e) => e.kind === 'payment').length, 1)
  assert.equal(stripe.count('POST', '/payment_intents') - posts, 1, 'one charge request in total')
  assert.equal([...stripe.intents.values()].filter((i) => i.metadata.paymentId === lost.paymentId).length, 1)

  // The request never reached the processor: unknown first, then failed once the processor confirms it has no such charge.
  const o2 = await newOrder(c.id, 'Skirt')
  stripe.state.nextCharge = 'lost_before'
  const never = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o2.orderId], idempotencyKey: key() })) as Pay
  assert.equal(never.status, 'unknown')
  assert.equal(((await settlePayment(prisma, store.counter.session, { paymentId: never.paymentId })) as Pay).status, 'unknown', 'too soon to believe the processor has nothing')
  await prisma.payment.update({ where: { id: never.paymentId }, data: { updatedAt: new Date(Date.now() - 10 * 60_000) } })
  const jobs = await runAllJobs(prisma as never, ['settle_payments'])
  assert.equal(jobs.jobs[0].ran, true)
  const failed = await payment(never.paymentId)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.failureCode, 'not_charged')
  assert.equal((await order(o2.orderId)).paidAmount, 0)
})

test('a declined card: failed payment, customer told with a pay link, retried on the retry days as the same payment', async () => {
  const c = await makeCustomer(store)
  await cardFor(c.id)
  const o = await newOrder(c.id, 'Pants')
  stripe.state.nextCharge = 'decline'
  const declined = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() })) as Pay
  assert.equal(declined.status, 'failed')
  assert.match(declined.failureMessage!, /insufficient funds/)
  const row = await payment(declined.paymentId)
  assert.equal(Math.round((row.nextRetryAt!.getTime() - row.createdAt.getTime()) / 86_400_000), 1)
  assert.equal(await prisma.notificationLog.count({ where: { kind: 'payment_failed', orderId: o.orderId } }) > 0, true)
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid')

  // Not due yet: the job leaves it alone.
  const posts = stripe.count('POST', '/payment_intents')
  await runAllJobs(prisma as never, ['retry_charges'])
  assert.equal(stripe.count('POST', '/payment_intents'), posts)
  // No agreement to automatic charges: the job does not try again (the customer pays by link); the staff retry below still works.
  await prisma.payment.update({ where: { id: declined.paymentId }, data: { nextRetryAt: new Date(Date.now() - 1000) } })
  const refused = await runAllJobs(prisma as never, ['retry_charges'])
  assert.equal((refused.jobs[0].result as { skippedNoConsent: number }).skippedNoConsent, 1)
  assert.equal(stripe.count('POST', '/payment_intents'), posts)
  await prisma.payment.update({ where: { id: declined.paymentId }, data: { nextRetryAt: new Date(Date.now() - 1000) } })
  await prisma.customer.update({ where: { id: c.id }, data: { autoChargeScope: 'always' } })
  stripe.state.nextCharge = 'decline'
  await runAllJobs(prisma as never, ['retry_charges'])
  const second = await payment(declined.paymentId)
  assert.equal(second.attempt, 2)
  assert.equal(second.status, 'failed')
  assert.equal(Math.round((second.nextRetryAt!.getTime() - second.createdAt.getTime()) / 86_400_000), 4)
  const [r1, r2] = await Promise.all([retryCharge(prisma as never, declined.paymentId), retryCharge(prisma as never, declined.paymentId)])
  assert.equal(r1.status === 'succeeded' || r2.status === 'succeeded', true)
  const done = await payment(declined.paymentId)
  assert.equal(done.status, 'succeeded')
  assert.equal(done.attempt, 3)
  assert.equal(done.nextRetryAt, null)
  assert.equal(stripe.count('POST', '/payment_intents') - posts, 2)
  assert.equal((await order(o.orderId)).paymentStatus, 'paid')
  assert.equal(await prisma.payment.count({ where: { allocations: { some: { orderId: o.orderId } } } }), 1)

  // Paid another way before the retry day: the retry is dropped, not charged.
  const o2 = await newOrder(c.id, 'Tie')
  stripe.state.nextCharge = 'decline'
  const d2 = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o2.orderId], idempotencyKey: key() })) as Pay
  await recordPayment(prisma, store.counter.session, { orderIds: [o2.orderId], tender: 'cash', idempotencyKey: key() })
  const before = stripe.count('POST', '/payment_intents')
  assert.equal((await retryCharge(prisma as never, d2.paymentId)).status, 'cancelled')
  assert.equal(stripe.count('POST', '/payment_intents'), before)
})

test('charge on ready follows the store setting and never blocks the order', async () => {
  const c = await makeCustomer(store)
  await cardFor(c.id)
  const o = await newOrder(c.id, 'Dress')
  await markReady(prisma, store.counter.session, { orderIds: [o.orderId], rackLabel: 'A1' })
  assert.equal((await order(o.orderId)).paymentStatus, 'unpaid', 'setting is never')
  await prisma.storeSettings.update({ where: { id: 1 }, data: { autoChargeOnReady: 'all' } })
  // A saved card alone is not consent: with the setting on, this customer still owes.
  const o1 = await newOrder(c.id, 'Pants')
  await markReady(prisma, store.counter.session, { orderIds: [o1.orderId], rackLabel: 'A0' })
  assert.equal((await order(o1.orderId)).paymentStatus, 'unpaid', 'no consent to automatic charges')
  await prisma.customer.update({ where: { id: c.id }, data: { autoChargeScope: 'always' } })
  const o2 = await newOrder(c.id, 'Skirt')
  const o3 = await newOrder(c.id, 'Tie')
  await markReady(prisma, store.counter.session, { orderIds: [o2.orderId], rackLabel: 'A2' })
  assert.equal((await order(o2.orderId)).paymentStatus, 'paid')
  stripe.state.nextCharge = 'decline'
  await markReady(prisma, store.counter.session, { orderIds: [o3.orderId], rackLabel: 'A3' })
  const declined = await order(o3.orderId)
  assert.equal(declined.status, 'ready')
  assert.equal(declined.paymentStatus, 'unpaid')
  await prisma.storeSettings.update({ where: { id: 1 }, data: { autoChargeOnReady: 'never' } })
})

test('refunds: manager only, never more than was paid, one refund per key, order totals follow', async () => {
  const c = await makeCustomer(store)
  const o = await newOrder(c.id, '2-piece suit')
  const paid = await recordPayment(prisma, store.counter.session, { orderIds: [o.orderId], tender: 'cash', idempotencyKey: key() })
  const base = { paymentId: paid.paymentId, reason: 'Button lost in cleaning' }
  await assert.rejects(refundPayment(prisma, store.counter.session, { ...base, amount: 500, idempotencyKey: key() }), /manager must approve/)
  await assert.rejects(refundPayment(prisma, store.manager.session, { ...base, amount: o.totalAmount + 1, idempotencyKey: key() }), /left to refund/)
  await assert.rejects(refundPayment(prisma, store.manager.session, { ...base, amount: 500, reason: '', idempotencyKey: key() }), /why/)
  await assert.rejects(refundPayment(prisma, store.manager.session, { ...base, amount: 500, method: 'provider', idempotencyKey: key() }), /can be refunded/)

  // Counter with a manager PIN; the same key twice is one refund (invariant 4).
  const k = key()
  const token = await pin('refund', paid.paymentId)
  const [r1, r2] = (await Promise.all([1, 2].map(() => refundPayment(prisma, store.counter.session, { ...base, amount: 500, idempotencyKey: k, approvalToken: token })))) as Refunded[]
  assert.equal(r1.refundId, r2.refundId)
  assert.equal([r1, r2].filter((r) => r.replayed).length, 1)
  assert.equal(await prisma.refund.count({ where: { paymentId: paid.paymentId } }), 1)
  let now = await order(o.orderId)
  assert.equal(now.refundedAmount, 500)
  assert.equal(now.paidAmount, o.totalAmount - 500)
  assert.equal(now.balanceAmount, 500)
  assert.equal(now.paymentStatus, 'partially_refunded')
  assert.equal((await payment(paid.paymentId)).status, 'partially_refunded')

  // Two refunds at once that together are more than what is left: one is refused.
  const left = o.totalAmount - 500
  const race = await Promise.allSettled([1, 2].map(() => refundPayment(prisma, store.manager.session, { ...base, amount: left, idempotencyKey: key() })))
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  const full = await payment(paid.paymentId)
  assert.equal(full.status, 'refunded')
  assert.equal(full.refundedAmount, full.amount)
  now = await order(o.orderId)
  assert.equal(now.paidAmount, 0)
  assert.equal(now.paymentStatus, 'refunded')
  assert.equal(now.events.filter((e) => e.kind === 'refund').length, 2)
  await assert.rejects(refundPayment(prisma, store.manager.session, { ...base, amount: 1, idempotencyKey: key() }), /already fully refunded/)

  // Refund to credit is a ledger entry, not money out.
  const o2 = await newOrder(c.id, 'Tie')
  const p2 = await recordPayment(prisma, store.counter.session, { orderIds: [o2.orderId], tender: 'check', reference: '1042', idempotencyKey: key() })
  await refundPayment(prisma, store.manager.session, { paymentId: p2.paymentId, amount: 300, reason: 'Goodwill for the delay', method: 'credit', idempotencyKey: key() })
  const credit = await customerCredit(prisma, store.counter.session, { customerId: c.id })
  assert.equal(credit.balanceAmount, 300)
  assert.equal(credit.entries[0].kind, 'refund')
  const detail = await paymentDetail(prisma, store.counter.session, { id: p2.paymentId })
  assert.equal(detail.refundableAmount, o2.totalAmount - 300)
  assert.deepEqual(detail.refundMethods, ['check', 'cash', 'credit'])
  assert.equal(detail.needsManager.refund, true)
  assert.equal((await findPayments(prisma, store.counter.session, { tab: 'refunded', customerId: c.id })).total, 2)
})

test('card refunds: a refusal puts the money back on our books; a lost answer is looked up, never sent twice', async () => {
  const c = await makeCustomer(store)
  await cardFor(c.id)
  const o = await newOrder(c.id, 'Comforter')
  const paid = (await chargeCardOnFile(prisma, store.counter.session, { orderIds: [o.orderId], idempotencyKey: key() })) as Pay
  assert.equal(paid.status, 'succeeded')
  const base = { paymentId: paid.paymentId, reason: 'Stain not removed' }

  stripe.state.nextRefund = 'refuse'
  const refused = (await refundPayment(prisma, store.manager.session, { ...base, amount: 1000, idempotencyKey: key() })) as Refunded
  assert.equal(refused.status, 'failed')
  assert.equal(refused.refundableAmount, o.totalAmount)
  assert.equal(refused.paymentStatus, 'succeeded')
  let now = await order(o.orderId)
  assert.equal(now.paymentStatus, 'paid')
  assert.equal(now.refundedAmount, 0)

  stripe.state.nextRefund = 'lost'
  const posts = stripe.count('POST', '/refunds')
  const lost = (await refundPayment(prisma, store.manager.session, { ...base, amount: 1000, idempotencyKey: key() })) as Refunded
  assert.equal(lost.status, 'unknown')
  // The amount stays claimed while it is undecided, so the rest cannot be refunded twice over.
  await assert.rejects(refundPayment(prisma, store.manager.session, { ...base, amount: o.totalAmount, idempotencyKey: key() }), /left to refund/)
  const settled = (await settleRefund(prisma, store.counter.session, { refundId: lost.refundId })) as Refunded
  assert.equal(settled.status, 'succeeded')
  assert.equal(stripe.count('POST', '/refunds') - posts, 1)
  assert.equal([...stripe.refunds.values()].filter((r) => r.metadata.refundKey === lost.refundId).length, 1)
  now = await order(o.orderId)
  assert.equal(now.refundedAmount, 1000)
  assert.equal(now.paymentStatus, 'partially_refunded')
})

test('invariant 6: credit balance is the sum of its entries and never negative under parallel spends', async () => {
  await prisma.storeSettings.update({ where: { id: 1 }, data: { creditBonusPct: 10 } })
  const c = await makeCustomer(store)
  const k = key()
  const [s1, s2] = (await Promise.all([1, 2].map(() => sellCredit(prisma, store.counter.session, { customerId: c.id, amount: 3000, tender: 'cash', idempotencyKey: k })))) as Array<{ paymentId: string; bonusAmount: number; balanceAmount: number }>
  assert.equal(s1.paymentId, s2.paymentId)
  assert.equal(s1.bonusAmount, 300)
  assert.equal((await customerCredit(prisma, store.counter.session, { customerId: c.id })).balanceAmount, 3300)

  // Four orders of 19.44 each against 33.00 of credit, all paid at the same moment: one fits.
  const orders = [await newOrder(c.id, 'Dress'), await newOrder(c.id, 'Dress'), await newOrder(c.id, 'Dress'), await newOrder(c.id, 'Dress')]
  assert.equal(orders[0].totalAmount, 1944)
  const spends = await Promise.allSettled(orders.map((o) => recordPayment(prisma, store.counter.session, { orderIds: [o.orderId], tender: 'account_credit', idempotencyKey: key() })))
  assert.equal(spends.filter((s) => s.status === 'fulfilled').length, 1)
  for (const s of spends) if (s.status === 'rejected') assert.match(String(s.reason), /not enough credit/)
  const entries = await prisma.creditEntry.findMany({ where: { customerId: c.id }, orderBy: { createdAt: 'asc' } })
  const sum = entries.reduce((n, e) => n + e.amount, 0)
  assert.equal(sum, 3300 - 1944)
  assert.equal((await prisma.customer.findUniqueOrThrow({ where: { id: c.id } })).creditBalanceAmount, sum)
  let running = 0
  for (const e of entries) { running += e.amount; assert.ok(running >= 0); assert.ok(e.paymentId || e.orderId || e.claimId || e.note, 'every entry has a cause') }
  assert.equal((await Promise.all(orders.map((o) => order(o.orderId)))).filter((o) => o.paymentStatus === 'paid').length, 1)

  // A manager's adjustment: reason required, approval required, cannot go below zero, one entry per key.
  await assert.rejects(adjustCredit(prisma, store.counter.session, { customerId: c.id, amount: 500, reason: 'Apology for the wait', idempotencyKey: key() }), /manager must approve/)
  await assert.rejects(adjustCredit(prisma, store.manager.session, { customerId: c.id, amount: 500, reason: '', idempotencyKey: key() }), /why/)
  await assert.rejects(adjustCredit(prisma, store.manager.session, { customerId: c.id, amount: -(sum + 1), reason: 'Entered by mistake', idempotencyKey: key() }), /not enough credit/)
  const ak = key()
  const [a1, a2] = await Promise.all([1, 2].map(() => adjustCredit(prisma, store.manager.session, { customerId: c.id, amount: 500, kind: 'goodwill', reason: 'Apology for the wait', idempotencyKey: ak })))
  assert.equal(a1.entryId, a2.entryId)
  assert.equal((await customerCredit(prisma, store.counter.session, { customerId: c.id })).balanceAmount, sum + 500)

  // Refunding a credit purchase takes the credit (and its bonus) back; refused once it has been spent.
  const fresh = await makeCustomer(store)
  const bought = (await sellCredit(prisma, store.counter.session, { customerId: fresh.id, amount: 2000, tender: 'cash', idempotencyKey: key() })) as { paymentId: string }
  await refundPayment(prisma, store.manager.session, { paymentId: bought.paymentId, amount: 2000, reason: 'Bought by mistake', idempotencyKey: key() })
  assert.equal((await customerCredit(prisma, store.counter.session, { customerId: fresh.id })).balanceAmount, 0)
  await assert.rejects(refundPayment(prisma, store.manager.session, { paymentId: s1.paymentId, amount: 3000, reason: 'Wants the money back', idempotencyKey: key() }), /not enough credit/)
  await prisma.storeSettings.update({ where: { id: 1 }, data: { creditBonusPct: 0 } })
})

test('a promo code with one use left goes to one of two orders placed at the same moment', async () => {
  await prisma.promoCode.create({ data: { code: 'SPRING10', kind: 'percent', percentBps: 1000, maxUses: 1, oncePerCustomer: false } })
  const [c1, c2] = [await makeCustomer(store), await makeCustomer(store)]
  const made = await Promise.allSettled([c1, c2].map((c) => newOrder(c.id, 'Dress', 1, { promoCode: 'spring10' })))
  assert.equal(made.filter((m) => m.status === 'fulfilled').length, 1)
  assert.equal((await prisma.promoCode.findUniqueOrThrow({ where: { code: 'SPRING10' } })).usedCount, 1)
  const won = made.find((m) => m.status === 'fulfilled') as PromiseFulfilledResult<Created>
  // 18.00 less 10% = 16.20, plus 8% tax = 17.50 (rounded per line).
  assert.equal(won.value.totalAmount, 1750)
  assert.equal((await order(won.value.orderId)).adjustments.filter((a) => a.kind === 'promo').length, 1)
})

test('day close: expected cash from the day, payouts, over/short; a closed day takes no more money; reopen needs a manager', async () => {
  // A second location keeps this day apart from the other tests' money.
  const loc = await prisma.location.create({ data: { name: 'Dock Street', code: 'DS', taxRateBps: 800, taxName: 'Sales tax' } })
  const c = await makeCustomer(store)
  const at = { ...store.counter.session, data: { ...store.counter.session.data, defaultLocation: { id: loc.id } } } as typeof store.counter.session
  const o = await newOrder(c.id, 'Dress')
  const o2 = await newOrder(c.id, 'Tie')
  const cash = await recordPayment(prisma, at, { orderIds: [o.orderId], tender: 'cash', idempotencyKey: key() })
  await recordPayment(prisma, at, { orderIds: [o2.orderId], tender: 'check', reference: '2210', idempotencyKey: key() })
  await refundPayment(prisma, { ...store.manager.session, data: { ...store.manager.session.data, defaultLocation: { id: loc.id } } } as never, { paymentId: cash.paymentId, amount: 200, reason: 'Overcharged', idempotencyKey: key() })
  await assert.rejects(recordDrawerPayout(prisma, at, { locationId: loc.id, amount: 350, reason: 'Hangers from the supplier', idempotencyKey: key() }), /manager must approve/)
  const pk = key()
  const token = await pin('drawer_payout')
  const [out1, out2] = await Promise.all([1, 2].map(() => recordDrawerPayout(prisma, store.counter.session, { locationId: loc.id, amount: 350, reason: 'Hangers from the supplier', idempotencyKey: pk, approvalToken: token })))
  assert.equal(out1.payoutId, out2.payoutId)

  const summary = await dayCloseSummary(prisma, store.manager.session, { locationId: loc.id })
  const expected = summary.expected as { expectedCashAmount: number; takingsAmount: number; byTender: Record<string, { amount: number }> }
  assert.equal(summary.status, 'open')
  assert.equal(expected.byTender.cash.amount, o.totalAmount)
  assert.equal(expected.byTender.check.amount, o2.totalAmount)
  assert.equal(expected.expectedCashAmount, o.totalAmount - 200 - 350)
  assert.equal(expected.takingsAmount, o.totalAmount + o2.totalAmount)
  assert.equal(summary.payouts.length, 1)

  await assert.rejects(closeDay(prisma, store.counter.session, { locationId: loc.id, countedCashAmount: 0 }), Error)
  const closed = await closeDay(prisma, store.manager.session, { locationId: loc.id, countedCashAmount: expected.expectedCashAmount - 25, note: 'Short a quarter' })
  assert.equal(closed.overShortAmount, -25)
  await assert.rejects(closeDay(prisma, store.manager.session, { locationId: loc.id, countedCashAmount: 0 }), /already closed/)

  // Money taken after the close is booked on the next day; the closed day does not change.
  const o3 = await newOrder(c.id, 'Skirt')
  const late = await recordPayment(prisma, at, { orderIds: [o3.orderId], tender: 'cash', idempotencyKey: key() })
  const day = (await payment(cash.paymentId)).businessDate!
  assert.equal((await payment(late.paymentId)).businessDate!.getTime(), day.getTime() + 86_400_000)
  const frozen = await dayCloseSummary(prisma, store.manager.session, { locationId: loc.id, businessDate: closed.businessDate })
  assert.equal(frozen.status, 'closed')
  assert.equal((frozen.expected as typeof expected).expectedCashAmount, expected.expectedCashAmount)

  await assert.rejects(reopenDay(prisma, store.manager.session, { dayCloseId: closed.dayCloseId, reason: '' }), /why/)
  const reopened = await reopenDay(prisma, store.manager.session, { dayCloseId: closed.dayCloseId, reason: 'A check was left out' })
  assert.equal(reopened.status, 'reopened')
  assert.equal((await prisma.auditEvent.count({ where: { action: { in: ['day_closed', 'day_reopened'] }, subjectId: closed.dayCloseId } })), 2)
})

test('payMyOrders with credit says how much credit was taken and what is still owed', async () => {
  const c = await makeCustomer(store)
  const login = await makeStaff(CUSTOMER_ROLE)
  await prisma.customer.update({ where: { id: c.id }, data: { userId: login.user.id } })
  // Another location exists by now, so the till is the one this clerk works at.
  const clerk = await makeStaff(COUNTER_ROLE, [store.locationId])
  await sellCredit(prisma, clerk.session, { customerId: c.id, amount: 1000, tender: 'cash', idempotencyKey: key() })
  const o = await newOrder(c.id, 'Dress')
  const k = key()
  const part = (await payMyOrders(prisma, login.session, { orderIds: [o.orderId], method: 'account_credit', idempotencyKey: k })) as { appliedAmount: number; remainingAmount: number; amount: number }
  assert.equal(part.appliedAmount, part.amount)
  assert.ok(part.appliedAmount > 0 && part.appliedAmount <= 1000 + Math.round(1000 * 0.1))
  assert.equal(part.remainingAmount, o.totalAmount - part.appliedAmount)
  assert.ok(part.remainingAmount > 0, 'the credit did not cover the whole order')
  // Same key again: the same payment, the same answer.
  const again = (await payMyOrders(prisma, login.session, { orderIds: [o.orderId], method: 'account_credit', idempotencyKey: k })) as { appliedAmount: number; remainingAmount: number }
  assert.deepEqual([again.appliedAmount, again.remainingAmount], [part.appliedAmount, part.remainingAmount])
})
