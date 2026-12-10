import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { PrismaClient } from '@prisma/client'

import { customerDetail } from '../../features/keystone/utils/customers'
import { createCounterOrder } from '../../features/keystone/utils/orders'
import { recordPayment } from '../../features/keystone/utils/payments'
import { posCatalog } from '../../features/keystone/utils/setup'
import { findOrders, orderDetail, readyOrdersForCustomer } from '../../features/keystone/utils/views'
import { markReady } from '../../features/keystone/utils/workflow'
import { key, makeCustomer, makeStore, prisma, type Store } from './helpers'

/**
 * Round trips to the database. A database a network hop away costs a fixed
 * time per statement, so the reads behind a dashboard page and one cash
 * payment are held to a small, fixed number of statements here.
 */

let store: Store
const counted = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
let statements: string[] = []
counted.$on('query', (e) => { statements.push(e.query) })

/** Runs one command on a client that reports every statement it sends. */
async function measure<T>(name: string, work: (db: PrismaClient) => Promise<T>) {
  statements = []
  const t = Date.now()
  const result = await work(counted)
  const ms = Date.now() - t
  const sent = statements.filter((q) => !/^(BEGIN|COMMIT|ROLLBACK|DEALLOCATE)/i.test(q))
  console.log(`round trips: ${name} ${sent.length} statements (${statements.length} with begin and commit), ${ms} ms`)
  if (process.env.SHOW_STATEMENTS) for (const q of statements) console.log(`   ${q.replace(/\s+/g, ' ').slice(0, 150)}`)
  const begin = statements.findIndex((q) => /^BEGIN/i.test(q)), commit = statements.findIndex((q) => /^COMMIT/i.test(q))
  return { result, count: sent.length, locked: begin >= 0 && commit > begin ? commit - begin - 1 : 0, ms }
}

before(async () => { store = await makeStore(); await counted.$connect() })
after(async () => { await counted.$disconnect(); await prisma.$disconnect() })

test('the reads behind the counter screens and one cash payment need a small, fixed number of statements', async () => {
  const c = await makeCustomer(store)
  const lines = [{ productId: store.product('Dress').id, quantity: 2 }, { productId: store.product('Tie').id, quantity: 1 }, { productId: store.product('Wash and fold').id, weightGrams: 4000 }]
  const o = (await createCounterOrder(prisma, store.counter.session, { customerId: c.id, locationId: store.locationId, lines: lines as never, idempotencyKey: key() })) as { orderId: string; totalAmount: number }
  const second = (await createCounterOrder(prisma, store.counter.session, { customerId: c.id, locationId: store.locationId, lines: lines.slice(0, 1) as never, idempotencyKey: key() })) as { orderId: string }
  await markReady(prisma, store.counter.session, { orderIds: [o.orderId, second.orderId], rackLabel: 'A12' })

  const detail = await measure('orderDetail', (db) => orderDetail(db, store.counter.session, { id: o.orderId }))
  assert.equal(detail.result.order.garments.length, 4)
  const found = await measure('findOrders', (db) => findOrders(db, store.counter.session, { tab: 'ready' }))
  assert.equal(found.result.orders.length, 2)
  const catalog = await measure('posCatalog', (db) => posCatalog(db, store.counter.session, { customerId: c.id }))
  assert.ok(catalog.result.sections.length >= 7)
  const customer = await measure('customerDetail', (db) => customerDetail(db, store.counter.session, { id: c.id }))
  assert.ok(customer.result)
  const ready = await measure('readyOrdersForCustomer', (db) => readyOrdersForCustomer(db, store.counter.session, { customerId: c.id }))
  assert.equal(ready.result.ready.length, 2)

  const one = await measure('recordPayment, cash, one order', (db) => recordPayment(db, store.counter.session, { orderIds: [o.orderId], tender: 'cash', tenderedAmount: 10_000, idempotencyKey: key() }))
  assert.equal(one.result.amount, o.totalAmount)
  assert.equal(one.result.orders[0].balanceAmount, 0)

  const limits = (process.env.ROUND_TRIP_LIMITS ?? 'on') !== 'off'
  if (limits) {
    for (const read of [detail, found, catalog, customer, ready]) assert.ok(read.count <= 9, `a page read took ${read.count} statements`)
    assert.ok(one.locked <= 13, `one cash payment took ${one.locked} statements while it held the order`)
    assert.ok(one.count <= 19, `one cash payment took ${one.count} statements`)
  }
})
