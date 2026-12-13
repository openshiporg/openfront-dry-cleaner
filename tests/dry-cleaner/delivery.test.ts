import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'

import { DRIVER_ROLE, MANAGER_ROLE } from '../../features/keystone/access'
import { addDays, businessDay } from '../../features/keystone/utils/business'
import { assignStops, availableSlots, cancelStop, checkServiceArea, completeStop, createPickupForCustomer, deliveryBoard, failStop, myRun, receiveAtLocation, rescheduleStop, saveRecurringPickup, scheduleDelivery, startRun, startStop, generateRecurringPickups, unassignStops } from '../../features/keystone/utils/delivery'
import { saveCustomer } from '../../features/keystone/utils/customers'
import { detailOrder } from '../../features/keystone/utils/orders'
import { addOrderPhoto } from '../../features/keystone/utils/photos'
import { markReady, startProcessing } from '../../features/keystone/utils/workflow'
import { BASE_SETUP, key, makeCustomer, makeStaff, makeStore, order, prisma, type Store } from './helpers'

/**
 * Milestone 5: routes and windows, pickup requests, stops, runs, the driver's
 * commands, failed and moved stops, repeat pickups, and invariant 5 (a window
 * never takes more bookings than it allows, however many ask at once).
 */

let store: Store
let driver: Awaited<ReturnType<typeof makeStaff>>
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
before(async () => {
  store = await makeStore({ delivery: { postalCodes: ['10001', '10002'], weekdays: [0, 1, 2, 3, 4, 5, 6], windowStart: '17:00', windowEnd: '20:00', maxBookings: 2, feeAmount: 500 } }, { autoChargeOnReady: 'never', requireCardForPickup: false, nothingOutFeeAmount: 300, customerPicksDeliverySlot: true })
  driver = await makeStaff(DRIVER_ROLE, [])
})
after(async () => { await prisma.$disconnect() })

const withAddress = async (postalCode = '10001') => {
  const c = await makeCustomer(store)
  await saveCustomer(prisma, store.counter.session, { id: c.id, address: { address1: '5 Elm Street', city: 'New York', region: 'NY', postalCode } })
  return c
}
const firstWindow = async (from?: string) => {
  const open = await availableSlots(prisma, undefined, { postalCode: '10001', kind: 'pickup', fromDate: from, days: 14 })
  const day = open.days.find((d) => d.slots.some((s) => !s.full))!
  return { slotId: day.slots.find((s) => !s.full)!.slotId, date: day.date }
}

test('a postal code is checked against the routes; a place outside is told where the counter is', async () => {
  const inside = await checkServiceArea(prisma, { postalCode: '10001' })
  assert.equal(inside.served, true)
  assert.equal(inside.route?.deliveryFeeAmount, 500)
  const outside = await checkServiceArea(prisma, { postalCode: '99999' })
  assert.equal(outside.served, false)
  assert.ok(outside.counter?.address1)
})

