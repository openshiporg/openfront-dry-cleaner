import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { keystoneContext } from '../../features/keystone/context'
import { key, makeCustomer, makeStore, prisma, type Store } from './helpers'

let store: Store
before(async () => { store = await makeStore() })
after(async () => { await prisma.$disconnect() })

const as = (session?: unknown) => (session ? keystoneContext.withSession(session) : keystoneContext)
type Result = { success: boolean; error: string | null; data: any }

test('the counter commands answer through GraphQL as CommandResult, and refuse a visitor', async () => {
  const c = await makeCustomer(store)
  const mutation = `mutation($input: OrderDraftInput!) { createCounterOrder(input: $input) { success error data } }`
  const input = { customerId: c.id, locationId: store.locationId, lines: [{ productId: store.product('Dress').id, quantity: 1 }], idempotencyKey: key() }
  const anon = await as().graphql.raw({ query: mutation, variables: { input } })
  assert.equal((anon.data as { createCounterOrder: Result }).createCounterOrder.success, false)
  assert.equal(await prisma.order.count(), 0)

  const made = (await as(store.counter.session).graphql.raw({ query: mutation, variables: { input } })) as { errors?: unknown; data: { createCounterOrder: Result } }
  assert.equal(made.errors, undefined)
  assert.equal(made.data.createCounterOrder.success, true)
  assert.equal(made.data.createCounterOrder.data.totalAmount, 1944)

  const found = (await as(store.counter.session).graphql.raw({ query: `query($q: String) { findOrders(query: $q) { success data } posCatalog { success data } setupStatus { success data } }`, variables: { q: made.data.createCounterOrder.data.ticketNumber } })) as { errors?: unknown; data: Record<string, Result> }
  assert.equal(found.errors, undefined)
  assert.equal(found.data.findOrders.data.orders.length, 1)
  assert.ok(found.data.posCatalog.data.sections.length >= 7)
  assert.equal(found.data.setupStatus.data.setupDone, true)
})

test('state and money lists cannot be written through the generic API, even by the owner', async () => {
  const owner = as(store.owner.session)
  const o = await prisma.order.findFirstOrThrow()
  const update = await owner.graphql.raw({ query: `mutation($id: ID!) { updateOrder(where: { id: $id }, data: { status: "completed", paidAmount: 999999 }) { id } }`, variables: { id: o.id } })
  assert.ok(update.errors?.length)
  const pay = await owner.graphql.raw({ query: `mutation { createPayment(data: { amount: 100 }) { id } }` })
  assert.ok(pay.errors?.length)
  const after = await prisma.order.findUniqueOrThrow({ where: { id: o.id } })
  assert.equal(after.status, 'received')
  assert.equal(after.paidAmount, 0)
  // The PIN is stored hashed and is never readable: the field answers null to everyone.
  const stored = await prisma.user.findUniqueOrThrow({ where: { id: store.manager.user.id }, select: { pin: true } })
  assert.ok(stored.pin.startsWith('s1$') && !stored.pin.includes('4821'))
  const pins = (await owner.graphql.raw({ query: `{ users { id pin } }` })) as { data: { users: Array<{ pin: string | null }> } }
  assert.ok(pins.data.users.length >= 3)
  assert.ok(pins.data.users.every((u) => u.pin === null))
  const set = await owner.graphql.raw({ query: `mutation($id: ID!) { updateUser(where: { id: $id }, data: { pin: "1111" }) { id } }`, variables: { id: store.manager.user.id } })
  assert.ok(set.errors?.length)
})
