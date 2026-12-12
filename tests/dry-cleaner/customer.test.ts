import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { keystoneContext } from '../../features/keystone/context'
import { addDays } from '../../features/keystone/utils/business'
import { availableSlots } from '../../features/keystone/utils/delivery'
import { key, makeCustomer, makeStore, prisma, type Store } from './helpers'

/**
 * The customer and public commands (storefront S1 to S15), through the real
 * GraphQL API. Invariant 9: a customer reaches only their own rows, through
 * `my*` commands, generic lists and tokens.
 */

let store: Store
before(async () => {
  store = await makeStore({ delivery: { postalCodes: ['10001'], weekdays: [0, 1, 2, 3, 4, 5, 6], windowStart: '17:00', windowEnd: '20:00', maxBookings: 5, feeAmount: 500 } }, { requireCardForPickup: false, customerPicksDeliverySlot: true })
})
after(async () => { await prisma.$disconnect() })

type R = { success: boolean; error: string | null; data: any }
const call = async (query: string, variables: Record<string, unknown> = {}, session?: unknown): Promise<R> => {
  const ctx = session ? keystoneContext.withSession(session as never) : keystoneContext
  const res = (await ctx.graphql.raw({ query, variables })) as { data?: Record<string, R>; errors?: Array<{ message: string }> }
  if (res.errors?.length) throw new Error(res.errors.map((e) => e.message).join('; '))
  return Object.values(res.data!)[0]
}
const firstWindow = async (from: string) => {
  const open = await availableSlots(prisma, undefined, { postalCode: '10001', kind: 'pickup', fromDate: from, days: 14 })
  const day = open.days.find((d) => d.slots.some((s) => !s.full))!
  return { slotId: day.slots[0].slotId, date: day.date }
}
const today = () => new Date().toISOString().slice(0, 10)

test('S1 to S5: a visitor sees the shop and prices, books a pickup as a guest, tracks it by link and by ticket plus phone', async () => {
  const shop = await call(`{ publicStore { success error data } }`)
  assert.equal(shop.success, true)
  assert.equal(shop.data.name, 'Harbor Cleaners')
  assert.equal(typeof shop.data.cardPayments, 'boolean')
  assert.ok(Array.isArray(shop.data.locations))
  assert.ok(shop.data.locations.some((l: { name: string }) => l.name === 'Main Street'))
  const prices = await call(`{ publicPriceList { success data } }`)
  assert.ok(prices.data.sections.length > 0)
  assert.ok(prices.data.sections[0].items[0].priceAmount > 0)
  const area = await call(`query($p: String!) { checkServiceArea(postalCode: $p) { success data } }`, { p: '10001' })
  assert.equal(area.data.served, true)
  const w = await firstWindow(addDays(today(), 2))
  const slots = await call(`query($p: String) { availableSlots(postalCode: $p, kind: "pickup") { success data } }`, { p: '10001' })
  assert.ok(slots.data.days.length > 0)

  const phone = `212${String(Date.now()).slice(-7)}`
  const input = { firstName: 'Mina', lastName: 'Okafor', phone, email: `mina-${key()}@tests.invalid`, address: { address1: '9 Pine Road', city: 'New York', region: 'NY', postalCode: '10001' }, ...w, bagCount: 2, servicesRequested: ['dry_clean'], idempotencyKey: key() }
  const booked = await call(`mutation($i: GuestPickupInput!) { startGuestPickup(input: $i) { success error data } }`, { i: input })
  assert.equal(booked.success, true, booked.error ?? '')
  assert.equal(booked.data.status, 'pickup_requested')
  const again = await call(`mutation($i: GuestPickupInput!) { startGuestPickup(input: $i) { success data } }`, { i: input })
  assert.equal(again.data.orderId, booked.data.orderId)

  const outside = await call(`mutation($i: GuestPickupInput!) { startGuestPickup(input: $i) { success error } }`, { i: { ...input, address: { ...input.address, postalCode: '99999' }, idempotencyKey: key() } })
  assert.equal(outside.success, false)
  assert.match(outside.error!, /do not collect/)

  const byLink = await call(`query($t: String) { trackOrder(token: $t) { success data } }`, { t: booked.data.publicToken })
  assert.equal(byLink.data.order.status, 'pickup_requested')
  assert.equal(byLink.data.order.timeline.some((s: any) => s.done), false)
  assert.equal(byLink.data.order.canCancel, true)
  const byPhone = await call(`query($n: String, $l: String) { trackOrder(ticketNumber: $n, phoneLast4: $l) { success data } }`, { n: booked.data.ticketNumber, l: phone.slice(-4) })
  assert.equal(byPhone.data.order.orderId, booked.data.orderId)
  const wrong = await call(`query($n: String, $l: String) { trackOrder(ticketNumber: $n, phoneLast4: $l) { success error } }`, { n: booked.data.ticketNumber, l: '0000' })
  assert.equal(wrong.success, false)
  const bad = await call(`query { trackOrder(token: "short") { success error } }`)
  assert.equal(bad.success, false)
  // Staff-only facts are not in the public view.
  assert.equal(JSON.stringify(byLink.data).includes('staffNote'), false)
})