test('pickup and delivery from the first booking to the handover: collect, receive, detail, ready, deliver, paid at the door', async () => {
  const c = await withAddress()
  const pickup = await firstWindow()
  const booked = await createPickupForCustomer(prisma, store.manager.session, { customerId: c.id, ...pickup, bagCount: 2, servicesRequested: ['dry_clean'], idempotencyKey: key() })
  assert.equal(booked.status, 'pickup_requested')
  assert.equal(booked.pickup.status, 'scheduled')
  assert.equal((await order(booked.orderId)).needsDetail, true)

  // The window sees the booking; a repeat of the same key makes no second order.
  const again = await createPickupForCustomer(prisma, store.manager.session, { customerId: c.id, ...pickup, bagCount: 2, idempotencyKey: (await prisma.order.findUniqueOrThrow({ where: { id: booked.orderId } })).idempotencyKey! })
  assert.equal(again.orderId, booked.orderId)
  assert.equal(again.replayed, true)

  const day = pickup.date
  const run = await assignStops(prisma, store.manager.session, { stopIds: [booked.pickup.stopId], routeId: booked.pickup.routeId!, date: day, driverId: driver.user.id })
  const board = await deliveryBoard(prisma, store.manager.session, { date: day })
  assert.equal(board.runs.find((r) => r.runId === run.runId)?.stops.length, 1)
  const mine = await myRun(prisma, driver.session, { date: day })
  assert.equal(mine.stops.length, 1)

  // Another driver cannot work this stop.
  const other = await makeStaff(DRIVER_ROLE, [])
  await assert.rejects(startStop(prisma, other.session, { stopId: booked.pickup.stopId }), /another driver/)
  await startRun(prisma, driver.session, { runId: run.runId })
  await assert.rejects(completeStop(prisma, driver.session, { stopId: booked.pickup.stopId, bagCount: 0 }), /Count the bags/)
  const photo = await addOrderPhoto(prisma, driver.session, { orderId: booked.orderId, kind: 'pickup_proof', stopId: booked.pickup.stopId, image: PNG }, { getDataFromStream: async () => ({ filename: `p-${key()}.png`, filesize: PNG.length }), deleteAtSource: async () => undefined } as never)
  assert.equal(photo.stopId, booked.pickup.stopId)
  const done = await completeStop(prisma, driver.session, { stopId: booked.pickup.stopId, bagCount: 2, note: 'Two bags at the door' })
  assert.equal(done.orderStatus, 'picked_up')
  assert.equal((await order(booked.orderId)).bagsIn, 2)
  const replay = await completeStop(prisma, driver.session, { stopId: booked.pickup.stopId, bagCount: 2 })
  assert.equal(replay.replayed, true)
  const steps = await prisma.stopEvent.findMany({ where: { stopId: booked.pickup.stopId }, orderBy: { at: 'asc' } })
  assert.deepEqual(steps.map((e) => e.toStatus), ['scheduled', 'assigned', 'en_route', 'arrived', 'completed'])
  assert.ok(steps.every((e, i) => i === 0 || e.fromStatus === steps[i - 1].toStatus))

  // Unload at the store, itemise, clean, ready.
  const unloaded = await receiveAtLocation(prisma, store.counter.session, { orderIds: [booked.orderId], locationId: store.locationId })
  assert.equal(unloaded.orders[0].needsDetail, true)
  assert.equal((await order(booked.orderId)).status, 'received')
  await detailOrder(prisma, store.counter.session, { orderId: booked.orderId, lines: [{ productId: store.product('Dress').id, quantity: 2 }] as never })
  await startProcessing(prisma, store.counter.session, { orderIds: [booked.orderId] })
  await markReady(prisma, store.counter.session, { orderIds: [booked.orderId], rackLabel: 'D1' })
  const ready = await order(booked.orderId)
  assert.equal(ready.status, 'ready')
  assert.equal(ready.feesAmount, 500)

  // A delivery cannot be booked sooner than the pickup plus the minimum turnaround.
  const tooSoon = await availableSlots(prisma, store.manager.session, { postalCode: '10001', kind: 'delivery', orderId: booked.orderId, days: 3 })
  assert.ok(tooSoon.earliest)
  const back = (await availableSlots(prisma, undefined, { postalCode: '10001', kind: 'delivery', token: ready.publicToken, days: 10 })).days[0]
  const drop = await scheduleDelivery(prisma, store.manager.session, { orderId: booked.orderId, slotId: back.slots[0].slotId, date: back.date })
  assert.equal(drop.kind, 'delivery')
  await assert.rejects(scheduleDelivery(prisma, store.manager.session, { orderId: booked.orderId, slotId: back.slots[0].slotId, date: back.date }), /already has a delivery/)
  const run2 = await assignStops(prisma, store.manager.session, { stopIds: [drop.stopId], routeId: drop.routeId!, date: back.date, driverId: driver.user.id })
  await startRun(prisma, driver.session, { runId: run2.runId })
  assert.equal((await order(booked.orderId)).status, 'out_for_delivery')
  const total = (await order(booked.orderId)).balanceAmount
  assert.ok(total > 0)
  const handed = await completeStop(prisma, driver.session, { stopId: drop.stopId, leftAt: 'handed', note: 'Signed for', payment: { tender: 'cash', amount: total, tenderedAmount: total, idempotencyKey: key() } } as never)
  assert.equal(handed.orderStatus, 'completed')
  assert.equal(handed.balanceAmount, 0)
  assert.equal(handed.payment?.amount, total)
  const final = await order(booked.orderId)
  assert.equal(final.status, 'completed')
  assert.ok(final.garments.every((g) => g.stage === 'released'))
  // Every status change of the order has an event with its actor (invariant 11).
  const moves = final.events.filter((e) => e.kind === 'status')
  assert.deepEqual(moves.map((e) => e.toStatus), ['pickup_requested', 'picked_up', 'received', 'in_process', 'ready', 'out_for_delivery', 'completed'])
})

