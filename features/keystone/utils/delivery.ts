import type { Customer, DeliveryStop, Location, Order, Prisma, PrismaClient, Route, RouteSlot, StoreSettings } from '@prisma/client'

import { has, sessionLocationIds, type Session } from '../access'
import { normalisePostalCode } from '../models/delivery'
import { businessWallTime } from '../../shared/business-time'
import {
  CommandError, addDays, businessDay, cleanText, dateToDay, dayKey, dayToDate, getSettings, guarded, idList, locks, minutesOf, moveOrder, newToken, nextNumber, orderEvent, promisedTime,
  requireKey, requireStaff, resolveLocation, transaction, weekdayOf, wholeNumber, type Actor, type Db, type Json, type Tx,
} from './business'
import { writeAddress, type AddressInput } from './customers'
import { fmtDate, fmtMoney, flush, type Outbox } from './notify'
import { payableOrders, takeCounterPayment, type PaymentInput, type TakenPayment } from './payments'
import { buildSnapshot, recalcOrder, resolvePriceList, taxFor } from './pricing'
import { ABSENT, moveGarments, postToAccount } from './workflow'

/**
 * Pickup and delivery (dossier 3.3, 5.7): routes serve postal codes, a route
 * has weekly windows with a booking limit, a stop is one visit for one order.
 * A window's count is read and written under its own lock, so two bookings
 * can never both take the last place.
 */

export const OPEN_STOP = ['scheduled', 'assigned', 'en_route', 'arrived']
const CHAIN = ['scheduled', 'assigned', 'en_route', 'arrived', 'completed']
const FAIL_REASONS = ['not_home', 'nothing_out', 'no_access', 'refused', 'other']
const LEFT_AT = ['handed', 'door', 'concierge', 'locker']
const SERVICES = ['dry_clean', 'laundry', 'wash_fold', 'press_only', 'household', 'alteration', 'specialty']
const STEP_DAYS: Record<string, number> = { weekly: 7, biweekly: 14, every_4_weeks: 28 }
const say = (s: string) => s.replace(/_/g, ' ')

export type StopActor = { id: string | null; kind: 'staff' | 'customer' | 'driver' | 'system' }
const actorOf = (a: Actor): StopActor => ({ id: a.userId, kind: has(a.session, 'canDrive') && !has(a.session, 'canManageDelivery') && !has(a.session, 'canManageOrders') ? 'driver' : 'staff' })

type StopRow = DeliveryStop
export const stopCard = (s: StopRow) => ({
  stopId: s.id, orderId: s.orderId, kind: s.kind, source: s.source, status: s.status, date: dateToDay(s.date)!, windowStart: s.windowStart, windowEnd: s.windowEnd, contactName: s.contactName, contactPhone: s.contactPhone,
  address1: s.address1, address2: s.address2, city: s.city, region: s.region, postalCode: s.postalCode, instructions: s.instructions, leaveAtDoorOk: s.leaveAtDoorOk, lockerSiteId: s.lockerSiteId, lockerNumber: s.lockerNumber,
  routeId: s.routeId, slotId: s.slotId, runId: s.runId, sequence: s.sequence, driverId: s.driverId, bagCount: s.bagCount, pieceCount: s.pieceCount, leftAt: s.leftAt, failReason: s.failReason, failNote: s.failNote, proofNote: s.proofNote,
  rescheduledFromId: s.rescheduledFromId, recurringId: s.recurringId, arrivedAt: s.arrivedAt?.toISOString() ?? null, completedAt: s.completedAt?.toISOString() ?? null,
})

const windowText = (s: { windowStart: string; windowEnd: string }) => (s.windowStart ? `${s.windowStart} to ${s.windowEnd}` : 'during the day')
const addressText = (s: { address1: string; address2: string; city: string; postalCode: string }) => [s.address1, s.address2, s.city, s.postalCode].filter(Boolean).join(', ')

/** One row per status change of a stop, so a jump over two steps writes two rows. */
async function stopEvents(tx: Tx, stopId: string, steps: Array<[from: string, to: string]>, actor: StopActor, note = '') {
  if (steps.length) await tx.stopEvent.createMany({ data: steps.map(([fromStatus, toStatus], i) => ({ stopId, fromStatus, toStatus, actorId: actor.id, actorKind: actor.kind, note: i === steps.length - 1 ? note.slice(0, 300) : '', at: new Date(Date.now() + i) })) })
}
const stepsTo = (from: string, to: string): Array<[string, string]> => {
  const a = CHAIN.indexOf(from), b = CHAIN.indexOf(to)
  return a < 0 || b <= a ? [] : CHAIN.slice(a, b).map((s, i) => [s, CHAIN[a + i + 1]] as [string, string])
}

// ── Routes and windows ──────────────────────────────────────────────────────

/** The active route that serves a postal code, if any. */
export async function routeForPostalCode(db: Db, postalCode: unknown) {
  const code = normalisePostalCode(postalCode)
  if (!code) return null
  const routes = await db.route.findMany({ where: { isActive: true }, take: 200 })
  return routes.find((r) => Array.isArray(r.postalCodes) && (r.postalCodes as string[]).includes(code)) ?? null
}

const routeCard = (r: Route, settings: StoreSettings) => ({ routeId: r.id, name: r.name, deliveryFeeAmount: r.deliveryFeeAmount ?? settings.deliveryFeeAmount, deliveryFeeFreeOverAmount: settings.deliveryFeeFreeOverAmount, minimumAmount: r.minimumAmount ?? settings.deliveryMinimumAmount })

/** S1: does the store collect at this postal code? Public. */
export async function checkServiceArea(prisma: PrismaClient, input: { postalCode: string }) {
  const db = guarded(prisma)
  const [settings, route, store] = await Promise.all([getSettings(db), routeForPostalCode(db, input.postalCode), db.location.findFirst({ where: { isActive: true, kind: { not: 'plant' } }, orderBy: { createdAt: 'asc' }, select: { name: true, address1: true, address2: true, city: true, region: true, postalCode: true, phone: true, hours: true } })])
  const served = Boolean(settings.deliveryEnabled && route)
  return { postalCode: normalisePostalCode(input.postalCode), served, route: served ? routeCard(route!, settings) : null, currencyCode: settings.currencyCode, counter: served ? null : store }
}

type SlotCheck = { kind: 'pickup' | 'delivery'; notBefore?: Date | null; leadHours: number }

function windowTimes(slot: Pick<RouteSlot, 'startTime' | 'endTime'>, date: string, tz: string) {
  return { start: businessWallTime(date, minutesOf(slot.startTime), tz), end: businessWallTime(date, minutesOf(slot.endTime), tz) }
}

/** Why a window on a date cannot be booked, or null. Does not count bookings. */
function refusal(slot: RouteSlot, date: string, settings: StoreSettings, check: SlotCheck, closed: Set<string>, now = new Date()): string | null {
  if (!slot.isActive || (slot.availableFor !== 'both' && slot.availableFor !== check.kind)) return 'That window is not offered.'
  if (weekdayOf(date) !== slot.weekday) return 'That window is on another day of the week.'
  if (closed.has(date)) return 'We are closed that day.'
  const { start, end } = windowTimes(slot, date, settings.timezone)
  if (end.getTime() <= now.getTime()) return 'That window has passed.'
  if (start.getTime() < now.getTime() + check.leadHours * 3_600_000) return `That window is too soon. Choose one at least ${check.leadHours} hours from now.`
  if (check.notBefore && start.getTime() < check.notBefore.getTime()) return `The earliest delivery is ${fmtDate(check.notBefore, settings, true)}.`
  return null
}

async function closedOn(db: Db, locationId: string | null, from: string, to: string) {
  const rows = await db.closedDate.findMany({ where: { date: { gte: dayToDate(from), lte: dayToDate(to) }, OR: [{ locationId: null }, ...(locationId ? [{ locationId }] : [])] }, select: { date: true }, take: 400 })
  return new Set(rows.map((r) => dateToDay(r.date)!))
}

/**
 * Takes one place in a window. The caller holds the window's lock, so the
 * count read here cannot change before the stop is written.
 */
async function openSlot(tx: Tx, settings: StoreSettings, input: { slotId: string; date: string; routeId: string } & SlotCheck) {
  const slot = await tx.routeSlot.findUnique({ where: { id: input.slotId }, include: { route: true } })
  if (!slot || !slot.route.isActive || slot.routeId !== input.routeId) throw new CommandError('That window is not on the route for this address.')
  const [closed, taken] = await Promise.all([
    closedOn(tx, slot.route.locationId, input.date, input.date),
    tx.deliveryStop.count({ where: { slotId: slot.id, date: dayToDate(input.date), status: { not: 'cancelled' } } }),
  ])
  const no = refusal(slot, input.date, settings, input, closed)
  if (no) throw new CommandError(no)
  if (taken >= slot.maxBookings) throw new CommandError('That window is full. Choose another one.')
  return slot
}

/** The earliest moment an order can go back out: its pickup plus the minimum turnaround. */
async function earliestDelivery(db: Db, settings: StoreSettings, orderId: string) {
  const pickup = await db.deliveryStop.findFirst({ where: { orderId, kind: 'pickup', status: { notIn: ['cancelled', 'failed'] } }, orderBy: { createdAt: 'desc' }, select: { date: true, windowStart: true, completedAt: true } })
  if (!pickup) return null
  const from = pickup.completedAt ?? (pickup.windowStart ? businessWallTime(dateToDay(pickup.date)!, minutesOf(pickup.windowStart), settings.timezone) : pickup.date)
  return new Date(from.getTime() + settings.minHoursPickupToDelivery * 3_600_000)
}

export type SlotsInput = { postalCode?: string | null; routeId?: string | null; kind?: string | null; fromDate?: string | null; days?: number | null; pickupSlotId?: string | null; pickupDate?: string | null; orderId?: string | null; token?: string | null }

/**
 * S3: the windows that can still be booked, day by day. Public. For a
 * delivery, name the pickup window being booked with it (or the order), and
 * windows before pickup plus the minimum turnaround are left out.
 */
