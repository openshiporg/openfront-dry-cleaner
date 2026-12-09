/**
 * Dossier 5.10 invariants 1, 2, 3, 7, 9, 11 and 12, through the real commands
 * against Postgres. Where a later milestone's command does not exist yet (the
 * plant scan), the test sets the garment stage directly and says so.
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { keystoneContext } from '../../features/keystone/context'
import { CUSTOMER_ROLE } from '../../features/keystone/access'
import { createCounterOrder, detailOrder } from '../../features/keystone/utils/orders'
import { recordPayment } from '../../features/keystone/utils/payments'
import { findOrders, orderDetail } from '../../features/keystone/utils/views'
import { findCustomers } from '../../features/keystone/utils/customers'
import { markReady, releaseOrder, startProcessing } from '../../features/keystone/utils/workflow'
import { expectedTotals, seeded, type Case } from './expected-totals'
import { key, makeCustomer, makeStaff, makeStore, order, prisma, type Store } from './helpers'

let store: Store
before(async () => { store = await makeStore() })
after(async () => { await prisma.$disconnect() })

type Created = { orderId: string; ticketNumber: string; totalAmount: number }
const take = (s: Store, customerId: string, lines: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) =>
  createCounterOrder(prisma, s.counter.session, { customerId, locationId: s.locationId, lines, idempotencyKey: key(), ...extra }) as Promise<Created>

test('12 and 11: with no card, email or text provider set, the whole counter loop works, messages are logged as skipped with their text, and each status change wrote one event with an actor', async () => {
  for (const name of ['STRIPE_SECRET_KEY', 'SMTP_HOST', 'TWILIO_ACCOUNT_SID']) assert.equal(process.env[name] ?? '', '', `${name} must be unset for this test`)
  const c = await makeCustomer(store)
  const made = await take(store, c.id, [], { isQuickDrop: true, bagsIn: 1 })
  await detailOrder(prisma, store.counter.session, { orderId: made.orderId, lines: [{ productId: store.product('Shirt on hanger').id, quantity: 2 }, { productId: store.product('Wash and fold').id, weightGrams: 5000 }] })
  await startProcessing(prisma, store.counter.session, { orderIds: [made.orderId] })
  await markReady(prisma, store.counter.session, { orderIds: [made.orderId], rackLabel: 'C-7' })
  let o = await order(made.orderId)
  await releaseOrder(prisma, store.counter.session, { orderIds: [o.id], payment: { tender: 'cash', tenderedAmount: o.balanceAmount, idempotencyKey: key() } })
  o = await order(o.id)
  assert.equal(o.status, 'completed')
  assert.equal(o.paymentStatus, 'paid')

  const moves = o.events.filter((e) => e.kind === 'status').sort((a, b) => a.at.getTime() - b.at.getTime() || a.createdAt.getTime() - b.createdAt.getTime())
  assert.deepEqual(moves.map((e) => `${e.fromStatus}>${e.toStatus}`).sort(), ['>received', 'in_process>ready', 'ready>completed', 'received>in_process'])
  assert.ok(moves.every((e) => e.actorId === store.counter.user.id))
  const pieces = await prisma.garmentEvent.findMany({ where: { orderId: o.id } })
  assert.ok(pieces.length >= 3 && pieces.every((e) => e.actorId))

  const log = await prisma.notificationLog.findMany({ where: { orderId: o.id } })
  assert.ok(log.length >= 4)
  assert.ok(log.every((row) => row.status === 'skipped' && row.error && row.body.length > 20), 'every message is logged as skipped, with a reason and its text')
  assert.deepEqual([...new Set(log.map((r) => r.channel))].sort(), ['email', 'sms'])
  assert.ok(log.some((r) => r.kind === 'ready' && r.body.includes(o.ticketNumber)))
})

test('1: twenty drop-offs at once get twenty different ticket numbers with no gap', async () => {
  const c = await makeCustomer(store)
  const before = (await prisma.counter.findUniqueOrThrow({ where: { name: 'ticket' } })).value
  const made = await Promise.all(Array.from({ length: 20 }, () => take(store, c.id, [{ productId: store.product('Tie').id, quantity: 1 }])))
  const numbers = made.map((m) => Number(m.ticketNumber)).sort((a, b) => a - b)
  assert.deepEqual(numbers, Array.from({ length: 20 }, (_, i) => before + 1 + i))
  assert.equal((await prisma.counter.findUniqueOrThrow({ where: { name: 'ticket' } })).value, before + 20)
  // A refused order uses no number.
  await assert.rejects(take(store, c.id, [{ productId: 'nope', quantity: 1 }]), Error)
  const next = await take(store, c.id, [{ productId: store.product('Tie').id, quantity: 1 }])
  assert.equal(Number(next.ticketNumber), before + 21)
})

test('2: saved orders carry the totals a separate calculation gives (pieces, weight, upcharges, line and order discounts, tax)', async () => {
  const c = await makeCustomer(store)
  await prisma.customer.update({ where: { id: c.id }, data: { orderCount: 3 } })
  const upcharges = await prisma.upcharge.findMany()
  const products = ['Pants', 'Dress', 'Shirt on hanger', '2-piece suit', 'Sweater', 'Comforter'].map((n) => store.product(n))
  const prices = new Map((await prisma.priceListEntry.findMany({ where: { priceListId: store.priceListId } })).map((e) => [e.productId, e.price]))
  for (let n = 1; n <= 6; n++) {
    const r = seeded(1000 + n)
    const picked = Array.from({ length: r.int(1, 4) }, () => {
      const weight = r.chance(0.25)
      const product = weight ? store.product('Wash and fold') : r.pick(products)
      const ups = weight ? [] : Array.from({ length: r.chance(0.5) ? 1 : 0 }, () => r.pick(upcharges))
      const quantity = weight ? 1 : r.int(1, 4)
      const unitPrice = prices.get(product.id)!
      const lineDiscount = !weight && r.chance(0.3) ? r.int(1, Math.floor((unitPrice * quantity) / 10)) : 0
      return { product, weight, quantity, unitPrice, grams: weight ? r.int(1000, 12_000) : 0, ups, lineDiscount }
    })
    const manual = r.chance(0.5) ? { percentBps: r.int(1, 15) * 100, amount: 0 } : null
    const made = await take(store, c.id, picked.map((p) => ({ productId: p.product.id, quantity: p.quantity, weightGrams: p.weight ? p.grams : undefined, upchargeIds: p.ups.map((u) => u.id), discountAmount: p.lineDiscount || undefined })), manual ? { discount: { percentBps: manual.percentBps } } : {})
    const expected: Case = {
      weightUnit: 'lb', expressPct: 0, minimumAmount: 0, deliveryFee: 0, deliveryFreeOver: 0, firstOrderPct: 0, standingBps: 0, manual, promo: null, taxBps: 800, inclusive: false, taxDeliveryFee: false, taxExpressFee: false,
      lines: picked.map((p) => ({ weight: p.weight, quantity: p.quantity, unitPrice: p.unitPrice, grams: p.grams, minimumGrams: p.product.minimumWeightGrams, taxable: true, lineDiscount: p.lineDiscount, upcharges: p.ups.map((u) => (u.kind === 'percent' ? { percentBps: u.percentBps } : { amount: u.amount })) })),
    }
    const o = await order(made.orderId)
    assert.deepEqual({ subtotalAmount: o.subtotalAmount, discountAmount: o.discountAmount, feesAmount: o.feesAmount, taxAmount: o.taxAmount, totalAmount: o.totalAmount }, expectedTotals(expected), `order ${n}`)
    assert.equal(o.lines.reduce((s, l) => s + l.taxAmount, 0) + o.adjustments.reduce((s, a) => s + a.taxAmount, 0), o.taxAmount)
    assert.equal(o.balanceAmount, o.totalAmount)
  }
})

test('7: in garment mode an order is not ready until every piece is assembled; a missing piece needs a manager to release it short; unpaid goods need a manager or an account', async () => {
  await prisma.storeSettings.update({ where: { id: 1 }, data: { trackingLevel: 'garment' } })
  try {
    const c = await makeCustomer(store)
    const made = await take(store, c.id, [{ productId: store.product('Pants').id, quantity: 3 }])
    await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [made.orderId] }), /received/)
    await startProcessing(prisma, store.counter.session, { orderIds: [made.orderId] })
    await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [made.orderId] }), /not assembled/)
    // The plant scan arrives in a later milestone: set the stages it would set.
    const pieces = (await order(made.orderId)).garments
    await prisma.garment.updateMany({ where: { id: { in: pieces.slice(0, 2).map((g) => g.id) } }, data: { stage: 'assembled' } })
    await prisma.garment.update({ where: { id: pieces[2].id }, data: { stage: 'missing' } })
    await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [made.orderId] }), /missing/)
    await assert.rejects(markReady(prisma, store.counter.session, { orderIds: [made.orderId], releaseShort: true }), Error)
    assert.equal((await order(made.orderId)).status, 'in_process')
    await markReady(prisma, store.manager.session, { orderIds: [made.orderId], releaseShort: true, rackLabel: 'D-1' })
    let o = await order(made.orderId)
    assert.equal(o.status, 'ready')
    assert.equal(o.releasedShort, true)

    await assert.rejects(releaseOrder(prisma, store.counter.session, { orderIds: [o.id] }), /owes/)
    await assert.rejects(releaseOrder(prisma, store.counter.session, { orderIds: [o.id], releaseUnpaid: true, overrideReason: 'Will pay Friday' }), Error)
    assert.equal((await order(o.id)).status, 'ready')
    await releaseOrder(prisma, store.manager.session, { orderIds: [o.id], releaseUnpaid: true, overrideReason: 'Will pay Friday' })
    o = await order(o.id)
    assert.equal(o.status, 'completed')
    assert.equal(o.paymentStatus, 'unpaid')
    assert.equal(o.releaseOverrideReason, 'Will pay Friday')
    assert.equal(o.garments.find((g) => g.id === pieces[2].id)!.stage, 'missing')
    assert.equal(await prisma.managerApproval.count({ where: { subjectId: o.id, status: 'consumed' } }), 2)
  } finally {
    await prisma.storeSettings.update({ where: { id: 1 }, data: { trackingLevel: 'order' } })
  }
})

test('3: for every order, paid = allocations of successful payments less refunds, balance = total less paid, and the payment status follows', async () => {
  const c = await makeCustomer(store)
  const a = await take(store, c.id, [{ productId: store.product('Dress').id, quantity: 1 }])
  const b = await take(store, c.id, [{ productId: store.product('Skirt').id, quantity: 1 }])
  await recordPayment(prisma, store.counter.session, { orderIds: [a.orderId], tender: 'check', amount: 700, reference: '2210', idempotencyKey: key() })
  await recordPayment(prisma, store.counter.session, { orderIds: [a.orderId, b.orderId], tender: 'cash', tenderedAmount: 10_000, idempotencyKey: key() })
  const orders = await prisma.order.findMany({ include: { allocations: { include: { payment: true } }, lines: { where: { status: 'active' } } } })
  assert.ok(orders.length >= 2)
  for (const o of orders) {
    const paid = o.allocations.filter((x) => ['succeeded', 'partially_refunded', 'refunded'].includes(x.payment.status)).reduce((n, x) => n + x.amount - x.refundedAmount, 0)
    assert.equal(o.paidAmount, paid, o.ticketNumber)
    assert.equal(o.balanceAmount, o.totalAmount - paid, o.ticketNumber)
    const want = o.totalAmount > 0 && paid >= o.totalAmount ? 'paid' : paid > 0 ? 'partially_paid' : o.totalAmount === 0 && o.lines.length ? 'paid' : 'unpaid'
    assert.equal(o.paymentStatus, want, o.ticketNumber)
  }
  for (const p of await prisma.payment.findMany({ include: { allocations: true } })) assert.equal(p.allocations.reduce((n, x) => n + x.amount, 0), p.amount - p.tipAmount, p.number)
  assert.equal((await order(a.orderId)).allocations.length, 2)
})

test('9: a customer login gets no rows from any generic list and no staff command', async () => {
  const c = await makeCustomer(store)
  const login = await makeStaff(CUSTOMER_ROLE)
  await prisma.customer.update({ where: { id: c.id }, data: { userId: login.user.id } })
  const mine = await take(store, c.id, [{ productId: store.product('Tie').id, quantity: 1 }])
  const ctx = keystoneContext.withSession(login.session)
  const seen: string[] = []
  for (const list of Object.keys(ctx.query)) {
    const rows = await (ctx.query as unknown as Record<string, { findMany(args: { query: string; take: number }): Promise<Array<{ id: string }>> }>)[list].findMany({ query: 'id', take: 5 }).catch(() => [])
    // Their own login row is the one thing a signed-in person may read (the session needs it).
    if (list === 'User') assert.deepEqual(rows.map((r) => r.id), [login.user.id])
    else if (rows.length) seen.push(`${list}: ${rows.length}`)
  }
  assert.deepEqual(seen, [])
  await assert.rejects(findOrders(prisma, login.session, {}), Error)
  await assert.rejects(orderDetail(prisma, login.session, { id: mine.orderId }), Error)
  await assert.rejects(findCustomers(prisma, login.session, { query: 'Reyes' }), Error)
  await assert.rejects(take({ ...store, counter: login } as Store, c.id, [{ productId: store.product('Tie').id, quantity: 1 }]), Error)
  await assert.rejects(recordPayment(prisma, login.session, { orderIds: [mine.orderId], tender: 'cash', amount: 100, idempotencyKey: key() }), Error)
})