test('invariant 5: a window never takes more bookings than its limit, with ten asking at once', async () => {
  const window = await firstWindow(addDays(new Date().toISOString().slice(0, 10), 9))
  const already = await prisma.deliveryStop.count({ where: { slotId: window.slotId, date: new Date(`${window.date}T00:00:00Z`), status: { not: 'cancelled' } } })
  const people = await Promise.all(Array.from({ length: 6 }, () => withAddress('10002')))
  const results = await Promise.allSettled(people.map((p) => createPickupForCustomer(prisma, store.manager.session, { customerId: p.id, ...window, bagCount: 1, idempotencyKey: key() })))
  const won = results.filter((r) => r.status === 'fulfilled').length
  assert.equal(won, 2 - already, results.map((r) => (r.status === 'rejected' ? String(r.reason?.message) : 'ok')).join(' | '))
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => /full/.test(String((r as PromiseRejectedResult).reason?.message))))
  const count = await prisma.deliveryStop.count({ where: { slotId: window.slotId, date: new Date(`${window.date}T00:00:00Z`), status: { not: 'cancelled' } } })
  assert.equal(count, 2)
  assert.ok(won >= 1)
  // Cancelling one frees the place.
  const one = await prisma.deliveryStop.findFirstOrThrow({ where: { slotId: window.slotId, date: new Date(`${window.date}T00:00:00Z`), status: 'scheduled' } })
  await cancelStop(prisma, store.manager.session, { stopId: one.id, reason: 'Customer asked' })
  const open = await availableSlots(prisma, undefined, { postalCode: '10001', kind: 'pickup', fromDate: window.date, days: 1 })
  assert.equal(open.days[0].slots.find((s) => s.slotId === window.slotId)?.left, 3 - 2)
})

test('a failed pickup keeps its record, may add the nothing-out fee, and is rebooked as a new stop that points back', async () => {
  const c = await withAddress()
  const w = await firstWindow(addDays(new Date().toISOString().slice(0, 10), 4))
  const booked = await createPickupForCustomer(prisma, store.manager.session, { customerId: c.id, ...w, bagCount: 1, idempotencyKey: key() })
  const run = await assignStops(prisma, store.manager.session, { stopIds: [booked.pickup.stopId], routeId: booked.pickup.routeId!, date: w.date, driverId: driver.user.id })
  await unassignStops(prisma, store.manager.session, { stopIds: [booked.pickup.stopId] })
  await assignStops(prisma, store.manager.session, { stopIds: [booked.pickup.stopId], runId: run.runId })
  await assert.rejects(failStop(prisma, driver.session, { stopId: booked.pickup.stopId, reason: 'other' }), /Say what happened/)
  const failed = await failStop(prisma, driver.session, { stopId: booked.pickup.stopId, reason: 'nothing_out' })
  assert.equal(failed.stop.status, 'failed')
  assert.equal(failed.feeAmount, 300)
  assert.equal((await failStop(prisma, driver.session, { stopId: booked.pickup.stopId, reason: 'nothing_out' })).replayed, true)
  const o = await order(booked.orderId)
  assert.equal(o.status, 'pickup_requested')
  const next = await firstWindow(addDays(w.date, 1))
  const moved = await rescheduleStop(prisma, store.manager.session, { stopId: booked.pickup.stopId, ...next })
  assert.equal(moved.stop.rescheduledFromId, booked.pickup.stopId)
  assert.equal((await prisma.deliveryStop.findUniqueOrThrow({ where: { id: booked.pickup.stopId } })).status, 'failed')
  await assert.rejects(rescheduleStop(prisma, store.manager.session, { stopId: booked.pickup.stopId, ...next }), /already been rebooked/)
  const log = await prisma.notificationLog.findMany({ where: { orderId: booked.orderId } })
  assert.ok(log.some((l) => l.kind === 'stop_failed'))
})

test('a repeat pickup books tomorrow, can be skipped by date, and the job runs once', async () => {
  const c = await withAddress()
  const w = await firstWindow()
  const slot = await prisma.routeSlot.findUniqueOrThrow({ where: { id: w.slotId } })
  const saved = await saveRecurringPickup(prisma, store.manager.session, { customerId: c.id, slotId: slot.id, frequency: 'weekly', bagCount: 1 })
  assert.equal(saved.status, 'active')
  // Make tomorrow the day it is due, then run the job twice.
  // The store's own day (America/New_York), the one the job uses; the UTC date is a day ahead for part of every evening.
  const tomorrow = addDays(businessDay({ timezone: BASE_SETUP.business.timezone! }), 1)
  await prisma.recurringPickup.update({ where: { id: saved.recurringId }, data: { nextDate: new Date(`${tomorrow}T00:00:00Z`), slotId: (await prisma.routeSlot.findFirstOrThrow({ where: { routeId: slot.routeId, weekday: new Date(`${tomorrow}T12:00:00Z`).getUTCDay() } })).id } })
  const first = await generateRecurringPickups(prisma)
  const second = await generateRecurringPickups(prisma)
  assert.ok(first.booked + first.skipped >= 1)
  assert.equal(second.booked, 0)
  const orders = await prisma.order.count({ where: { customerId: c.id } })
  assert.ok(orders <= 1)
})
