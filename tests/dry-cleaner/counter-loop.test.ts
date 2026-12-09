import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { approveWithPin } from '../../features/keystone/utils/approvals'
import { amendOrder, cancelOrder, createCounterOrder, detailOrder, priceQuote } from '../../features/keystone/utils/orders'
import { recordPayment } from '../../features/keystone/utils/payments'
import { findOrders, orderDetail, readyOrdersForCustomer } from '../../features/keystone/utils/views'
import { markReady, releaseOrder, reopenOrder, startProcessing } from '../../features/keystone/utils/workflow'
import { runOnboarding } from '../../features/keystone/utils/setup'
import { printPage } from '../../features/keystone/api/print'
import { BASE_SETUP, key, makeCustomer, makeStore, order, prisma, type Store } from './helpers'

let store: Store
before(async () => { store = await makeStore() })
after(async () => { await prisma.$disconnect() })

const draft = (s: Store, customerId: string, lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) => ({ customerId, locationId: s.locationId, lines, idempotencyKey: key(), ...extra })
type Created = { orderId: string; ticketNumber: string; totalAmount: number; balanceAmount: number; status: string; replayed: boolean; pieceCount: number }

test('setup makes the store usable and cannot be run twice', async () => {
  const settings = await prisma.storeSettings.findUniqueOrThrow({ where: { id: 1 } })
  assert.equal(settings.name, 'Harbor Cleaners')
  assert.ok(settings.setupCompletedAt)
  assert.ok((await prisma.product.count()) > 20)
  assert.equal(await prisma.customer.count(), 0)
  assert.equal(await prisma.order.count(), 0)
  await assert.rejects(runOnboarding(prisma, store.owner.session, BASE_SETUP), /already done/)
  await assert.rejects(runOnboarding(prisma, store.counter.session, BASE_SETUP), Error)
})

test('drop-off to pickup: quote equals the order, one garment per piece, ready, paid, released', async () => {
  const c = await makeCustomer(store)
  const lines = [{ productId: store.product('Shirt on hanger').id, quantity: 3 }, { productId: store.product('2-piece suit').id, quantity: 1 }]
  const quote = await priceQuote(prisma, store.counter.session, draft(store, c.id, lines))
  // 3 x 4.15 + 20.00 = 32.45; 8% tax per line: 1.00 + 1.60.
  assert.equal(quote.taxAmount, 260)
  assert.equal(quote.totalAmount, 3505)

  const input = draft(store, c.id, lines)
  const made = (await createCounterOrder(prisma, store.counter.session, input)) as Created
  assert.equal(made.totalAmount, 3505)
  assert.equal(made.status, 'received')
  assert.equal(made.pieceCount, 5)
  const again = (await createCounterOrder(prisma, store.counter.session, input)) as Created
  assert.equal(again.orderId, made.orderId)
  assert.equal(again.replayed, true)

  let o = await order(made.orderId)
  assert.equal(o.garments.length, 5)
  assert.deepEqual(o.garments.map((g) => g.code).sort(), [1, 2, 3, 4, 5].map((n) => `${made.ticketNumber}-0${n}`))
  assert.equal(o.paymentStatus, 'unpaid')
  assert.equal(o.events.filter((e) => e.kind === 'status').length, 1)

  await markReady(prisma, store.counter.session, { orderIds: [o.id], rackLabel: 'a-14', bagsOut: 1, hangingCount: 5 })
  o = await order(o.id)
  assert.equal(o.status, 'ready')
  assert.equal(o.rackLabel, 'A-14')
  assert.deepEqual(o.events.filter((e) => e.kind === 'status').map((e) => e.toStatus).sort(), ['in_process', 'ready', 'received'])
  assert.equal(await prisma.notificationLog.count({ where: { orderId: o.id, kind: 'ready' } }) > 0, true)

  const pickup = (await readyOrdersForCustomer(prisma, store.counter.session, { customerId: c.id })) as { ready: unknown[]; dueAmount: number }
  assert.equal(pickup.ready.length, 1)
  assert.equal(pickup.dueAmount, 3505)

  // Unpaid: the counter cannot hand it over without a manager.
  await assert.rejects(releaseOrder(prisma, store.counter.session, { orderIds: [o.id] }), Error)
  assert.equal((await order(o.id)).status, 'ready')

  const payKey = key()
  const released = (await releaseOrder(prisma, store.counter.session, { orderIds: [o.id], payment: { tender: 'cash', tenderedAmount: 4000, idempotencyKey: payKey } })) as { payment: { amount: number; changeDueAmount: number; paymentId: string } }
  assert.equal(released.payment.amount, 3505)
  assert.equal(released.payment.changeDueAmount, 495)
  o = await order(o.id)
  assert.equal(o.status, 'completed')
  assert.equal(o.paymentStatus, 'paid')
  assert.equal(o.balanceAmount, 0)
  assert.equal(o.paidAmount, 3505)
  assert.ok(o.garments.every((g) => g.stage === 'released'))
  // The same tap again takes no second payment.
  await assert.rejects(releaseOrder(prisma, store.counter.session, { orderIds: [o.id], payment: { tender: 'cash', tenderedAmount: 4000, idempotencyKey: payKey } }), Error)
  assert.equal(await prisma.payment.count({ where: { allocations: { some: { orderId: o.id } } } }), 1)
})