export async function availableSlots(prisma: PrismaClient, session: Session | undefined, input: SlotsInput) {
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const kind = input.kind === 'delivery' ? 'delivery' : 'pickup'
  const route = input.routeId ? await db.route.findFirst({ where: { id: cleanText(input.routeId, 64), isActive: true } }) : await routeForPostalCode(db, input.postalCode)
  if (!settings.deliveryEnabled || !route) return { served: false, route: null, kind, days: [], earliest: null }
  const staff = Boolean(session && has(session, 'canAccessDashboard'))
  const today = businessDay(settings)
  const from = input.fromDate && dayKey(input.fromDate) > today ? dayKey(input.fromDate) : today
  const count = Math.min(Math.max(Number(input.days) || settings.pickupDaysShown, 1), 60)
  const to = addDays(from, count - 1)
  let notBefore: Date | null = null
  if (kind === 'delivery') {
    if (input.pickupSlotId && input.pickupDate) {
      const p = await db.routeSlot.findUnique({ where: { id: cleanText(input.pickupSlotId, 64) }, select: { startTime: true } })
      if (p) notBefore = new Date(businessWallTime(dayKey(input.pickupDate), minutesOf(p.startTime), settings.timezone).getTime() + settings.minHoursPickupToDelivery * 3_600_000)
    } else if (input.orderId || input.token) {
      const order = await db.order.findFirst({ where: input.token && cleanText(input.token, 200).length >= 20 ? { publicToken: cleanText(input.token, 200) } : { id: cleanText(input.orderId, 64), ...(staff ? {} : { customer: { userId: session?.itemId ?? '-' } }) }, select: { id: true } })
      if (order) notBefore = await earliestDelivery(db, settings, order.id)
    }
  }
  const [slots, closed, taken] = await Promise.all([
    db.routeSlot.findMany({ where: { routeId: route.id, isActive: true, availableFor: { in: ['both', kind] } }, orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }], take: 200 }),
    closedOn(db, route.locationId, from, to),
    db.deliveryStop.groupBy({ by: ['slotId', 'date'], where: { routeId: route.id, date: { gte: dayToDate(from), lte: dayToDate(to) }, status: { not: 'cancelled' }, slotId: { not: null } }, _count: { _all: true } }),
  ])
  const used = new Map(taken.map((t) => [`${t.slotId}:${dateToDay(t.date)}`, t._count._all]))
  const check: SlotCheck = { kind, notBefore, leadHours: kind === 'pickup' && !staff ? settings.pickupLeadHours : 0 }
  const days = []
  for (let i = 0; i < count; i++) {
    const date = addDays(from, i)
    const open = slots.filter((s) => !refusal(s, date, settings, check, closed)).map((s) => { const left = Math.max(0, s.maxBookings - (used.get(`${s.id}:${date}`) ?? 0)); return { slotId: s.id, startTime: s.startTime, endTime: s.endTime, left, full: left === 0 } })
    if (open.length) days.push({ date, weekday: weekdayOf(date), slots: open })
  }
  return { served: true, route: routeCard(route, settings), kind, days, earliest: notBefore?.toISOString() ?? null }
}

// ── Booking a pickup ────────────────────────────────────────────────────────

export type PickupInput = {
  customerId?: string | null; addressId?: string | null; address?: AddressInput | null; slotId?: string | null; date?: string | null
  lockerSiteId?: string | null; lockerNumber?: string | null
  deliverySlotId?: string | null; deliveryDate?: string | null
  servicesRequested?: string[] | null; bagCount?: number | null; isExpress?: boolean | null; customerNote?: string | null; instructions?: string | null; idempotencyKey?: string | null
}
export type PickupOptions = { actor: StopActor; byStaff: boolean; requireCard: boolean; recurringId?: string | null; quiet?: boolean; ignoreLead?: boolean; accountReference?: string | null }

const cleanServices = (value: unknown) => [...new Set((Array.isArray(value) ? value : []).map((v) => cleanText(v, 30)).filter((v) => SERVICES.includes(v)))]

async function firstLocation(tx: Tx, ...ids: Array<string | null | undefined>): Promise<Location> {
  for (const id of ids) { if (id) { const l = await tx.location.findUnique({ where: { id } }); if (l?.isActive) return l } }
  const l = await tx.location.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' } })
  if (!l) throw new CommandError('Add a location in Setup first.')
  return l
}

/**
 * Creates the order and its pickup stop (3.1: `pickup_requested`, or
 * `locker_dropped` for a bag left in a locker), and the delivery stop when the
 * customer chose one. The caller holds the idempotency-key lock and has found
 * no earlier order for the key.
 */
export async function bookPickup(tx: Tx, settings: StoreSettings, customerId: string, input: PickupInput, opts: PickupOptions, outbox: Outbox) {
  await locks.customer(tx, customerId)
  const customer = await tx.customer.findUnique({ where: { id: customerId } })
  if (!customer || !customer.isActive) throw new CommandError('That customer was not found.')
  const locker = Boolean(input.lockerSiteId)
  if (locker ? !settings.lockersEnabled : !settings.deliveryEnabled) throw new CommandError(locker ? 'This store has no lockers.' : 'This store does not collect and deliver yet.')
  if (opts.requireCard && !(await tx.savedCard.count({ where: { customerId, status: 'active' } }))) throw new CommandError('Add a card first: it is charged when your order is ready.')
  const bagCount = input.bagCount == null ? 1 : wholeNumber(input.bagCount, 'Bag count', 1, 50)
  const contact = { contactName: `${customer.firstName} ${customer.lastName}`.trim(), contactPhone: customer.phone }
  const account = customer.businessAccountId ? await tx.businessAccount.findUnique({ where: { id: customer.businessAccountId } }) : null
  if (account && account.status !== 'active') throw new CommandError(`${account.name} is ${account.status === 'closed' ? 'closed' : 'on hold'}.`)
  const today = businessDay(settings)

  let route: Route | null, location: Location, pickup: Prisma.DeliveryStopUncheckedCreateInput, delivery: Prisma.DeliveryStopUncheckedCreateInput | null = null, lockerFee: number | null = null
  let lockerSiteId: string | null = null, lockerNumberIn = ''
  if (locker) {
    const site = await tx.lockerSite.findFirst({ where: { id: cleanText(input.lockerSiteId, 64), isActive: true }, include: { route: true } })
    if (!site) throw new CommandError('That locker site is not available.')
    lockerNumberIn = cleanText(input.lockerNumber, 12)
    if (site.kind === 'regular') {
      const n = Number(lockerNumberIn)
      if (!lockerNumberIn) throw new CommandError('Enter the number of the locker you used.')
      if (site.lockerMax > 0 && (!Number.isInteger(n) || n < site.lockerMin || n > site.lockerMax)) throw new CommandError(`Lockers at ${site.name} are numbered ${site.lockerMin} to ${site.lockerMax}.`)
      // A locker holds one bag at a time.
      if (await tx.deliveryStop.count({ where: { lockerSiteId: site.id, lockerNumber: lockerNumberIn, kind: 'pickup', status: { in: OPEN_STOP } } })) throw new CommandError(`Locker ${lockerNumberIn} already has an order waiting to be collected. Check the number.`)
    }
    route = site.route?.isActive ? site.route : null
    location = await firstLocation(tx, site.locationId, route?.locationId)
    lockerFee = site.deliveryFeeAmount
    lockerSiteId = site.id
    pickup = { kind: 'pickup', source: 'locker', orderId: '', customerId, routeId: route?.id ?? null, date: dayToDate(today), ...contact, address1: site.address1 || site.name, address2: site.address2, city: site.city, region: site.region, postalCode: site.postalCode, instructions: site.instructions, lockerSiteId: site.id, lockerNumber: lockerNumberIn, bagCount, recurringId: null }
  } else {
    const address = input.address ? await writeAddress(tx, customerId, input.address)
      : await tx.customerAddress.findFirst({ where: { customerId, ...(input.addressId ? { id: cleanText(input.addressId, 64) } : {}) }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] })
    if (!address) throw new CommandError(input.addressId ? 'That address was not found.' : 'Add the address to collect from.')
    route = await routeForPostalCode(tx, address.postalCode)
    if (!route) throw new CommandError(`We do not collect at ${address.postalCode} yet. You are welcome at the counter.`)
    const slotId = cleanText(input.slotId, 64), date = dayKey(input.date, 'Choose a pickup day.')
    if (!slotId) throw new CommandError('Choose a pickup window.')
    const deliverySlotId = cleanText(input.deliverySlotId, 64), deliveryDate = deliverySlotId ? dayKey(input.deliveryDate, 'Choose a delivery day.') : ''
    // Both windows are locked in one statement, in a fixed order.
    await locks.slots(tx, [[slotId, date], ...(deliverySlotId ? [[deliverySlotId, deliveryDate] as [string, string]] : [])])
    const slot = await openSlot(tx, settings, { slotId, date, routeId: route.id, kind: 'pickup', leadHours: opts.byStaff || opts.ignoreLead ? 0 : settings.pickupLeadHours })
    location = await firstLocation(tx, route.locationId, customer.homeLocationId)
    const where = { routeId: route.id, ...contact, address1: address.address1, address2: address.address2, city: address.city, region: address.region, postalCode: address.postalCode, instructions: cleanText(input.instructions, 500) || address.instructions, leaveAtDoorOk: address.leaveAtDoorOk }
    pickup = { kind: 'pickup', source: 'address', orderId: '', customerId, ...where, slotId: slot.id, date: dayToDate(date), windowStart: slot.startTime, windowEnd: slot.endTime, bagCount, recurringId: opts.recurringId ?? null, driverId: route.defaultDriverId }
    if (deliverySlotId) {
      const notBefore = new Date(windowTimes(slot, date, settings.timezone).start.getTime() + settings.minHoursPickupToDelivery * 3_600_000)
      const back = await openSlot(tx, settings, { slotId: deliverySlotId, date: deliveryDate, routeId: route.id, kind: 'delivery', leadHours: 0, notBefore })
      delivery = { kind: 'delivery', source: 'address', orderId: '', customerId, ...where, slotId: back.id, date: dayToDate(deliveryDate), windowStart: back.startTime, windowEnd: back.endTime, recurringId: opts.recurringId ?? null, driverId: route.defaultDriverId }
    }
  }

  const channel = locker ? 'locker' : 'delivery'
  const isExpress = Boolean(input.isExpress)
  const { priceList } = await resolvePriceList(tx, { account, customer, routePriceListId: route?.priceListId, channel })
  const snapshot = buildSnapshot({ settings, channel, isExpress, customer, account, route, lockerFeeAmount: lockerFee, promo: null, firstOrder: Boolean(!account && customer.orderCount === 0) })
  const ticketNumber = String(await nextNumber(tx, 'ticket', settings.ticketStartNumber))
  const status = locker ? 'locker_dropped' : 'pickup_requested'
  const services = cleanServices(input.servicesRequested)
  const order = await tx.order.create({ data: {
    ticketNumber, kind: 'standard', channel, status, customerId, businessAccountId: account?.id ?? null, accountReference: cleanText(opts.accountReference, 80), intakeLocationId: location.id, currentLocationId: null,
    processingLocationId: location.processingLocationId ?? location.id, priceListId: priceList.id, priceListName: priceList.name, isQuickDrop: false, needsDetail: true, isExpress, bagsIn: 0, ...taxFor(location, customer, account, settings),
    currencyCode: settings.currencyCode, customerNote: cleanText(input.customerNote, 1000), servicesRequested: services as Json, preferencesSnapshot: (customer.preferences ?? {}) as Json, pricingSnapshot: snapshot as unknown as Json,
    lockerSiteId, lockerNumberIn, publicToken: newToken(), idempotencyKey: input.idempotencyKey ? requireKey(input.idempotencyKey) : null, createdById: opts.byStaff ? opts.actor.id : null,
  } })
  const stops = await tx.deliveryStop.createManyAndReturn({ data: [pickup, ...(delivery ? [delivery] : [])].map((s) => ({ ...s, orderId: order.id })) as Prisma.DeliveryStopCreateManyInput[] })
  const made = { pickup: stops.find((s) => s.kind === 'pickup')!, delivery: stops.find((s) => s.kind === 'delivery') ?? null }
  await tx.stopEvent.createMany({ data: stops.map((s) => ({ stopId: s.id, fromStatus: '', toStatus: 'scheduled', actorId: opts.actor.id, actorKind: opts.actor.kind, note: opts.recurringId ? 'Repeat pickup' : '' })) })
  await tx.customer.update({ where: { id: customerId }, data: { orderCount: { increment: 1 }, lastOrderAt: new Date(), ...(route ? { routeId: route.id } : {}) } })
  const when = locker ? `locker ${lockerNumberIn || 'drop'} at ${pickup.address1}` : `${fmtDate(pickup.date as Date, { ...settings, timezone: 'UTC' })}, ${windowText(made.pickup)}`
  await orderEvent(tx, { orderId: order.id, kind: 'status', from: '', to: status, summary: locker ? `Left in ${when}: ${bagCount} bag(s)` : `Pickup booked for ${when}${opts.recurringId ? ' (repeat pickup)' : ''}`, actorId: opts.actor.id, actorKind: opts.actor.kind })
  if (!opts.quiet) outbox.push({ kind: locker ? 'order_received' : 'pickup_booked', key: made.pickup.id, customerId, orderId: order.id, stopId: made.pickup.id, path: `/track/${order.publicToken}`, linkLabel: 'Follow or change your order', vars: { ticket: ticketNumber, date: locker ? '' : fmtDate(made.pickup.date, { ...settings, timezone: 'UTC' }), window: windowText(made.pickup), address: addressText(made.pickup), promised: 'the time we confirm once it is checked in' } })
  return { orderId: order.id, ticketNumber, status, channel, publicToken: order.publicToken!, trackPath: `/track/${order.publicToken}`, pickup: stopCard(made.pickup), delivery: made.delivery ? stopCard(made.delivery) : null, replayed: false }
}