test('S15 and invariant 9: a customer claims the record, signs in, sees only their own orders, and tokens open only their own order', async () => {
  const a = await makeCustomer(store)
  const b = await makeCustomer(store)
  const w = await firstWindow(addDays(today(), 3))
  const addr = { address1: '3 Oak Lane', city: 'New York', region: 'NY', postalCode: '10001' }
  const mk = async (customerId: string) => (await call(`mutation($i: PickupForCustomerInput!) { createPickupForCustomer(input: $i) { success error data } }`, { i: { customerId, address: addr, ...w, bagCount: 1, idempotencyKey: key() } }, store.manager.session)).data
  const orderA = await mk(a.id), orderB = await mk(b.id)
  assert.ok(orderA && orderB)

  const tokenA = (await prisma.customer.findUniqueOrThrow({ where: { id: a.id } })).publicToken!
  const short = await call(`mutation { claimCustomerAccount(token: "x", password: "longenough1") { success error } }`)
  assert.equal(short.success, false)
  const email = `claim-${key()}@tests.invalid`
  const weak = await call(`mutation($t: String!, $e: String) { claimCustomerAccount(token: $t, password: "short", email: $e) { success error } }`, { t: orderA.publicToken, e: email })
  assert.match(weak.error!, /8 characters/)
  const claimed = await call(`mutation($t: String!, $e: String) { claimCustomerAccount(token: $t, password: "a-good-password", email: $e) { success error data } }`, { t: orderA.publicToken, e: email })
  assert.equal(claimed.success, true, claimed.error ?? '')
  const twice = await call(`mutation($t: String!, $e: String) { claimCustomerAccount(token: $t, password: "a-good-password", email: $e) { success error } }`, { t: tokenA, e: `other-${email}` })
  assert.match(twice.error!, /already has a login/)

  // Sign in through Keystone, as the storefront does.
  const signed = (await keystoneContext.graphql.raw({ query: `mutation($e: String!, $p: String!) { authenticateUserWithPassword(email: $e, password: $p) { ... on UserAuthenticationWithPasswordSuccess { item { id } } ... on UserAuthenticationWithPasswordFailure { message } } }`, variables: { e: email, p: 'a-good-password' } })) as any
  // Outside an HTTP request there is no cookie to start: reaching "Failed to start session" means the email and password were accepted.
  assert.equal(signed.data.authenticateUserWithPassword.message, 'Failed to start session.')
  const wrongPassword = (await keystoneContext.graphql.raw({ query: `mutation($e: String!) { authenticateUserWithPassword(email: $e, password: \"nope-nope-nope\") { ... on UserAuthenticationWithPasswordFailure { message } } }`, variables: { e: email } })) as any
  assert.notEqual(wrongPassword.data.authenticateUserWithPassword.message, 'Failed to start session.')
  const userId = (await prisma.user.findUniqueOrThrow({ where: { email }, select: { id: true } })).id
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { role: true } })
  const session = { listKey: 'User', itemId: userId, data: { ...user, role: user.role, isActive: true } }
  assert.equal(user.role?.name, 'Customer')

  const mine = await call(`query { myOrders { success data } }`, {}, session)
  assert.deepEqual(mine.data.orders.map((o: any) => o.orderId), [orderA.orderId])
  const own = await call(`query($i: ID!) { myOrder(id: $i) { success data } }`, { i: orderA.orderId }, session)
  assert.equal(own.success, true)
  const other = await call(`query($i: ID!) { myOrder(id: $i) { success error } }`, { i: orderB.orderId }, session)
  assert.equal(other.success, false)
  // Another customer's stop, order and tracking token give nothing through the signed-in commands.
  const stop = await call(`mutation($s: ID!, $sl: ID!, $d: String!) { rescheduleMyStop(stopId: $s, slotId: $sl, date: $d) { success error } }`, { s: orderB.pickup.stopId, sl: w.slotId, d: w.date }, session)
  assert.equal(stop.success, false)
  const cancel = await call(`mutation($o: ID!) { cancelMyOrder(orderId: $o) { success error } }`, { o: orderB.orderId }, session)
  assert.equal(cancel.success, false)
  const pay = await call(`mutation($o: [ID!]!) { payMyOrders(orderIds: $o, method: "card_online") { success error } }`, { o: [orderB.orderId] }, session)
  assert.equal(pay.success, false)
  // The generic API gives a customer no rows.
  const generic = (await keystoneContext.withSession(session as never).graphql.raw({ query: `{ orders { id } customers { id } deliveryStops { id } notificationLogs { id } }` })) as any
  assert.deepEqual(generic.data?.orders ?? [], [])
  assert.deepEqual(generic.data?.customers ?? [], [])
  assert.deepEqual(generic.data?.deliveryStops ?? [], [])
  // Signed out: the my* commands refuse, and a token only opens its own order.
  const anon = await call(`query { myOrders { success error } }`)
  assert.equal(anon.success, false)
  const viaToken = await call(`query($t: String) { trackOrder(token: $t) { success data } }`, { t: orderB.publicToken })
  assert.equal(viaToken.data.order.orderId, orderB.orderId)
  assert.equal(JSON.stringify(viaToken.data).includes(a.id), false)

  // S9 to S11: preferences, address, repeat pickup, skip, pause.
  const prefs = await call(`query { myPreferences { success data } }`, {}, session)
  assert.ok(Array.isArray(prefs.data.groups))
  const first = prefs.data.groups[0]
  if (first) {
    const saved = await call(`mutation($p: JSON!) { saveMyPreferences(preferences: $p) { success error data } }`, { p: { [first.group]: first.options[0].label } }, session)
    assert.equal(saved.success, true, saved.error ?? '')
    const bad = await call(`mutation($p: JSON!) { saveMyPreferences(preferences: $p) { success error } }`, { p: { [first.group]: 'not a choice' } }, session)
    assert.equal(bad.success, false)
  }
  const addrSaved = await call(`mutation($a: AddressInput!) { saveMyAddress(input: $a) { success data } }`, { a: { label: 'Home', address1: '77 Birch Street', city: 'New York', region: 'NY', postalCode: '10001', instructions: 'Ring twice' } }, session)
  assert.equal(addrSaved.data.servedByRoute, true)
  const rw = await firstWindow(addDays(today(), 5))
  const rec = await call(`mutation($i: MyRecurringInput!) { saveMyRecurringPickup(input: $i) { success error data } }`, { i: { slotId: rw.slotId, frequency: 'weekly', bagCount: 1 } }, session)
  assert.equal(rec.success, true, rec.error ?? '')
  assert.equal(rec.data.status, 'active')
  const skipDate = rec.data.nextDate
  const skipped = await call(`mutation($t: String!, $d: String!) { skipRecurringPickup(token: $t, date: $d) { success error data } }`, { t: (await prisma.recurringPickup.findFirstOrThrow({ where: { customerId: a.id } })).publicToken!, d: skipDate })
  assert.equal(skipped.success, true, skipped.error ?? '')
  assert.notEqual(skipped.data.nextDate, skipDate)
  const paused = await call(`mutation { pauseMyRecurringPickup { success data } }`, {}, session)
  assert.equal(paused.data.status, 'paused')

  // S7: a pickup in one tap from the last order, and cancel it before the cutoff.
  const again = await call(`mutation($k: String!) { repeatMyOrder(idempotencyKey: $k) { success error data } }`, { k: key() }, session)
  assert.equal(again.success, true, again.error ?? '')
  const cancelled = await call(`mutation($o: ID!) { cancelMyOrder(orderId: $o) { success error data } }`, { o: again.data.orderId }, session)
  assert.equal(cancelled.success, true, cancelled.error ?? '')
  assert.equal(cancelled.data.status, 'cancelled')
})