test('a payment replayed with the same key is one payment; over-payment by card is refused', async () => {
  const c = await makeCustomer(store)
  const a = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Dress').id, quantity: 1 }]))) as Created
  const b = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Tie').id, quantity: 2 }]))) as Created
  assert.notEqual(a.ticketNumber, b.ticketNumber)
  const due = a.totalAmount + b.totalAmount
  await assert.rejects(recordPayment(prisma, store.counter.session, { orderIds: [a.orderId, b.orderId], tender: 'card_external', amount: due + 100, idempotencyKey: key() }), Error)
  const k = key()
  const [p1, p2] = await Promise.all([1, 2].map(() => recordPayment(prisma, store.counter.session, { orderIds: [a.orderId, b.orderId], tender: 'card_external', amount: due, reference: 'AUTH 0042', idempotencyKey: k }))) as Array<{ paymentId: string; replayed: boolean }>
  assert.equal(p1.paymentId, p2.paymentId)
  assert.equal([p1, p2].filter((p) => p.replayed).length, 1)
  const [oa, ob] = [await order(a.orderId), await order(b.orderId)]
  assert.equal(oa.paymentStatus, 'paid')
  assert.equal(ob.paymentStatus, 'paid')
  assert.equal(oa.allocations.length + ob.allocations.length, 2)
  const paid = await prisma.paymentAllocation.aggregate({ where: { orderId: { in: [a.orderId, b.orderId] } }, _sum: { amount: true } })
  assert.equal(paid._sum.amount, due)
  await assert.rejects(recordPayment(prisma, store.counter.session, { orderIds: [a.orderId], tender: 'cash', amount: 100, idempotencyKey: key() }), Error)
})

test('a part payment leaves a balance, and tickets are never reused under concurrency', async () => {
  const c = await makeCustomer(store)
  const made = (await Promise.all([1, 2, 3, 4].map(() => createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Pants').id, quantity: 1 }]))))) as Created[]
  assert.equal(new Set(made.map((m) => m.ticketNumber)).size, 4)
  await recordPayment(prisma, store.counter.session, { orderIds: [made[0].orderId], tender: 'check', amount: 500, reference: '1021', idempotencyKey: key() })
  const o = await order(made[0].orderId)
  assert.equal(o.paymentStatus, 'partially_paid')
  assert.equal(o.balanceAmount, o.totalAmount - 500)
})

test('a price override over the limit needs a manager PIN; a wrong PIN is refused; a token is used once', async () => {
  const c = await makeCustomer(store)
  const lines = [{ productId: store.product('Gown').id, quantity: 1, unitPrice: 1000, overrideReason: 'Regular customer' }]
  await assert.rejects(createCounterOrder(prisma, store.counter.session, draft(store, c.id, lines)), Error)
  await assert.rejects(approveWithPin(prisma, store.counter.session, { pin: '0000', action: 'price_override' }), /PIN/)
  const { approvalToken } = (await approveWithPin(prisma, store.counter.session, { pin: '4821', action: 'price_override' })) as { approvalToken: string }
  const made = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, lines, { approvalToken }))) as Created
  assert.equal(made.totalAmount, 1080)
  const o = await order(made.orderId)
  assert.equal(o.lines[0].overrideApprovedById, store.manager.user.id)
  await assert.rejects(createCounterOrder(prisma, store.counter.session, draft(store, c.id, lines, { approvalToken })), Error)
  // A manager's own session needs no PIN.
  const own = (await createCounterOrder(prisma, store.manager.session, draft(store, c.id, lines))) as Created
  assert.equal(own.totalAmount, 1080)
})

test('quick drop: bags now, itemised later, then the total exists', async () => {
  const c = await makeCustomer(store)
  await assert.rejects(createCounterOrder(prisma, store.counter.session, draft(store, c.id, [], { isQuickDrop: true, bagsIn: 0 })), Error)
  const made = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [], { isQuickDrop: true, bagsIn: 2 }))) as Created
  let o = await order(made.orderId)
  assert.equal(o.needsDetail, true)
  assert.equal(o.totalAmount, 0)
  await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [o.id] }), Error)
  await detailOrder(prisma, store.counter.session, { orderId: o.id, lines: [{ productId: store.product('Wash and fold').id, weightGrams: 6804 }] })
  o = await order(o.id)
  assert.equal(o.needsDetail, false)
  // 15 lb at 2.00 = 30.00, plus 8% tax.
  assert.equal(o.totalAmount, 3240)
  assert.equal(o.garments.filter((g) => g.stage !== 'cancelled').length >= 1, true)
})