export type BookedPickup = Awaited<ReturnType<typeof bookPickup>>

/** What a repeated submission gets back: the order the key already made. */
export async function bookedByKey(tx: Tx, key: string): Promise<BookedPickup | null> {
  const prior = await tx.order.findUnique({ where: { idempotencyKey: key }, include: { stops: { orderBy: { createdAt: 'asc' } } } })
  if (!prior) return null
  const pickup = prior.stops.find((s) => s.kind === 'pickup'), delivery = prior.stops.find((s) => s.kind === 'delivery' && s.status !== 'cancelled')
  return { orderId: prior.id, ticketNumber: prior.ticketNumber, status: prior.status, channel: prior.channel, publicToken: prior.publicToken!, trackPath: `/track/${prior.publicToken}`, pickup: stopCard(pickup!), delivery: delivery ? stopCard(delivery) : null, replayed: true }
}

/** P14: the counter or the delivery desk books a pickup (or a locker drop) for a customer. */
export async function createPickupForCustomer(prisma: PrismaClient, session: Session | undefined, input: PickupInput) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const key = requireKey(input.idempotencyKey)
  const customerId = cleanText(input.customerId, 64)
  if (!customerId) throw new CommandError('Choose the customer first.')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    return (await bookedByKey(tx, key)) ?? bookPickup(tx, settings, customerId, { ...input, idempotencyKey: key }, { actor: actorOf(actor), byStaff: true, requireCard: false }, outbox)
  })
  await flush(prisma, outbox, settings)
  return result
}

// ── Delivery stops for an order ─────────────────────────────────────────────

export type DeliveryInput = { orderId: string; slotId?: string | null; date?: string | null; addressId?: string | null; lockerSiteId?: string | null }

/** Adds the delivery stop of an order. The caller holds the order lock. */
export async function bookDelivery(tx: Tx, settings: StoreSettings, order: Order, input: Omit<DeliveryInput, 'orderId'>, opts: { actor: StopActor; byStaff: boolean; quiet?: boolean; note?: string }, outbox: Outbox) {
  if (!['pickup_requested', 'locker_dropped', 'picked_up', 'received', 'in_process', 'ready', 'unclaimed'].includes(order.status)) throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}, so a delivery cannot be booked.`)
  if (await tx.deliveryStop.count({ where: { orderId: order.id, kind: 'delivery', status: { in: OPEN_STOP } } })) throw new CommandError('This order already has a delivery booked. Change that one instead.')
  const customer = await tx.customer.findUniqueOrThrow({ where: { id: order.customerId } })
  const contact = { contactName: `${customer.firstName} ${customer.lastName}`.trim(), contactPhone: customer.phone }
  let data: Prisma.DeliveryStopUncheckedCreateInput
  const siteId = cleanText(input.lockerSiteId, 64) || (order.channel === 'locker' && !input.slotId ? order.lockerSiteId : null)
  if (siteId) {
    const site = await tx.lockerSite.findFirst({ where: { id: siteId, isActive: true } })
    if (!site) throw new CommandError('That locker site is not available.')
    const date = input.date ? dayKey(input.date) : businessDay(settings)
    data = { kind: 'delivery', source: 'locker', orderId: order.id, customerId: customer.id, routeId: site.routeId, date: dayToDate(date), ...contact, address1: site.address1 || site.name, address2: site.address2, city: site.city, region: site.region, postalCode: site.postalCode, instructions: site.instructions, lockerSiteId: site.id }
  } else {
    const slotId = cleanText(input.slotId, 64), date = dayKey(input.date, 'Choose a delivery day.')
    if (!settings.deliveryEnabled) throw new CommandError('This store does not collect and deliver yet.')
    if (!slotId) throw new CommandError('Choose a delivery window.')
    const last = await tx.deliveryStop.findFirst({ where: { orderId: order.id, source: 'address' }, orderBy: { createdAt: 'desc' } })
    const address = input.addressId || !last ? await tx.customerAddress.findFirst({ where: { customerId: customer.id, ...(input.addressId ? { id: cleanText(input.addressId, 64) } : {}) }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] }) : null
    const where = address ?? last
    if (!where) throw new CommandError('Add the address to deliver to.')
    const route = await routeForPostalCode(tx, where.postalCode)
    if (!route) throw new CommandError(`We do not deliver to ${where.postalCode}.`)
    await locks.slot(tx, slotId, date)
    const slot = await openSlot(tx, settings, { slotId, date, routeId: route.id, kind: 'delivery', leadHours: 0, notBefore: await earliestDelivery(tx, settings, order.id) })
    data = { kind: 'delivery', source: 'address', orderId: order.id, customerId: customer.id, routeId: route.id, slotId: slot.id, date: dayToDate(date), windowStart: slot.startTime, windowEnd: slot.endTime, ...contact, address1: where.address1, address2: where.address2, city: where.city, region: where.region, postalCode: where.postalCode, instructions: where.instructions, leaveAtDoorOk: where.leaveAtDoorOk, driverId: route.defaultDriverId }
  }
  const stop = await tx.deliveryStop.create({ data })
  await stopEvents(tx, stop.id, [['', 'scheduled']], opts.actor, opts.note)
  const when = stop.source === 'locker' ? `to a locker at ${stop.address1}` : `for ${fmtDate(stop.date, { ...settings, timezone: 'UTC' })}, ${windowText(stop)}`
  await orderEvent(tx, { orderId: order.id, kind: 'delivery', summary: `Delivery booked ${when}`, actorId: opts.actor.id, actorKind: opts.actor.kind, data: { stopId: stop.id } })
  if (!opts.quiet && stop.source === 'address') outbox.push({ kind: 'delivery_booked', key: stop.id, customerId: customer.id, orderId: order.id, stopId: stop.id, path: `/track/${order.publicToken}`, linkLabel: 'See or change your delivery', vars: { ticket: order.ticketNumber, date: fmtDate(stop.date, { ...settings, timezone: 'UTC' }), window: windowText(stop), address: addressText(stop) } })
  return stop
}

async function lockedStop(tx: Tx, stopId: string) {
  const id = cleanText(stopId, 64)
  const seen = id ? await tx.deliveryStop.findUnique({ where: { id }, select: { orderId: true } }) : null
  if (!seen) throw new CommandError('That stop was not found.')
  await locks.order(tx, seen.orderId)
  const [stop, order] = await Promise.all([tx.deliveryStop.findUniqueOrThrow({ where: { id } }), tx.order.findUniqueOrThrow({ where: { id: seen.orderId } })])
  return { stop, order }
}

/** P14: book the delivery of an order (a window on its route, or back into a locker). */
export async function scheduleDelivery(prisma: PrismaClient, session: Session | undefined, input: DeliveryInput) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const id = cleanText(input.orderId, 64)
    await locks.order(tx, id)
    const order = await tx.order.findUnique({ where: { id } })
    if (!order) throw new CommandError('That order was not found.')
    return stopCard(await bookDelivery(tx, settings, order, input, { actor: actorOf(actor), byStaff: true }, outbox))
  })
  await flush(prisma, outbox, settings)
  return result
}

/**
 * Moves a stop to another window. A failed stop stays failed for the record
 * and the new stop links to it; a stop that has not happened yet is cancelled
 * and replaced. The caller holds the order lock.
 */
export async function moveStop(tx: Tx, settings: StoreSettings, stop: DeliveryStop, order: Order, input: { slotId: string; date: string }, opts: { actor: StopActor; byStaff: boolean }, outbox: Outbox) {
  if (!['failed', 'scheduled', 'assigned'].includes(stop.status)) throw new CommandError(stop.status === 'cancelled' ? 'That stop was cancelled.' : `That stop is ${say(stop.status)}, so it cannot be moved.`)
  if (stop.source === 'locker' || !stop.routeId) throw new CommandError('A locker stop has no window to change.')
  if (['cancelled', 'completed', 'disposed'].includes(order.status)) throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}.`)
  if (await tx.deliveryStop.count({ where: { rescheduledFromId: stop.id, status: { not: 'cancelled' } } })) throw new CommandError('That stop has already been rebooked.')
  const slotId = cleanText(input.slotId, 64), date = dayKey(input.date)
  if (!slotId) throw new CommandError('Choose a window.')
  const now = Date.now()
  if (!opts.byStaff && stop.status !== 'failed' && stop.windowStart && businessWallTime(dateToDay(stop.date)!, minutesOf(stop.windowStart), settings.timezone).getTime() - now < settings.customerRescheduleCutoffHours * 3_600_000) throw new CommandError('It is too close to the window to change it online. Please call us.')
  await locks.slot(tx, slotId, date)
  const kind = stop.kind as 'pickup' | 'delivery'
  const slot = await openSlot(tx, settings, { slotId, date, routeId: stop.routeId, kind, leadHours: kind === 'pickup' && !opts.byStaff ? settings.pickupLeadHours : 0, notBefore: kind === 'delivery' ? await earliestDelivery(tx, settings, order.id) : null })
  if (stop.status !== 'failed') {
    await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'cancelled', runId: null, sequence: 0 } })
    await stopEvents(tx, stop.id, [[stop.status, 'cancelled']], opts.actor, `Moved to ${date}, ${slot.startTime}`)
  }
  const { id: _id, createdAt: _c, updatedAt: _u, ...copy } = stop
  const next = await tx.deliveryStop.create({ data: { ...copy, slotId: slot.id, date: dayToDate(date), windowStart: slot.startTime, windowEnd: slot.endTime, status: 'scheduled', runId: null, sequence: 0, bagCount: stop.kind === 'pickup' ? stop.bagCount : 0, pieceCount: 0, proofNote: '', leftAt: 'none', failReason: 'none', failNote: '', arrivedAt: null, completedAt: null, rescheduledFromId: stop.id } })
  await stopEvents(tx, next.id, [['', 'scheduled']], opts.actor, stop.status === 'failed' ? 'Rebooked after a failed stop' : 'Moved')
  await orderEvent(tx, { orderId: order.id, kind: 'delivery', summary: `${stop.kind === 'pickup' ? 'Pickup' : 'Delivery'} moved to ${fmtDate(next.date, { ...settings, timezone: 'UTC' })}, ${windowText(next)}`, actorId: opts.actor.id, actorKind: opts.actor.kind, data: { stopId: next.id, from: stop.id } })
  outbox.push({ kind: stop.kind === 'pickup' ? 'pickup_booked' : 'delivery_booked', key: next.id, customerId: order.customerId, orderId: order.id, stopId: next.id, path: `/track/${order.publicToken}`, linkLabel: 'See your order', vars: { ticket: order.ticketNumber, date: fmtDate(next.date, { ...settings, timezone: 'UTC' }), window: windowText(next), address: addressText(next) } })
  return next
}

export async function rescheduleStop(prisma: PrismaClient, session: Session | undefined, input: { stopId: string; slotId: string; date: string }) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const { stop, order } = await lockedStop(tx, input.stopId)
    return { stop: stopCard(await moveStop(tx, settings, stop, order, input, { actor: actorOf(actor), byStaff: true }, outbox)), replacedStopId: stop.id }
  })
  await flush(prisma, outbox, settings)
  return result
}

/** Cancels one stop and frees its place. The order stays; cancel the order itself with `cancelOrder`. */
export async function dropStop(tx: Tx, stop: DeliveryStop, order: Order, actor: StopActor, reason: string) {
  if (!['scheduled', 'assigned', 'en_route', 'arrived', 'failed'].includes(stop.status)) throw new CommandError(`That stop is ${say(stop.status)}.`)
  await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'cancelled', runId: null, sequence: 0 } })
  await stopEvents(tx, stop.id, [[stop.status, 'cancelled']], actor, reason)
  if (stop.kind === 'delivery' && order.status === 'out_for_delivery') await moveOrder(tx, order, 'ready', { summary: 'Delivery cancelled: back on the rack', actorId: actor.id, actorKind: actor.kind })
  else await orderEvent(tx, { orderId: order.id, kind: 'delivery', summary: `${stop.kind === 'pickup' ? 'Pickup' : 'Delivery'} cancelled${reason ? `: ${reason}` : ''}`, actorId: actor.id, actorKind: actor.kind, data: { stopId: stop.id } })
}

export async function cancelStop(prisma: PrismaClient, session: Session | undefined, input: { stopId: string; reason?: string | null }) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders')
  return transaction(prisma, async (tx) => {
    const { stop, order } = await lockedStop(tx, input.stopId)
    if (stop.status === 'cancelled') return { stopId: stop.id, status: 'cancelled', orderId: order.id, orderStatus: order.status, orderNeedsStop: false }
    await dropStop(tx, stop, order, actorOf(actor), cleanText(input.reason, 300))
    await closeRunIfDone(tx, stop.runId)
    const orderStatus = stop.kind === 'delivery' && order.status === 'out_for_delivery' ? 'ready' : order.status
    // An order still waiting to be collected now has no visit: book another, or cancel the order.
    return { stopId: stop.id, status: 'cancelled', orderId: order.id, orderStatus, orderNeedsStop: stop.kind === 'pickup' && ['pickup_requested', 'locker_dropped'].includes(order.status) }
  })
}

// ── Runs ────────────────────────────────────────────────────────────────────

async function closeRunIfDone(tx: Tx, runId: string | null) {
  if (!runId) return
  const open = await tx.deliveryStop.count({ where: { runId, status: { in: OPEN_STOP } } })
  if (!open) await tx.routeRun.updateMany({ where: { id: runId, status: 'started' }, data: { status: 'finished', finishedAt: new Date() } })
}

export type AssignInput = { runId?: string | null; routeId?: string | null; date?: string | null; driverId?: string | null; stopIds: string[] }

/** Puts stops on a driver's run for a route and day, in the order given (3.3 `scheduled` to `assigned`). */
export async function assignStops(prisma: PrismaClient, session: Session | undefined, input: AssignInput) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const stopIds = idList(input.stopIds, 'Choose at least one stop.', 200)
  return transaction(prisma, async (tx) => {
    let run = input.runId ? await tx.routeRun.findUnique({ where: { id: cleanText(input.runId, 64) } }) : null
    if (input.runId && !run) throw new CommandError('That run was not found.')
    if (!run) {
      const routeId = cleanText(input.routeId, 64), driverId = cleanText(input.driverId, 64), date = dayKey(input.date)
      const [route, driver] = await Promise.all([tx.route.findUnique({ where: { id: routeId }, select: { id: true } }), tx.user.findUnique({ where: { id: driverId }, select: { id: true, isActive: true, role: { select: { canDrive: true } } } })])
      if (!route) throw new CommandError('Choose the route.')
      if (!driver || !driver.isActive || !driver.role?.canDrive) throw new CommandError('Choose a driver.')
      // One run per route, day and driver: the unique index makes a second tab land on the same run.
      await tx.routeRun.createMany({ data: [{ routeId, date: dayToDate(date), driverId }], skipDuplicates: true })
      run = await tx.routeRun.findFirstOrThrow({ where: { routeId, date: dayToDate(date), driverId } })
    }
    if (run.status === 'finished') throw new CommandError('That run is finished. Start a new one.')
    await locks.orders(tx, (await tx.deliveryStop.findMany({ where: { id: { in: stopIds } }, select: { orderId: true } })).map((s) => s.orderId))
    const stops = await tx.deliveryStop.findMany({ where: { id: { in: stopIds } } })
    if (stops.length !== stopIds.length) throw new CommandError('One of those stops was not found.')
    const last = (await tx.deliveryStop.aggregate({ where: { runId: run.id, id: { notIn: stopIds } }, _max: { sequence: true } }))._max.sequence ?? 0
    const fresh: DeliveryStop[] = []
    for (const [i, id] of stopIds.entries()) {
      const stop = stops.find((s) => s.id === id)!
      if (!['scheduled', 'assigned'].includes(stop.status)) throw new CommandError(`A stop at ${stop.address1} is ${say(stop.status)}, so it cannot be put on a run.`)
      if (dateToDay(stop.date) !== dateToDay(run.date)) throw new CommandError(`The stop at ${stop.address1} is for ${dateToDay(stop.date)}, not the day of this run.`)
      // A run already on the road takes a late stop straight to the van.
      await tx.deliveryStop.update({ where: { id }, data: { runId: run.id, driverId: run.driverId, sequence: last + i + 1, status: 'assigned' } })
      if (stop.status === 'scheduled') fresh.push(stop)
    }
    if (fresh.length) await tx.stopEvent.createMany({ data: fresh.map((s) => ({ stopId: s.id, fromStatus: 'scheduled', toStatus: 'assigned', actorId: actor.userId, actorKind: 'staff' })) })
    return { runId: run.id, routeId: run.routeId, date: dateToDay(run.date)!, driverId: run.driverId, status: run.status, stopIds }
  })
}

/** Takes stops off their run: back to `scheduled`, waiting to be assigned. */
export async function unassignStops(prisma: PrismaClient, session: Session | undefined, input: { stopIds: string[] }) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const stopIds = idList(input.stopIds, 'Choose at least one stop.', 200)
  return transaction(prisma, async (tx) => {
    await locks.orders(tx, (await tx.deliveryStop.findMany({ where: { id: { in: stopIds } }, select: { orderId: true } })).map((s) => s.orderId))
    const stops = await tx.deliveryStop.findMany({ where: { id: { in: stopIds } } })
    const bad = stops.find((s) => s.status !== 'assigned')
    if (bad || stops.length !== stopIds.length) throw new CommandError(bad ? `The stop at ${bad.address1} is ${say(bad.status)}; only a stop still waiting on a run can be taken off it.` : 'One of those stops was not found.')
    const routes = await tx.route.findMany({ where: { id: { in: stops.map((s) => s.routeId).filter(Boolean) as string[] } }, select: { id: true, defaultDriverId: true } })
    for (const s of stops) await tx.deliveryStop.update({ where: { id: s.id }, data: { status: 'scheduled', runId: null, sequence: 0, driverId: routes.find((r) => r.id === s.routeId)?.defaultDriverId ?? null } })
    await tx.stopEvent.createMany({ data: stops.map((s) => ({ stopId: s.id, fromStatus: 'assigned', toStatus: 'scheduled', actorId: actor.userId, actorKind: 'staff', note: 'Taken off the run' })) })
    return { stopIds }
  })
}