test('amending after intake re-prices and logs the change; a completed order cannot be amended', async () => {
  const c = await makeCustomer(store)
  const made = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Sweater').id, quantity: 1 }]))) as Created
  await amendOrder(prisma, store.counter.session, { orderId: made.orderId, addLines: [{ productId: store.product('Skirt').id, quantity: 1 }], reason: 'Customer added a skirt' })
  let o = await order(made.orderId)
  assert.equal(o.totalAmount, Math.round(1495 * 1.08) + Math.round(1025 * 1.08))
  assert.equal(o.garments.filter((g) => g.stage !== 'cancelled').length, 2)
  assert.ok(o.events.some((e) => e.kind === 'amend'))
  await startProcessing(prisma, store.counter.session, { orderIds: [o.id] })
  await markReady(prisma, store.counter.session, { orderIds: [o.id], rackLabel: 'B-2' })
  await releaseOrder(prisma, store.counter.session, { orderIds: [o.id], payment: { tender: 'cash', tenderedAmount: o.totalAmount, idempotencyKey: key() } })
  await assert.rejects(amendOrder(prisma, store.counter.session, { orderId: o.id, removeLineIds: [o.lines[0].id], reason: 'x' }), Error)
  o = await order(o.id)
  assert.equal(o.status, 'completed')
})

test('cancel is allowed only before work starts; reopen needs a manager', async () => {
  const c = await makeCustomer(store)
  const a = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Blouse').id, quantity: 1 }]))) as Created
  await cancelOrder(prisma, store.counter.session, { orderId: a.orderId, reason: 'Customer changed their mind', goodsReturned: true })
  assert.equal((await order(a.orderId)).status, 'cancelled')
  const b = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Blouse').id, quantity: 1 }]))) as Created
  await markReady(prisma, store.counter.session, { orderIds: [b.orderId] })
  await assert.rejects(cancelOrder(prisma, store.counter.session, { orderId: b.orderId, reason: 'Too late' }), Error)
  await assert.rejects(reopenOrder(prisma, store.counter.session, { orderId: b.orderId, reason: 'Found a stain' }), Error)
  await reopenOrder(prisma, store.manager.session, { orderId: b.orderId, reason: 'Found a stain' })
  assert.equal((await order(b.orderId)).status, 'in_process')
})

test('lists, detail and the printed ticket; no session and no token gets nothing', async () => {
  const c = await makeCustomer(store)
  const made = (await createCounterOrder(prisma, store.counter.session, draft(store, c.id, [{ productId: store.product('Tie').id, quantity: 1 }]))) as Created
  const found = (await findOrders(prisma, store.counter.session, { query: made.ticketNumber })) as { orders: Array<{ id: string }> }
  assert.deepEqual(found.orders.map((o) => o.id), [made.orderId])
  const byPiece = (await findOrders(prisma, store.counter.session, { query: `${made.ticketNumber}-01` })) as { orders: Array<{ id: string }> }
  assert.equal(byPiece.orders[0]?.id, made.orderId)
  const detail = (await orderDetail(prisma, store.counter.session, { id: made.orderId })) as { actions: Record<string, unknown>; order: Record<string, unknown> }
  assert.equal(detail.actions.markReady, true)
  assert.equal(detail.actions.release, false)
  assert.equal('publicToken' in detail.order, false)
  await assert.rejects(findOrders(prisma, undefined, {}), Error)

  const o = await order(made.orderId)
  const url = `https://shop.invalid/api/print/ticket/${o.id}`
  assert.equal((await printPage(new Request(url), 'ticket', o.id)).status, 404)
  assert.equal((await printPage(new Request(`${url}?token=${'x'.repeat(32)}`), 'ticket', o.id)).status, 404)
  const res = await printPage(new Request(`${url}?token=${o.publicToken}`), 'ticket', o.id)
  assert.equal(res.status, 200)
  const html = await res.text()
  assert.ok(html.includes(made.ticketNumber) && html.includes('<svg') && html.includes('Harbor Cleaners') && html.includes('Balance due'))
  // Tags are for staff only.
  assert.equal((await printPage(new Request(`https://shop.invalid/api/print/tags/${o.id}?token=${o.publicToken}`), 'tags', o.id)).status, 404)
})