/** The order of the stops on a run. Stops not named keep their place after the named ones. */
export async function reorderRun(prisma: PrismaClient, session: Session | undefined, input: { runId: string; stopIds: string[] }) {
  const actor = requireStaff(session, 'canManageDelivery', 'canManageOrders', 'canDrive')
  const stopIds = idList(input.stopIds, 'Choose at least one stop.', 300)
  return transaction(prisma, async (tx) => {
    const run = await tx.routeRun.findUnique({ where: { id: cleanText(input.runId, 64) }, include: { stops: { orderBy: { sequence: 'asc' }, select: { id: true } } } })
    if (!run) throw new CommandError('That run was not found.')
    if (!has(actor.session, 'canManageDelivery') && !has(actor.session, 'canManageOrders') && run.driverId !== actor.userId) throw new CommandError('That is another driver\'s run.')
    const on = run.stops.map((s) => s.id)
    if (stopIds.some((id) => !on.includes(id))) throw new CommandError('One of those stops is not on this run.')
    const order = [...stopIds, ...on.filter((id) => !stopIds.includes(id))]
    // One statement for the whole run. Raw SQL: Prisma cannot set a different value per row in one update.
    await tx.$executeRawUnsafe(`UPDATE "DeliveryStop" AS s SET "sequence" = v.n::int FROM unnest($1::text[]) WITH ORDINALITY AS v(id, n) WHERE s."id" = v.id AND s."run" = $2`, order, run.id)
    return { runId: run.id, stopIds: order }
  })
}

/** Who may work a stop: the delivery desk any stop, a driver their own or one nobody has. */
function stopWorker(session: Session | undefined, stop: { driverId: string | null }): Actor {
  const actor = requireStaff(session, 'canDrive', 'canManageDelivery')
  if (!has(actor.session, 'canManageDelivery') && stop.driverId && stop.driverId !== actor.userId) throw new CommandError('That stop is on another driver\'s run.')
  return actor
}

/** `en_route`: the stop is on the van. A delivery takes its order `ready` to `out_for_delivery`. */
async function depart(tx: Tx, stop: DeliveryStop, order: Order, actor: Actor) {
  if (!['scheduled', 'assigned'].includes(stop.status)) return
  if (stop.kind === 'delivery') {
    if (!['ready', 'unclaimed', 'out_for_delivery'].includes(order.status)) throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}, not ready to go out.`)
    if (order.onHold) throw new CommandError(`Order ${order.ticketNumber} is on hold (${say(order.holdReason)}).`)
    if (order.status !== 'out_for_delivery') { await moveOrder(tx, order, 'out_for_delivery', { summary: 'Out for delivery', actorId: actor.userId, actorKind: actorOf(actor).kind }, { rackLabel: '' }); order.status = 'out_for_delivery' }
  }
  await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'en_route', driverId: stop.driverId ?? actor.userId } })
  await stopEvents(tx, stop.id, stepsTo(stop.status, 'en_route'), actorOf(actor))
  stop.status = 'en_route'
  stop.driverId = stop.driverId ?? actor.userId
}

/** The driver starts the day's run: every stop on it is on the way, deliveries are out of the store. */
export async function startRun(prisma: PrismaClient, session: Session | undefined, input: { runId: string }) {
  const actor = requireStaff(session, 'canDrive', 'canManageDelivery')
  return transaction(prisma, async (tx) => {
    const seen = await tx.routeRun.findUnique({ where: { id: cleanText(input.runId, 64) }, include: { stops: { where: { status: 'assigned' }, select: { orderId: true } } } })
    if (!seen) throw new CommandError('That run was not found.')
    if (!has(actor.session, 'canManageDelivery') && seen.driverId !== actor.userId) throw new CommandError('That is another driver\'s run.')
    if (seen.status === 'finished') throw new CommandError('That run is finished.')
    await locks.orders(tx, seen.stops.map((s) => s.orderId))
    const stops = await tx.deliveryStop.findMany({ where: { runId: seen.id, status: 'assigned' }, include: { order: true }, orderBy: { sequence: 'asc' } })
    const left: string[] = []
    for (const stop of stops) {
      // An order that is not ready yet stays behind; the rest of the run goes.
      if (stop.kind === 'delivery' && (!['ready', 'unclaimed', 'out_for_delivery'].includes(stop.order.status) || stop.order.onHold)) { left.push(stop.order.ticketNumber); continue }
      await depart(tx, stop, stop.order, actor)
    }
    await tx.routeRun.update({ where: { id: seen.id }, data: { status: 'started', startedAt: seen.startedAt ?? new Date() } })
    return { runId: seen.id, status: 'started', started: stops.length - left.length, notReady: left }
  })
}

/** The driver heads to one stop. The customer is told once that the driver is on the way. */
export async function startStop(prisma: PrismaClient, session: Session | undefined, input: { stopId: string; notify?: boolean | null }) {
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const { stop, order } = await lockedStop(tx, input.stopId)
    const actor = stopWorker(session, stop)
    if (!['scheduled', 'assigned', 'en_route'].includes(stop.status)) throw new CommandError(`That stop is ${say(stop.status)}.`)
    await depart(tx, stop, order, actor)
    if (stop.runId) await tx.routeRun.updateMany({ where: { id: stop.runId, status: 'planned' }, data: { status: 'started', startedAt: new Date() } })
    if (input.notify !== false && stop.source === 'address') outbox.push({ kind: 'driver_on_way', key: stop.id, customerId: order.customerId, orderId: order.id, stopId: stop.id, path: `/track/${order.publicToken}`, linkLabel: 'Follow your order', vars: { ticket: order.ticketNumber, address: addressText(stop) } })
    return { ...stopCard(stop), orderStatus: order.status }
  })
  await flush(prisma, outbox)
  return result
}

export type CompleteInput = {
  stopId: string; bagCount?: number | null; pieceCount?: number | null; note?: string | null; leftAt?: string | null; lockerNumber?: string | null; lockerCode?: string | null
  payment?: Omit<PaymentInput, 'orderIds'> | null; chargeCard?: boolean | null; idempotencyKey?: string | null
}

/**
 * The driver finishes a stop (3.3). A pickup takes the order to `picked_up`
 * with its bag count. A delivery hands the pieces over and completes the
 * order; money owed is taken first when the driver was given cash or a check,
 * or the card on file is charged. Proof photos are added with `addOrderPhoto`
 * and the stop's id, before or after.
 */
export async function completeStop(prisma: PrismaClient, session: Session | undefined, input: CompleteInput) {
  const db = guarded(prisma)
  const seen = await db.deliveryStop.findUnique({ where: { id: cleanText(input.stopId, 64) }, select: { id: true, driverId: true, kind: true, status: true, orderId: true, order: { select: { balanceAmount: true, businessAccountId: true } } } })
  if (!seen) throw new CommandError('That stop was not found.')
  const actor = stopWorker(session, seen)
  let chargeNote = ''
  if (input.chargeCard && seen.kind === 'delivery' && seen.status !== 'completed' && seen.order.balanceAmount > 0 && !seen.order.businessAccountId) {
    // Outside the transaction: the card processor is never called while locks are held.
    const { chargeOrders } = await import('./settlement')
    const paid = await chargeOrders(prisma, { orderIds: [seen.orderId], idempotencyKey: `stop:${requireKey(input.idempotencyKey)}`, takenById: actor.userId })
    if (paid.status !== 'succeeded') throw new CommandError(paid.status === 'failed' ? `The card was declined${paid.failureMessage ? `: ${paid.failureMessage}` : ''}. Take cash or a check, or deliver and send the pay link.` : 'The card charge is still being confirmed. Try again in a minute.')
    chargeNote = `. Card charged ${paid.number}`
  }
  const settings = await getSettings(db)
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    if (input.payment) await locks.key(tx, `payment:${requireKey(input.payment.idempotencyKey)}`)
    const { stop, order: locked } = await lockedStop(tx, seen.id)
    let order = locked
    if (stop.status === 'completed') return { stop: stopCard(stop), orderId: order.id, ticketNumber: order.ticketNumber, orderStatus: order.status, balanceAmount: order.balanceAmount, paymentStatus: order.paymentStatus, payment: null as TakenPayment | null, replayed: true }
    if (!OPEN_STOP.includes(stop.status)) throw new CommandError(`That stop is ${say(stop.status)}.`)
    const who = actorOf(actor)
    const now = new Date()
    const note = cleanText(input.note, 500)
    let payment: TakenPayment | null = null
    const before = stop.status
    if (stop.kind === 'pickup') {
      if (!['pickup_requested', 'locker_dropped'].includes(order.status)) throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}, so there is nothing to collect.`)
      const bagCount = wholeNumber(input.bagCount ?? 0, 'Bag count', 0, 200)
      if (bagCount < 1) throw new CommandError('Count the bags: at least one. If nothing was out, fail the stop instead.')
      await depart(tx, stop, order, actor)
      await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'completed', bagCount, proofNote: note, arrivedAt: stop.arrivedAt ?? now, completedAt: now } })
      await stopEvents(tx, stop.id, stepsTo(stop.status, 'completed'), who, note)
      await moveOrder(tx, order, 'picked_up', { summary: `Collected: ${bagCount} bag(s)${stop.source === 'locker' ? ` from locker ${stop.lockerNumber || stop.address1}` : ''}`, actorId: actor.userId, actorKind: who.kind }, { bagsIn: bagCount })
      order.status = 'picked_up'
      outbox.push({ kind: 'collected', key: stop.id, customerId: order.customerId, orderId: order.id, stopId: stop.id, path: `/track/${order.publicToken}`, linkLabel: 'Follow your order', vars: { ticket: order.ticketNumber, bags: bagCount } })
    } else {
      await depart(tx, stop, order, actor)
      if (order.status !== 'out_for_delivery') throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}, not out for delivery.`)
      const toLocker = stop.source === 'locker'
      const lockerNumber = cleanText(input.lockerNumber, 12), lockerCode = cleanText(input.lockerCode, 20)
      if (toLocker && !lockerNumber) throw new CommandError('Enter the number of the locker the order is in.')
      const leftAt = toLocker ? 'locker' : cleanText(input.leftAt, 20) || 'handed'
      if (!LEFT_AT.includes(leftAt)) throw new CommandError('Say where the order was left.')
      if (input.payment && order.balanceAmount > 0 && !order.businessAccountId) {
        payment = await takeCounterPayment(tx, actor, settings, await payableOrders(tx, session, [order.id]), input.payment, outbox)
        order = await tx.order.findUniqueOrThrow({ where: { id: order.id } })
      }
      let owed = ''
      if (order.balanceAmount > 0) {
        const account = order.businessAccountId ? await postToAccount(tx, order) : null
        owed = account ? `. Billed to ${account}` : `. ${fmtMoney(order.balanceAmount, settings)} still owed: pay link sent`
      }
      const pieces = await moveGarments(tx, order.id, { stage: { notIn: ABSENT } }, 'released', 'release', actor)
      await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'completed', pieceCount: input.pieceCount == null ? pieces : wholeNumber(input.pieceCount, 'Piece count', 0, 10_000), bagCount: input.bagCount == null ? order.bagsOut : wholeNumber(input.bagCount, 'Bag count', 0, 200), proofNote: note, leftAt, lockerNumber: toLocker ? lockerNumber : stop.lockerNumber, arrivedAt: stop.arrivedAt ?? now, completedAt: now } })
      await stopEvents(tx, stop.id, stepsTo(stop.status, 'completed'), who, note)
      await moveOrder(tx, order, 'completed', { summary: `${toLocker ? `Left in locker ${lockerNumber}` : `Delivered (${say(leftAt)})`}: ${pieces} piece(s)${owed}${chargeNote}`.slice(0, 300), actorId: actor.userId, actorKind: who.kind },
        { completedAt: now, releasedById: actor.userId, rackLabel: '', onHold: false, holdReason: '', ...(toLocker ? { lockerNumberOut: lockerNumber, lockerCodeOut: lockerCode } : {}) })
      order = await tx.order.findUniqueOrThrow({ where: { id: order.id } })
      const unpaid = order.balanceAmount > 0 && !order.postedToAccountAt
      if (toLocker) {
        // The code goes out with the message only when the order is paid (or the store does not ask for that); otherwise the order page shows it after payment.
        const hold = settings.requirePaymentBeforeLockerCode && unpaid
        const site = await tx.lockerSite.findUnique({ where: { id: stop.lockerSiteId ?? '' }, select: { name: true } })
        outbox.push({ kind: 'locker_ready', key: stop.id, customerId: order.customerId, orderId: order.id, stopId: stop.id, path: `/track/${order.publicToken}`, linkLabel: hold ? 'Pay to see the code' : 'See your order', vars: { ticket: order.ticketNumber, locker: lockerNumber, site: site?.name ?? stop.address1, code: hold ? `shown once ${fmtMoney(order.balanceAmount, settings)} is paid` : lockerCode || 'none needed' } })
      } else {
        const where = { handed: 'It was handed over in person.', door: 'It was left at the door.', concierge: 'It was left with the concierge or front desk.', locker: '' }[leftAt] ?? ''
        outbox.push({ kind: 'delivered', key: stop.id, customerId: order.customerId, orderId: order.id, stopId: stop.id, path: `/track/${order.publicToken}`, linkLabel: unpaid ? 'See or pay your order' : 'See your order', vars: { ticket: order.ticketNumber, leftAt: `${where}${unpaid ? ` ${fmtMoney(order.balanceAmount, settings)} is still to pay.` : ''}`.trim() } })
      }
    }
    await closeRunIfDone(tx, stop.runId)
    const after = await tx.deliveryStop.findUniqueOrThrow({ where: { id: stop.id } })
    return { stop: stopCard(after), orderId: order.id, ticketNumber: order.ticketNumber, orderStatus: order.status, balanceAmount: order.balanceAmount, paymentStatus: order.paymentStatus, payment, replayed: false, wasStatus: before }
  })
  await flush(prisma, outbox, settings)
  return result
}

/** The stop could not be done (3.3). The customer gets a link to choose another time. */
export async function failStop(prisma: PrismaClient, session: Session | undefined, input: { stopId: string; reason: string; note?: string | null }) {
  const reason = cleanText(input.reason, 20)
  if (!FAIL_REASONS.includes(reason)) throw new CommandError('Choose why the stop failed.')
  const note = cleanText(input.note, 500)
  if (reason === 'other' && !note) throw new CommandError('Say what happened.')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const { stop, order } = await lockedStop(tx, input.stopId)
    const actor = stopWorker(session, stop)
    const who = actorOf(actor)
    if (stop.status === 'failed') return { stop: stopCard(stop), orderId: order.id, orderStatus: order.status, feeAmount: 0, replayed: true }
    if (!OPEN_STOP.includes(stop.status)) throw new CommandError(`That stop is ${say(stop.status)}.`)
    const now = new Date()
    await tx.deliveryStop.update({ where: { id: stop.id }, data: { status: 'failed', failReason: reason, failNote: note, driverId: stop.driverId ?? actor.userId, arrivedAt: stop.arrivedAt ?? now } })
    await stopEvents(tx, stop.id, [...stepsTo(stop.status, 'arrived'), ['arrived', 'failed']], who, `${say(reason)}${note ? `: ${note}` : ''}`)
    let feeAmount = 0
    if (stop.kind === 'delivery' && order.status === 'out_for_delivery') await moveOrder(tx, order, 'ready', { summary: `Delivery failed (${say(reason)}): back at the store`, actorId: actor.userId, actorKind: who.kind })
    else {
      // Nothing was out for a booked pickup: the store's fee (0 unless set) goes on the order, once.
      if (stop.kind === 'pickup' && reason === 'nothing_out' && settings.nothingOutFeeAmount > 0 && order.status === 'pickup_requested') {
        const snapshot = { ...((order.pricingSnapshot ?? {}) as Record<string, unknown>) }
        if (!snapshot.nothingOutFeeAmount) {
          feeAmount = settings.nothingOutFeeAmount
          await tx.order.update({ where: { id: order.id }, data: { pricingSnapshot: { ...snapshot, nothingOutFeeAmount: feeAmount } as Json } })
          await recalcOrder(tx, order.id)
        }
      }
      await orderEvent(tx, { orderId: order.id, kind: 'delivery', summary: `${stop.kind === 'pickup' ? 'Pickup' : 'Delivery'} failed: ${say(reason)}${note ? ` (${note})` : ''}${feeAmount ? `. Fee ${fmtMoney(feeAmount, settings)}` : ''}`.slice(0, 300), actorId: actor.userId, actorKind: who.kind, data: { stopId: stop.id, reason } })
    }
    await closeRunIfDone(tx, stop.runId)
    const text: Record<string, string> = { not_home: 'nobody was home', nothing_out: 'nothing was left out for us', no_access: 'we could not get in', refused: 'the order was not accepted', other: note }
    if (stop.source === 'address') outbox.push({ kind: 'stop_failed', key: stop.id, customerId: order.customerId, orderId: order.id, stopId: stop.id, path: `/track/${order.publicToken}`, linkLabel: 'Choose a new time', vars: { ticket: order.ticketNumber, stopKind: stop.kind, reason: text[reason] } })
    return { stop: stopCard({ ...stop, status: 'failed', failReason: reason, failNote: note }), orderId: order.id, orderStatus: stop.kind === 'delivery' && order.status === 'out_for_delivery' ? 'ready' : order.status, feeAmount, replayed: false }
  })
  await flush(prisma, outbox, settings)
  return result
}

/** "Unload at store": collected bags arrive (3.1 `picked_up` to `received`). They are itemised next with `detailOrder`. */
export async function receiveAtLocation(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[]; locationId?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders', 'canWorkPlant', 'canDrive', 'canManageDelivery')
  const orderIds = idList(input.orderIds)
  const db = guarded(prisma)
  const [settings, location] = await Promise.all([getSettings(db), resolveLocation(db, session, input.locationId)])
  return transaction(prisma, async (tx) => {
    await locks.orders(tx, orderIds)
    const rows = await tx.order.findMany({ where: { id: { in: orderIds } } })
    if (rows.length !== orderIds.length) throw new CommandError('One of those orders was not found.')
    const plant = location.processingLocationId ?? location.id
    const due: Record<string, Date> = {}
    const now = new Date()
    const out = []
    for (const id of orderIds) {
      const order = rows.find((o) => o.id === id)!
      if (order.status === 'received') { out.push({ orderId: order.id, ticketNumber: order.ticketNumber, status: 'received', needsDetail: order.needsDetail, bagsIn: order.bagsIn, promisedAt: order.promisedAt?.toISOString() ?? null }); continue }
      if (order.status !== 'picked_up') throw new CommandError(`Order ${order.ticketNumber} is ${say(order.status)}, not on its way in.`)
      const speed = order.isExpress ? 'express' : 'standard'
      due[speed] ??= await promisedTime(tx, settings, plant, { express: order.isExpress })
      // The tax of the place that takes the work in applies, as at the counter.
      await moveOrder(tx, order, 'received', { summary: `Received at ${location.name}: ${order.bagsIn} bag(s), to be itemised`, actorId: actor.userId }, { receivedAt: now, intakeLocationId: location.id, currentLocationId: location.id, processingLocationId: plant, needsDetail: true, promisedAt: due[speed], taxRateBps: location.taxRateBps, taxName: location.taxName })
      out.push({ orderId: order.id, ticketNumber: order.ticketNumber, status: 'received', needsDetail: true, bagsIn: order.bagsIn, promisedAt: due[speed].toISOString() })
    }
    return { locationId: location.id, orders: out }
  })
}

// ── Boards ──────────────────────────────────────────────────────────────────

const BOARD_STOP = {
  order: { select: { id: true, ticketNumber: true, status: true, paymentStatus: true, balanceAmount: true, totalAmount: true, bagsIn: true, bagsOut: true, hangingCount: true, pieceCount: true, rackLabel: true, customerNote: true, servicesRequested: true, isExpress: true, businessAccountId: true, onHold: true } },
  customer: { select: { id: true, firstName: true, lastName: true, phone: true, alertNote: true } },
  lockerSite: { select: { id: true, name: true, kind: true } },
  _count: { select: { photos: true } },
} satisfies Prisma.DeliveryStopInclude
type BoardStop = Prisma.DeliveryStopGetPayload<{ include: typeof BOARD_STOP }>
const boardStop = ({ order, customer, lockerSite, _count, ...s }: BoardStop) => ({ ...stopCard(s), photoCount: _count.photos, order, customer, lockerSite })

/** P14: one day of stops: each run with its stops in order, and the stops nobody has yet. */
export async function deliveryBoard(prisma: PrismaClient, session: Session | undefined, input: { date?: string | null; routeId?: string | null }) {
  requireStaff(session, 'canManageDelivery', 'canManageOrders', 'canDrive')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const date = input.date ? dayKey(input.date) : businessDay(settings)
  const mine = sessionLocationIds(session)
  const routeWhere: Prisma.RouteWhereInput = { ...(input.routeId ? { id: cleanText(input.routeId, 64) } : {}), ...(mine.length ? { OR: [{ locationId: { in: mine } }, { locationId: null }] } : {}) }
  const scoped = Boolean(input.routeId || mine.length)
  const [routes, runs, stops, drivers, waiting] = await Promise.all([
    db.route.findMany({ where: { isActive: true, ...routeWhere }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, defaultDriverId: true, locationId: true } }),
    db.routeRun.findMany({ where: { date: dayToDate(date), ...(scoped ? { route: routeWhere } : {}) }, orderBy: { createdAt: 'asc' }, take: 100, include: { driver: { select: { id: true, name: true } }, route: { select: { id: true, name: true } } } }),
    db.deliveryStop.findMany({ where: { date: dayToDate(date), ...(scoped ? { OR: [{ route: routeWhere }, { routeId: null }] } : {}) }, orderBy: [{ sequence: 'asc' }, { windowStart: 'asc' }, { createdAt: 'asc' }], take: 1000, include: BOARD_STOP }),
    db.user.findMany({ where: { isActive: true, role: { canDrive: true } }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true } }),
    // Collected and not yet unloaded at a store: the "Unload" list.
    db.order.findMany({ where: { status: 'picked_up' }, orderBy: { updatedAt: 'asc' }, take: 200, select: { id: true, ticketNumber: true, bagsIn: true, customer: { select: { firstName: true, lastName: true } } } }),
  ])
  const cards = stops.map(boardStop)
  const count = (list: typeof cards) => ({ total: list.length, open: list.filter((s) => OPEN_STOP.includes(s.status)).length, completed: list.filter((s) => s.status === 'completed').length, failed: list.filter((s) => s.status === 'failed').length })
  return {
    date, routes, drivers,
    runs: runs.map((r) => { const own = cards.filter((s) => s.runId === r.id); return { runId: r.id, route: r.route, driver: r.driver, status: r.status, startedAt: r.startedAt?.toISOString() ?? null, finishedAt: r.finishedAt?.toISOString() ?? null, counts: count(own), stops: own } }),
    unassigned: cards.filter((s) => !s.runId && s.status !== 'cancelled'),
    cancelled: cards.filter((s) => s.status === 'cancelled'),
    counts: count(cards.filter((s) => s.status !== 'cancelled')),
    toUnload: waiting,
  }
}

/** P15: the driver's day: their stops in order, and the bags on the van still to unload. */
export async function myRun(prisma: PrismaClient, session: Session | undefined, input: { date?: string | null }) {
  const actor = requireStaff(session, 'canDrive', 'canManageDelivery')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const date = input.date ? dayKey(input.date) : businessDay(settings)
  const [runs, stops, onVan] = await Promise.all([
    db.routeRun.findMany({ where: { date: dayToDate(date), driverId: actor.userId }, orderBy: { createdAt: 'asc' }, take: 20, include: { route: { select: { id: true, name: true } } } }),
    db.deliveryStop.findMany({ where: { date: dayToDate(date), driverId: actor.userId, status: { not: 'cancelled' } }, orderBy: [{ sequence: 'asc' }, { windowStart: 'asc' }, { createdAt: 'asc' }], take: 500, include: BOARD_STOP }),
    db.order.findMany({ where: { status: 'picked_up', stops: { some: { kind: 'pickup', status: 'completed', driverId: actor.userId } } }, orderBy: { updatedAt: 'asc' }, take: 200, select: { id: true, ticketNumber: true, bagsIn: true, customer: { select: { firstName: true, lastName: true } } } }),
  ])
  const cards = stops.map(boardStop)
  return {
    date, driverId: actor.userId, currencyCode: settings.currencyCode, acceptedTenders: (Array.isArray(settings.acceptedTenders) ? (settings.acceptedTenders as string[]) : []).filter((t) => ['cash', 'check'].includes(t)),
    runs: runs.map((r) => ({ runId: r.id, route: r.route, status: r.status, startedAt: r.startedAt?.toISOString() ?? null, finishedAt: r.finishedAt?.toISOString() ?? null })),
    stops: cards, next: cards.find((s) => OPEN_STOP.includes(s.status))?.stopId ?? null, toUnload: onVan,
  }
}

// ── Repeat pickups ──────────────────────────────────────────────────────────

export type RecurringInput = { customerId?: string | null; addressId?: string | null; slotId?: string | null; frequency?: string | null; startDate?: string | null; autoDeliverySlotId?: string | null; servicesRequested?: string[] | null; bagCount?: number | null; note?: string | null; status?: string | null }

const RECURRING = { slot: { select: { id: true, weekday: true, startTime: true, endTime: true } }, autoDeliverySlot: { select: { id: true, weekday: true, startTime: true, endTime: true } }, address: true, route: { select: { id: true, name: true } } } satisfies Prisma.RecurringPickupInclude
type RecurringRow = Prisma.RecurringPickupGetPayload<{ include: typeof RECURRING }>
export const recurringCard = (r: RecurringRow | null) => r && ({
  recurringId: r.id, customerId: r.customerId, status: r.status, frequency: r.frequency, nextDate: dateToDay(r.nextDate), slot: r.slot, autoDeliverySlot: r.autoDeliverySlot, route: r.route,
  address: r.address && { id: r.address.id, label: r.address.label, address1: r.address.address1, address2: r.address.address2, city: r.address.city, postalCode: r.address.postalCode },
  servicesRequested: r.servicesRequested, bagCount: r.bagCount, note: r.note, skipDates: Array.isArray(r.skipDates) ? r.skipDates : [], skipPath: r.publicToken ? `/repeat-pickup/${r.publicToken}` : null,
})

export const firstDateOn = (weekday: number, from: string) => { let d = from; for (let i = 0; i < 7 && weekdayOf(d) !== weekday; i++) d = addDays(d, 1); return d }

/** The one repeat pickup a customer has, if any (ended ones do not count). */
export const recurringOf = (db: Db, customerId: string) => db.recurringPickup.findFirst({ where: { customerId, status: { not: 'ended' } }, orderBy: { createdAt: 'desc' }, include: RECURRING })

/** Creates or changes a customer's repeat pickup. A customer has one. The caller holds the customer lock. */
export async function writeRecurring(tx: Tx, settings: StoreSettings, customer: Customer, input: RecurringInput) {
  if (!settings.deliveryEnabled) throw new CommandError('This store does not collect and deliver yet.')
  const existing = await recurringOf(tx, customer.id)
  const status = cleanText(input.status, 10) || existing?.status || 'active'
  if (!['active', 'paused', 'ended'].includes(status)) throw new CommandError('Choose active, paused or ended.')
  const frequency = cleanText(input.frequency, 20) || existing?.frequency || 'weekly'
  if (!STEP_DAYS[frequency]) throw new CommandError('Choose weekly, every two weeks or every four weeks.')
  const addressId = cleanText(input.addressId, 64) || existing?.addressId
  const address = await tx.customerAddress.findFirst({ where: { customerId: customer.id, ...(addressId ? { id: addressId } : {}) }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] })
  if (!address) throw new CommandError('Add the address to collect from.')
  const route = await routeForPostalCode(tx, address.postalCode)
  if (!route) throw new CommandError(`We do not collect at ${address.postalCode} yet.`)
  const slotId = cleanText(input.slotId, 64) || existing?.slotId || ''
  const backId = input.autoDeliverySlotId === undefined ? existing?.autoDeliverySlotId ?? null : cleanText(input.autoDeliverySlotId, 64) || null
  const slots = await tx.routeSlot.findMany({ where: { id: { in: [slotId, backId].filter(Boolean) as string[] }, routeId: route.id, isActive: true } })
  const slot = slots.find((s) => s.id === slotId && s.availableFor !== 'delivery')
  if (!slot) throw new CommandError('Choose a pickup window on the route for this address.')
  if (backId && !slots.some((s) => s.id === backId && s.availableFor !== 'pickup')) throw new CommandError('Choose a delivery window on the same route.')
  const tomorrow = addDays(businessDay(settings), 1)
  const start = input.startDate && dayKey(input.startDate) > tomorrow ? dayKey(input.startDate) : tomorrow
  // The next date is kept when only details change; a new day of the week, a new start or a resume moves it.
  const keep = existing?.nextDate && existing.slotId === slot.id && !input.startDate && existing.status === 'active' && dateToDay(existing.nextDate)! >= tomorrow
  const nextDate = keep ? existing!.nextDate : dayToDate(firstDateOn(slot.weekday, start))
  const data = {
    addressId: address.id, routeId: route.id, slotId: slot.id, frequency, nextDate, autoDeliverySlotId: backId, status,
    ...(input.servicesRequested != null ? { servicesRequested: cleanServices(input.servicesRequested) as Json } : {}),
    ...(input.bagCount != null ? { bagCount: wholeNumber(input.bagCount, 'Bag count', 1, 50) } : {}),
    ...(input.note != null ? { note: cleanText(input.note, 500) } : {}),
  }
  const saved = existing ? await tx.recurringPickup.update({ where: { id: existing.id }, data, include: RECURRING }) : await tx.recurringPickup.create({ data: { ...data, customerId: customer.id, publicToken: newToken() }, include: RECURRING })
  return recurringCard(saved)!
}

/** P14: the delivery desk sets up or changes a customer's repeat pickup. */
export async function saveRecurringPickup(prisma: PrismaClient, session: Session | undefined, input: RecurringInput) {
  requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const customerId = cleanText(input.customerId, 64)
  const settings = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    await locks.customer(tx, customerId)
    const customer = await tx.customer.findUnique({ where: { id: customerId } })
    if (!customer || !customer.isActive) throw new CommandError('Choose the customer first.')
    return writeRecurring(tx, settings, customer, input)
  })
}

/** P14, recurring schedules tab. */
export async function recurringPickups(prisma: PrismaClient, session: Session | undefined, input: { status?: string | null; take?: number | null }) {
  requireStaff(session, 'canManageDelivery', 'canManageOrders')
  const status = cleanText(input.status, 10)
  const rows = await guarded(prisma).recurringPickup.findMany({ where: status ? { status } : { status: { not: 'ended' } }, orderBy: [{ nextDate: 'asc' }], take: Math.min(Math.max(Number(input.take) || 200, 1), 500), include: { ...RECURRING, customer: { select: { id: true, firstName: true, lastName: true, phone: true } } } })
  return { recurring: rows.map(({ customer, ...r }) => ({ ...recurringCard(r)!, customer })) }
}

/**
 * Leaves out one date of a repeat pickup. If that date's order is already
 * booked and not yet collected, it is cancelled and its window freed.
 */
export async function skipRecurringDate(tx: Tx, recurringId: string, dateInput: string, actor: StopActor, customerId: string, token?: string) {
  const date = dayKey(dateInput)
  if (date !== dateInput || dateToDay(dayToDate(date)) !== date) throw new CommandError('Choose a valid pickup date.')
  const key = 'recurring:' + recurringId + ':' + date
  // Serialize with generation before looking for a booking. Lock order: key, order, customer.
  await locks.key(tx, 'order:' + key)
  const seen = await tx.order.findUnique({ where: { idempotencyKey: key }, select: { id: true } })
  if (seen) await locks.order(tx, seen.id)
  await locks.customer(tx, customerId)
  const r = await tx.recurringPickup.findUnique({ where: { id: recurringId }, include: { slot: { select: { startTime: true } } } })
  if (!r || r.customerId !== customerId || (token !== undefined && r.publicToken !== token) || r.status === 'ended') throw new CommandError('That repeat pickup was not found.')
  const settings = await tx.storeSettings.findUnique({ where: { id: 1 } })
  if (!settings || settings.customerCancelCutoffHours < 0) throw new CommandError('Please call the shop to check your pickup.')
  const today = businessDay(settings)
  if (date < today) throw new CommandError('That date has passed.')
  const previous = Array.isArray(r.skipDates) ? r.skipDates as string[] : []
  const nextDay = dateToDay(r.nextDate)
  const stops = await tx.deliveryStop.findMany({ where: { recurringId, kind: 'pickup', date: dayToDate(date) }, take: 2,
    select: { orderId: true, customerId: true, status: true, windowStart: true } })
  const booked = stops[0]
  const changed = () => new CommandError('This pickup has changed. Please call us to check it.')
  if (stops.length > 1 || (booked && (booked.orderId !== seen?.id || booked.customerId !== customerId))) throw changed()
  const order = seen ? await tx.order.findUniqueOrThrow({ where: { id: seen.id } }) : null
  if (order && (order.customerId !== customerId || order.idempotencyKey !== key || !booked)) throw changed()
  if (previous.includes(date) && (!order || (order.status === 'cancelled' && booked?.status === 'cancelled'))) {
    return { recurringId, skipped: date, nextDate: nextDay, cancelledOrderId: order?.id ?? null }
  }
  if (order && (order.status !== 'pickup_requested' || !['scheduled', 'assigned'].includes(booked.status))) throw changed()
  if (!order && token !== undefined && (nextDay !== date || r.status !== 'active')) throw changed()
  const start = booked ? booked.windowStart : r.slot?.startTime
  if (!start || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start)) throw changed()
  if (businessWallTime(date, minutesOf(start), settings.timezone).getTime() - Date.now() < settings.customerCancelCutoffHours * 3_600_000) {
    throw new CommandError('It is too close to the pickup to skip online. Please call us.')
  }
  const skips = [...new Set([...previous, date])].filter(d => d >= today).sort()
  if (skips.length > 60) throw new CommandError('Too many dates to skip. Please call us.')
  if (order) await cancelUncollected(tx, order, actor, 'Repeat pickup skipped')
  const next = nextDay === date ? dayToDate(addDays(date, STEP_DAYS[r.frequency] ?? 7)) : r.nextDate
  await tx.recurringPickup.update({ where: { id: r.id }, data: { skipDates: skips as Json, nextDate: next } })
  return { recurringId, skipped: date, nextDate: dateToDay(next), cancelledOrderId: order?.id ?? null }
}

/** Cancels an order nobody has collected yet, with its open stops (3.1). The caller holds the order lock. */
export async function cancelUncollected(tx: Tx, order: Order, actor: StopActor, reason: string) {
  if (order.status !== 'pickup_requested') throw new CommandError(order.status === 'locker_dropped' ? 'Your bag is already in the locker. Please call us to cancel.' : `Order ${order.ticketNumber} is ${say(order.status)}, so it can no longer be cancelled here.`)
  if (order.paidAmount > 0) throw new CommandError('This order has a payment. Please call us.')
  const stops = await tx.deliveryStop.findMany({ where: { orderId: order.id, status: { in: OPEN_STOP } }, select: { id: true, status: true, runId: true } })
  if (stops.length) {
    await tx.deliveryStop.updateMany({ where: { id: { in: stops.map((s) => s.id) } }, data: { status: 'cancelled', runId: null, sequence: 0 } })
    await tx.stopEvent.createMany({ data: stops.map((s) => ({ stopId: s.id, fromStatus: s.status, toStatus: 'cancelled', actorId: actor.id, actorKind: actor.kind, note: 'Order cancelled' })) })
  }
  await moveOrder(tx, order, 'cancelled', { summary: `Cancelled: ${reason}`.slice(0, 300), actorId: actor.id, actorKind: actor.kind }, { cancelledAt: new Date(), needsDetail: false, onHold: false, holdReason: '' })
  await tx.customer.updateMany({ where: { id: order.customerId, orderCount: { gt: 0 } }, data: { orderCount: { decrement: 1 } } })
  for (const runId of new Set(stops.map((s) => s.runId))) await closeRunIfDone(tx, runId)
}

/**
 * The repeat-pickup job: the day before each pickup its order and stop are
 * booked (taking a place in the window like any booking) and the customer is
 * told, with a link to skip it. A date that is closed or full is left out and
 * the schedule moves on.
 */
export async function generateRecurringPickups(prisma: PrismaClient) {
  const db = guarded(prisma)
  const settings = await getSettings(db)
  if (!settings.deliveryEnabled) return { booked: 0, skipped: 0 }
  const today = businessDay(settings), tomorrow = addDays(today, 1)
  const due = await db.recurringPickup.findMany({ where: { status: 'active', nextDate: { lte: dayToDate(tomorrow) } }, select: { id: true, customerId: true }, orderBy: { nextDate: 'asc' }, take: 300 })
  let booked = 0, skipped = 0
  for (const row of due) {
    const outbox: Outbox = []
    try {
      await transaction(prisma, async (tx) => {
        const seen = await tx.recurringPickup.findUniqueOrThrow({ where: { id: row.id } })
        if (seen.status !== 'active' || !seen.nextDate || !seen.slotId) return
        const step = STEP_DAYS[seen.frequency] ?? 7
        let date = dateToDay(seen.nextDate)!
        if (date > tomorrow) return // another worker advanced this due row
        while (date < today) date = addDays(date, step)
        const key = 'recurring:' + seen.id + ':' + date
        await locks.key(tx, 'order:' + key)
        await locks.customer(tx, seen.customerId)
        // A skip or edit may have committed while this job waited.
        const r = await tx.recurringPickup.findUniqueOrThrow({ where: { id: row.id }, include: { autoDeliverySlot: true } })
        if (r.customerId !== seen.customerId || r.status !== 'active' || !r.slotId || r.frequency !== seen.frequency || dateToDay(r.nextDate) !== dateToDay(seen.nextDate)) return
        if (date > tomorrow) { await tx.recurringPickup.update({ where: { id: r.id }, data: { nextDate: dayToDate(date) } }); return }
        const skips = Array.isArray(r.skipDates) ? (r.skipDates as string[]) : []
        let made: BookedPickup | null = await bookedByKey(tx, key)
        let why = ''
        if (!made && !skips.includes(date)) {
          // A savepoint: a refused booking (window full, closed day) must not undo the schedule moving on.
          try {
            let delivery: { deliverySlotId?: string; deliveryDate?: string } = {}
            if (r.autoDeliverySlot) delivery = { deliverySlotId: r.autoDeliverySlot.id, deliveryDate: firstDateOn(r.autoDeliverySlot.weekday, addDays(date, Math.ceil(settings.minHoursPickupToDelivery / 24))) }
            made = await bookPickup(tx, settings, r.customerId, { addressId: r.addressId, slotId: r.slotId, date, ...delivery, servicesRequested: (r.servicesRequested ?? []) as string[], bagCount: r.bagCount || 1, customerNote: r.note, idempotencyKey: key }, { actor: { id: null, kind: 'system' }, byStaff: false, requireCard: false, recurringId: r.id, quiet: true, ignoreLead: true }, outbox)
            booked++
            outbox.push({ kind: 'recurring_day_before', key: `${r.id}:${date}`, customerId: r.customerId, orderId: made.orderId, stopId: made.pickup.stopId, path: `/repeat-pickup/${r.publicToken}?skip=${date}`, linkLabel: 'Skip this pickup', vars: { ticket: made.ticketNumber, date: fmtDate(dayToDate(date), { ...settings, timezone: 'UTC' }), window: windowText(made.pickup) } })
          } catch (error) {
            if (!(error instanceof CommandError)) throw error
            why = error.message
          }
        }
        if (!made) skipped++
        await tx.recurringPickup.update({ where: { id: r.id }, data: { nextDate: dayToDate(addDays(date, step)), lastGeneratedFor: made ? dayToDate(date) : r.lastGeneratedFor, lastReminderFor: made ? dayToDate(date) : r.lastReminderFor, skipDates: skips.filter((d) => d > date) as Json } })
        if (why) await tx.auditEvent.create({ data: { action: 'recurring_pickup_skipped', subjectKind: 'RecurringPickup', subjectId: r.id, after: { date, reason: why } as Json } })
      })
    } catch (error) {
      console.error('[dry-cleaner] repeat pickup failed', row.id, error instanceof Error ? error.message : 'unknown')
      continue
    }
    await flush(prisma, outbox, settings)
  }
  return { booked, skipped }
}

/**
 * After an order is marked ready: a locker order gets its stop back to the
 * locker; a delivery order with no delivery booked gets the next open window
 * when the store books deliveries itself (`customerPicksDeliverySlot` off).
 * Never fails the command that made the order ready.
 */
export async function scheduleReadyDeliveries(prisma: PrismaClient, orderIds: string[]) {
  try {
    const db = guarded(prisma)
    const orders = await db.order.findMany({ where: { id: { in: orderIds }, status: 'ready', channel: { in: ['delivery', 'locker'] }, stops: { none: { kind: 'delivery', status: { in: OPEN_STOP } } } }, select: { id: true, channel: true, lockerSiteId: true } })
    if (!orders.length) return
    const settings = await getSettings(db)
    const system: StopActor = { id: null, kind: 'system' }
    for (const o of orders) {
      const outbox: Outbox = []
      try {
        if (o.channel === 'locker') {
          if (!o.lockerSiteId) continue
          await transaction(prisma, async (tx) => { await locks.order(tx, o.id); const order = await tx.order.findUniqueOrThrow({ where: { id: o.id } }); if (order.status === 'ready') await bookDelivery(tx, settings, order, {}, { actor: system, byStaff: true, quiet: true }, outbox) })
          continue
        }
        if (settings.customerPicksDeliverySlot || !settings.deliveryEnabled) continue
        const last = await db.deliveryStop.findFirst({ where: { orderId: o.id, source: 'address' }, orderBy: { createdAt: 'desc' }, select: { routeId: true } })
        if (!last?.routeId) continue
        const open = await availableSlots(prisma, undefined, { routeId: last.routeId, kind: 'delivery', orderId: o.id, days: 21 })
        const choices = open.days.flatMap((d) => d.slots.filter((s) => !s.full).map((s) => ({ slotId: s.slotId, date: d.date }))).slice(0, 5)
        for (const choice of choices) {
          const done = await transaction(prisma, async (tx) => { await locks.order(tx, o.id); const order = await tx.order.findUniqueOrThrow({ where: { id: o.id } }); if (order.status !== 'ready') return true; await bookDelivery(tx, settings, order, choice, { actor: system, byStaff: true }, outbox); return true }).catch((error) => { if (error instanceof CommandError) return false; throw error })
          if (done) break
        }
      } catch (error) {
        console.error('[dry-cleaner] delivery not booked for a ready order', o.id, error instanceof Error ? error.message : 'unknown')
      }
      await flush(prisma, outbox, settings)
    }
  } catch (error) {
    console.error('[dry-cleaner] delivery booking after ready failed', error instanceof Error ? error.message : 'unknown')
  }
}
