import type { Prisma, PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { normalisePhone } from '../models/people'
import { businessWallTime } from '../../shared/business-time'
import { smsConsentData, textId } from './consent'
import { publicPolicies } from './policies'
import { CommandError, addDays, businessDay, cleanEmail, cleanText, dateToDay, dayKey, getSettings, guarded, locks, minutesOf, newToken, requireKey, transaction, type Db } from './business'
import { cardCustomer, cardsOn } from './cards'
import { cleanPreferences, findByContact, writeAddress, type AddressInput } from './customers'
import {
  availableSlots, bookDelivery, bookPickup, bookedByKey, cancelUncollected, moveStop, recurringOf, recurringCard, routeForPostalCode, skipRecurringDate, stopCard, writeRecurring,
  OPEN_STOP, type PickupInput, type RecurringInput, type StopActor,
} from './delivery'
import { flush, type Outbox } from './notify'

/**
 * What a customer sees: the public pages and the signed-in account (dossier
 * 6.1, S1 to S15). A signed-in customer reaches only the rows of their own
 * `Customer`; a signed-out visitor needs an order's tracking token, or a ticket
 * number with the last four digits of the phone on the order. Staff-only
 * fields (staff notes, approvals, internal events) are never selected here.
 */

const say = (s: string) => s.replace(/_/g, ' ')
const asCustomer = (customerId: string): StopActor => ({ id: null, kind: 'customer' })
const GUEST_LIMIT = 10

// ── Public pages ────────────────────────────────────────────────────────────

/** S1: what the shop does, where it is, when it is open. Public. */
export async function publicStore(prisma: PrismaClient) {
  const db = guarded(prisma)
  const [s, cards, locations] = await Promise.all([
    getSettings(db), cardsOn(db),
    db.location.findMany({ where: { isActive: true, kind: { not: 'plant' } }, orderBy: { createdAt: 'asc' }, take: 20, select: { id: true, name: true, address1: true, address2: true, city: true, region: true, postalCode: true, phone: true, hours: true } }),
  ])
  const services = await db.serviceSection.findMany({ where: { isActive: true, showOnStorefront: true }, orderBy: { sortOrder: 'asc' }, take: 30, select: { name: true, slug: true, kind: true } })
  return {
    name: s.name, tagline: s.tagline, phone: s.phone, email: s.email, website: s.website, heroHeadline: s.heroHeadline, heroSubhead: s.heroSubhead, servicesBlurb: s.servicesBlurb, hours: s.hours, ...publicPolicies(s), smsConsentTextId: textId(s.smsConsentText), autoChargeConsentTextId: textId(s.autoChargeConsentText),
    currencyCode: s.currencyCode, countryCode: s.countryCode, timezone: s.timezone, deliveryEnabled: s.deliveryEnabled, lockersEnabled: s.lockersEnabled, showPricesPublicly: s.showPricesPublicly, cardPayments: cards, tipsEnabled: s.tipsEnabled,
    requireCardForPickup: s.requireCardForPickup && cards, pickupLeadHours: s.pickupLeadHours, minHoursPickupToDelivery: s.minHoursPickupToDelivery, customerCancelCutoffHours: s.customerCancelCutoffHours, customerRescheduleCutoffHours: s.customerRescheduleCutoffHours,
    customerPicksDeliverySlot: s.customerPicksDeliverySlot, logoUrl: s.logo_id ? '/api/files/store-logo/logo' : null, heroImageUrl: s.heroImage_id || s.heroDefaultFile ? '/api/files/store-hero/hero' : null, locations, services,
  }
}

/** S2: the price list by section, when the owner shows prices. Uses the default delivery list. */
export async function publicPriceList(prisma: PrismaClient) {
  const db = guarded(prisma)
  const s = await getSettings(db)
  if (!s.showPricesPublicly) return { shown: false, sections: [], upcharges: [], notes: null }
  const list = (await db.priceList.findFirst({ where: { isActive: true, isDefaultDelivery: true } })) ?? (await db.priceList.findFirst({ where: { isActive: true, isDefaultCounter: true } }))
  const [sections, entries, upcharges] = await Promise.all([
    db.serviceSection.findMany({ where: { isActive: true, showOnStorefront: true }, orderBy: { sortOrder: 'asc' }, take: 50, select: { id: true, name: true, slug: true, kind: true } }),
    list ? db.priceListEntry.findMany({ where: { priceListId: list.id, product: { isActive: true, showOnStorefront: true } }, take: 1000, select: { price: true, expressPrice: true, product: { select: { id: true, name: true, sectionId: true, pricingKind: true, piecesPerUnit: true, minimumWeightGrams: true, sortOrder: true } } } }) : Promise.resolve([]),
    db.upcharge.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, take: 50, select: { name: true, kind: true, amount: true, percentBps: true } }),
  ])
  return {
    shown: true, currencyCode: s.currencyCode, pricesIncludeTax: s.pricesIncludeTax, priceListName: list?.name ?? '',
    sections: sections.map(({ id, ...sec }) => ({ ...sec, items: entries.filter((e) => e.product.sectionId === id).sort((a, b) => a.product.sortOrder - b.product.sortOrder).map((e) => ({ productId: e.product.id, name: e.product.name, pricingKind: e.product.pricingKind, piecesPerUnit: e.product.piecesPerUnit, minimumWeightGrams: e.product.minimumWeightGrams, priceAmount: e.price, expressPriceAmount: e.expressPrice })) })).filter((sec) => sec.items.length),
    upcharges,
    minimums: { counterAmount: s.counterMinimumAmount, deliveryAmount: s.deliveryMinimumAmount, lockerAmount: s.lockerMinimumAmount, expressAmount: s.expressMinimumAmount },
    delivery: { feeAmount: s.deliveryFeeAmount, freeOverAmount: s.deliveryFeeFreeOverAmount },
  }
}

/** S4: where a bag can be left. Public. */
export async function publicLockerSites(prisma: PrismaClient) {
  const db = guarded(prisma)
  const s = await getSettings(db)
  if (!s.lockersEnabled) return { enabled: false, sites: [] }
  const sites = await db.lockerSite.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, take: 100, select: { id: true, name: true, kind: true, address1: true, address2: true, city: true, region: true, postalCode: true, lockerMin: true, lockerMax: true, instructions: true, deliveryFeeAmount: true } })
  return { enabled: true, minimumAmount: s.lockerMinimumAmount, sites }
}

// ── The order as the customer sees it ───────────────────────────────────────

const STEPS = [
  { key: 'collected', label: 'Collected', at: ['picked_up', 'locker_dropped'] },
  { key: 'received', label: 'Received', at: ['received'] },
  { key: 'cleaning', label: 'Being cleaned', at: ['in_process'] },
  { key: 'ready', label: 'Ready', at: ['ready'] },
  { key: 'out', label: 'Out for delivery', at: ['out_for_delivery'] },
  { key: 'done', label: 'Delivered', at: ['completed'] },
]
const RANK: Record<string, number> = { pickup_requested: -1, locker_dropped: 0, picked_up: 0, received: 1, in_process: 2, ready: 3, unclaimed: 3, out_for_delivery: 4, completed: 5 }

const VIEW = {
  id: true, ticketNumber: true, kind: true, channel: true, status: true, paymentStatus: true, needsDetail: true, onHold: true, isExpress: true, bagsIn: true, pieceCount: true, promisedAt: true, readyAt: true, completedAt: true, createdAt: true,
  subtotalAmount: true, discountAmount: true, feesAmount: true, taxAmount: true, tipAmount: true, totalAmount: true, paidAmount: true, refundedAmount: true, balanceAmount: true, estimateAmount: true, postedToAccountAt: true, currencyCode: true,
  customerNote: true, servicesRequested: true, publicToken: true, lockerNumberIn: true, lockerNumberOut: true, lockerCodeOut: true, customerId: true,
  lockerSite: { select: { name: true, address1: true } },
  customer: { select: { firstName: true } },
  lines: { orderBy: { sortOrder: 'asc' }, select: { name: true, quantity: true, totalAmount: true, notes: true } },
  adjustments: { orderBy: { sortOrder: 'asc' }, select: { kind: true, label: true, amount: true } },
  stops: { orderBy: [{ date: 'asc' }, { createdAt: 'asc' }], take: 10, select: { id: true, kind: true, source: true, status: true, date: true, windowStart: true, windowEnd: true, address1: true, city: true, postalCode: true, lockerNumber: true, failReason: true, leftAt: true, rescheduledTo: { where: { status: { not: 'cancelled' } }, select: { id: true }, take: 1 }, completedAt: true, routeId: true } },
  events: { where: { kind: 'status' }, orderBy: { at: 'asc' }, take: 30, select: { toStatus: true, at: true } },
  photos: { where: { kind: { in: ['intake', 'damage', 'pickup_proof', 'delivery_proof'] } }, orderBy: { at: 'asc' }, take: 40, select: { id: true, kind: true, at: true } },
} satisfies Prisma.OrderSelect
type ViewRow = Prisma.OrderGetPayload<{ select: typeof VIEW }>

function orderView(o: ViewRow, s: Awaited<ReturnType<typeof getSettings>>, cards: boolean, now = new Date()) {
  const open = !['completed', 'cancelled', 'disposed'].includes(o.status)
  const rank = RANK[o.status] ?? -1
  const atOf = (statuses: string[]) => o.events.filter((e) => statuses.includes(e.toStatus)).at(-1)?.at ?? null
  const timeline = STEPS.map((step, i) => ({ key: step.key, label: step.key === 'done' ? (o.stops.some((x) => x.kind === 'delivery') || o.channel !== 'counter' ? (o.lockerNumberOut ? 'Left in your locker' : 'Delivered') : 'Collected by you') : step.label, done: o.status !== 'cancelled' && rank >= i, current: o.status !== 'cancelled' && rank === i, at: atOf(step.at)?.toISOString() ?? null }))
  const owes = o.balanceAmount > 0 && !o.postedToAccountAt && !o.needsDetail && open
  const hours = (n: number) => n * 3_600_000
  const stops = o.stops.map((x) => {
    const startsAt = x.windowStart ? businessWallTime(dateToDay(x.date)!, minutesOf(x.windowStart), s.timezone).getTime() : x.date.getTime()
    const live = OPEN_STOP.slice(0, 2).includes(x.status) && x.source === 'address'
    return {
      stopId: x.id, kind: x.kind, source: x.source, status: x.status, date: dateToDay(x.date), windowStart: x.windowStart, windowEnd: x.windowEnd, address: [x.address1, x.city, x.postalCode].filter(Boolean).join(', '), lockerNumber: x.lockerNumber, failReason: x.failReason, leftAt: x.leftAt,
      canChange: (live && startsAt - now.getTime() >= hours(s.customerRescheduleCutoffHours)) || (x.status === 'failed' && !x.rescheduledTo.length && x.source === 'address'),
    }
  })
  const hold = s.requirePaymentBeforeLockerCode && o.balanceAmount > 0 && !o.postedToAccountAt
  const pickupStop = o.stops.find((x) => x.kind === 'pickup' && ['scheduled', 'assigned'].includes(x.status))
  const pickupStarts = pickupStop?.windowStart ? businessWallTime(dateToDay(pickupStop.date)!, minutesOf(pickupStop.windowStart), s.timezone).getTime() : null
  return {
    orderId: o.id, ticketNumber: o.ticketNumber, kind: o.kind, channel: o.channel, status: o.status, statusLabel: say(o.status), paymentStatus: o.paymentStatus, isExpress: o.isExpress, onHold: o.onHold,
    bagsIn: o.bagsIn, pieceCount: o.pieceCount, promisedAt: o.needsDetail ? null : o.promisedAt?.toISOString() ?? null, readyAt: o.readyAt?.toISOString() ?? null, completedAt: o.completedAt?.toISOString() ?? null, createdAt: o.createdAt.toISOString(),
    detailed: !o.needsDetail, servicesRequested: o.servicesRequested ?? [], customerNote: o.customerNote, timeline,
    // The itemised list and the total show once the order has been checked in and itemised.
    lines: o.needsDetail ? [] : o.lines.map((l) => ({ name: l.name, quantity: l.quantity, totalAmount: l.totalAmount, notes: l.notes })),
    adjustments: o.needsDetail ? [] : o.adjustments,
    totals: o.needsDetail ? { estimateAmount: o.estimateAmount } : { subtotalAmount: o.subtotalAmount, discountAmount: o.discountAmount, feesAmount: o.feesAmount, taxAmount: o.taxAmount, tipAmount: o.tipAmount, totalAmount: o.totalAmount, paidAmount: o.paidAmount, refundedAmount: o.refundedAmount, balanceAmount: o.balanceAmount },
    currencyCode: o.currencyCode, owes, canPay: owes && cards, payPath: `/track/${o.publicToken}`, postedToAccount: Boolean(o.postedToAccountAt),
    stops, locker: o.lockerSite ? { site: o.lockerSite.name, numberIn: o.lockerNumberIn, numberOut: o.lockerNumberOut, code: o.status === 'completed' && o.lockerNumberOut && !hold ? o.lockerCodeOut : null, codeAfterPayment: Boolean(o.lockerNumberOut && hold) } : null,
    canCancel: o.status === 'pickup_requested' && o.paidAmount === 0 && (pickupStarts == null || pickupStarts - now.getTime() >= hours(s.customerCancelCutoffHours)),
    canBookDelivery: ['picked_up', 'received', 'in_process', 'ready'].includes(o.status) && o.channel === 'delivery' && s.customerPicksDeliverySlot && !o.stops.some((x) => x.kind === 'delivery' && OPEN_STOP.includes(x.status)),
    photos: o.photos.map((p) => ({ photoId: p.id, kind: p.kind, at: p.at.toISOString(), url: `/api/files/order-photo/${p.id}` })),
  }
}

/**
 * S5: an order by its tracking link, or by ticket number and the last four
 * digits of the phone on the order. Ten wrong tries on a ticket in fifteen
 * minutes lock that way in (the link still works).
 */
export async function trackOrder(prisma: PrismaClient, input: { token?: string | null; ticketNumber?: string | null; phoneLast4?: string | null }) {
  const db = guarded(prisma)
  const token = cleanText(input.token, 200)
  const ticket = cleanText(input.ticketNumber, 20).split('-')[0].replace(/\D/g, '')
  const last4 = cleanText(input.phoneLast4, 8).replace(/\D/g, '')
  if (token) {
    if (token.length < 20) throw new CommandError('That link is not valid.')
  } else {
    if (!ticket || last4.length !== 4) throw new CommandError('Enter the ticket number and the last four digits of your phone.')
    const tries = await db.auditEvent.count({ where: { action: 'track_failed', subjectId: ticket, createdAt: { gt: new Date(Date.now() - 900_000) } } })
    if (tries >= GUEST_LIMIT) throw new CommandError('Too many tries. Use the link in your message, or call us.')
  }
  const [row, s, cards] = await Promise.all([
    db.order.findFirst({ where: token ? { publicToken: token } : { ticketNumber: ticket, customer: { phoneLast4: last4 } }, select: VIEW }),
    getSettings(db), cardsOn(db),
  ])
  if (!row) {
    if (!token) await db.auditEvent.create({ data: { action: 'track_failed', subjectKind: 'Order', subjectId: ticket } })
    throw new CommandError(token ? 'That link is not valid.' : 'We could not find that order. Check the ticket number and the last four digits of the phone.')
  }
  return { order: orderView(row, s, cards), customerFirstName: row.customer.firstName, trackPath: `/track/${row.publicToken}`, acceptedTenders: s.acceptedTenders }
}

// ── Booking without an account ──────────────────────────────────────────────

export type GuestInput = PickupInput & { firstName?: string | null; lastName?: string | null; phone?: string | null; email?: string | null; address: AddressInput; smsConsent?: boolean | null }

/**
 * S3 without signing in: finds the customer by phone (or email) or makes one,
 * saves the address, books the pickup. Returns the tracking link; a guest pays
 * when the order is ready (a card is added from the account or the pay page).
 */
export async function startGuestPickup(prisma: PrismaClient, input: GuestInput) {
  const key = requireKey(input.idempotencyKey)
  const db = guarded(prisma)
  const s = await getSettings(db)
  const firstName = cleanText(input.firstName, 80), lastName = cleanText(input.lastName, 80)
  const phone = normalisePhone(input.phone, s.countryCode), email = cleanEmail(input.email)
  if (!firstName && !lastName) throw new CommandError('Enter your name.')
  if (!phone || phone.replace(/\D/g, '').length < 7) throw new CommandError('Enter a mobile number we can reach you on.')
  if (!input.address?.address1 || !input.address?.postalCode) throw new CommandError('Enter the address to collect from.')
  if (!(await routeForPostalCode(db, input.address.postalCode))) throw new CommandError(`We do not collect at ${cleanText(input.address.postalCode, 12)} yet. You are welcome at the counter.`)
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    const prior = await bookedByKey(tx, key)
    if (prior) return prior
    const found = await findByContact(tx, phone, '')
    // The box on the form: texts only if it was ticked, with where and when, and the words shown. A visitor cannot switch on texts for someone else's record that already exists.
    const consent = (input.smsConsent ? smsConsentData(s, true, 'pickup_form') : {}) as Prisma.CustomerUncheckedCreateInput
    const customerId = found?.id ?? (await tx.customer.create({ data: { ...consent, firstName, lastName, phone, phoneLast4: phone.replace(/\D/g, '').slice(-4), email, publicToken: newToken(), homeLocationId: (await tx.location.findFirst({ where: { isActive: true }, orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id ?? null }, select: { id: true } })).id
    // A visitor adding an address to someone else's record cannot change what the record already holds: a matching address is reused.
    const same = await tx.customerAddress.findFirst({ where: { customerId, address1: cleanText(input.address.address1, 200), postalCode: cleanText(input.address.postalCode, 12).toUpperCase().replace(/\s+/g, ' ') }, select: { id: true } })
    const address = same ? { addressId: same.id } : { address: { ...input.address, id: undefined, isDefault: false } }
    return bookPickup(tx, s, customerId, { ...input, ...address, customerId, idempotencyKey: key }, { actor: { id: null, kind: 'customer' }, byStaff: false, requireCard: false }, outbox)
  })
  await flush(prisma, outbox, s)
  return { ...result, cardNeeded: false }
}

// ── Sign-up from a link ─────────────────────────────────────────────────────

export type CreateLogin = (data: { name: string; email: string; password: string }) => Promise<{ id: string }>

/**
 * S15: a customer claims the record a message link points to by choosing a
 * password. The token is the tracking token of one of their orders or the
 * customer token; the login is made through Keystone so the password is
 * hashed, and gets the customer role. Then they sign in with
 * `authenticateUserWithPassword`.
 */
export async function claimCustomerAccount(prisma: PrismaClient, input: { token: string; password: string; email?: string | null }, createLogin: CreateLogin, loginExists: (email: string) => Promise<boolean>) {
  const db = guarded(prisma)
  const token = cleanText(input.token, 200)
  if (token.length < 20) throw new CommandError('That link is not valid.')
  const password = String(input.password ?? '')
  if (password.length < 8 || password.length > 200) throw new CommandError('Choose a password of at least 8 characters.')
  const customer = (await db.customer.findFirst({ where: { OR: [{ publicToken: token }, { orders: { some: { publicToken: token } } }], mergedIntoId: null, isActive: true } }))
  if (!customer) throw new CommandError('That link is not valid.')
  if (customer.userId) throw new CommandError('This account already has a login. Sign in instead.')
  const email = cleanEmail(input.email) || customer.email
  if (!email) throw new CommandError('Enter your email: it is your login.')
  if (await loginExists(email)) throw new CommandError('That email already has a login. Sign in instead.')
  const user = await createLogin({ name: `${customer.firstName} ${customer.lastName}`.trim() || email, email, password })
  const linked = await db.customer.updateMany({ where: { id: customer.id, userId: null }, data: { userId: user.id, ...(customer.email ? {} : { email }) } })
  if (!linked.count) throw new CommandError('This account already has a login. Sign in instead.')
  return { claimed: true, email, customerId: customer.id }
}

/** A message link leaves out one date of a repeat pickup. The token is the repeat pickup's own. */
export async function skipRecurringPickup(prisma: PrismaClient, input: { token: string; date: string }) {
  const token = cleanText(input.token, 200)
  if (token.length < 20) throw new CommandError('That link is not valid.')
  const settings = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    const r = await tx.recurringPickup.findUnique({ where: { publicToken: token }, select: { id: true, customerId: true } })
    if (!r) throw new CommandError('That link is not valid.')
    await locks.customer(tx, r.customerId)
    return skipRecurringDate(tx, settings, r.id, input.date, asCustomer(r.customerId))
  })
}

// ── The signed-in customer ──────────────────────────────────────────────────

const mine = async (prisma: PrismaClient, session: Session | undefined) => {
  const { customer } = await cardCustomer(guarded(prisma), session)
  return customer
}

const profileOf = (c: Awaited<ReturnType<typeof mine>>) => ({ autoChargeScope: c.autoChargeScope, autoChargeConsentAt: c.autoChargeConsentAt?.toISOString() ?? null, smsConsentAt: c.smsConsentAt?.toISOString() ?? null, customerId: c.id, firstName: c.firstName, lastName: c.lastName, phone: c.phone, email: c.email, smsOptIn: c.smsOptIn, emailOptIn: c.emailOptIn, marketingOptIn: c.marketingOptIn, creditBalanceAmount: c.creditBalanceAmount, preferences: c.preferences ?? {} })

export async function myProfile(prisma: PrismaClient, session: Session | undefined) {
  const db = guarded(prisma)
  const customer = await mine(prisma, session)
  const [addresses, cards, recurring, s, cardsAvailable] = await Promise.all([
    db.customerAddress.findMany({ where: { customerId: customer.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], take: 10 }),
    db.savedCard.findMany({ where: { customerId: customer.id, status: 'active' }, orderBy: { createdAt: 'desc' }, take: 5, select: { id: true, brand: true, last4: true, expMonth: true, expYear: true, isDefault: true } }),
    recurringOf(db, customer.id), getSettings(db), cardsOn(db),
  ])
  return { ...profileOf(customer), addresses, cards, recurring: recurringCard(recurring), cardPayments: cardsAvailable, requireCardForPickup: s.requireCardForPickup && cardsAvailable }
}

export async function updateMyProfile(prisma: PrismaClient, session: Session | undefined, input: { firstName?: string | null; lastName?: string | null; phone?: string | null; email?: string | null; smsOptIn?: boolean | null; emailOptIn?: boolean | null; marketingOptIn?: boolean | null }) {
  const db = guarded(prisma)
  const c = await mine(prisma, session)
  const s = await getSettings(db)
  const firstName = input.firstName == null ? c.firstName : cleanText(input.firstName, 80), lastName = input.lastName == null ? c.lastName : cleanText(input.lastName, 80)
  const phone = input.phone == null ? c.phone : normalisePhone(input.phone, s.countryCode), email = input.email == null ? c.email : cleanEmail(input.email)
  if (!firstName && !lastName) throw new CommandError('Enter your name.')
  if (!phone && !email) throw new CommandError('Keep a mobile number or an email.')
  if (phone && phone.replace(/\D/g, '').length < 7) throw new CommandError('Enter a full phone number.')
  if (phone !== c.phone) { const clash = await findByContact(db, phone, '', c.id); if (clash) throw new CommandError('That number already belongs to another customer. Call us to merge the two.') }
  const saved = await db.customer.update({ where: { id: c.id }, data: { firstName, lastName, phone, phoneLast4: phone.replace(/\D/g, '').slice(-4), email, ...(input.smsOptIn != null ? smsConsentData(s, Boolean(input.smsOptIn), 'account', c) : {}), ...(input.emailOptIn != null ? { emailOptIn: Boolean(input.emailOptIn) } : {}), ...(input.marketingOptIn != null ? { marketingOptIn: Boolean(input.marketingOptIn) } : {}) } })
  return profileOf(saved)
}

export async function myAddresses(prisma: PrismaClient, session: Session | undefined) {
  const c = await mine(prisma, session)
  const addresses = await guarded(prisma).customerAddress.findMany({ where: { customerId: c.id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], take: 10 })
  return { addresses }
}

export async function saveMyAddress(prisma: PrismaClient, session: Session | undefined, input: AddressInput) {
  const c = await mine(prisma, session)
  const address = await transaction(prisma, async (tx) => { await locks.customer(tx, c.id); return writeAddress(tx, c.id, input) })
  return { address, servedByRoute: Boolean(await routeForPostalCode(guarded(prisma), address.postalCode)) }
}

export async function removeMyAddress(prisma: PrismaClient, session: Session | undefined, input: { addressId: string }) {
  const c = await mine(prisma, session)
  return transaction(prisma, async (tx) => {
    await locks.customer(tx, c.id)
    const a = await tx.customerAddress.findFirst({ where: { id: cleanText(input.addressId, 64), customerId: c.id } })
    if (!a) throw new CommandError('That address was not found.')
    if (await tx.recurringPickup.count({ where: { addressId: a.id, status: { not: 'ended' } } })) throw new CommandError('Your repeat pickup uses this address. Change that first.')
    // Past stops keep their own copy of the address, so deleting it changes no record.
    await tx.customerAddress.delete({ where: { id: a.id } })
    if (a.isDefault) { const next = await tx.customerAddress.findFirst({ where: { customerId: c.id }, orderBy: { createdAt: 'asc' }, select: { id: true } }); if (next) await tx.customerAddress.update({ where: { id: next.id }, data: { isDefault: true } }) }
    return { addressId: a.id, removed: true }
  })
}

/** S10: the choices the shop offers and what this customer picked. */
export async function myPreferences(prisma: PrismaClient, session: Session | undefined) {
  const c = await mine(prisma, session)
  const options = await guarded(prisma).preferenceOption.findMany({ where: { isActive: true }, orderBy: [{ group: 'asc' }, { sortOrder: 'asc' }], take: 200, select: { id: true, group: true, label: true, isDefault: true } })
  const groups = [...new Set(options.map((o) => o.group))].map((group) => ({ group, options: options.filter((o) => o.group === group).map((o) => ({ label: o.label, isDefault: o.isDefault })) }))
  return { groups, chosen: c.preferences ?? {} }
}

export async function saveMyPreferences(prisma: PrismaClient, session: Session | undefined, input: { preferences: Record<string, string> }) {
  const c = await mine(prisma, session)
  const db = guarded(prisma)
  const clean = cleanPreferences(input.preferences)
  const options = await db.preferenceOption.findMany({ where: { isActive: true }, select: { group: true, label: true }, take: 500 })
  for (const [group, label] of Object.entries(clean)) if (!options.some((o) => o.group === group && o.label === label)) throw new CommandError(`"${label}" is not one of the choices for ${say(group)}.`)
  await db.customer.update({ where: { id: c.id }, data: { preferences: clean } })
  return { preferences: clean }
}

const FILTERS: Record<string, Prisma.OrderWhereInput> = {
  open: { status: { notIn: ['completed', 'cancelled', 'disposed'] } },
  ready: { status: { in: ['ready', 'unclaimed'] } },
  past: { status: { in: ['completed', 'cancelled', 'disposed'] } },
  all: {},
}

/** S7, S8: the list, and the account home facts (upcoming stops, what is owed, credit). */
export async function myOrders(prisma: PrismaClient, session: Session | undefined, input: { filter?: string | null; skip?: number | null; take?: number | null }) {
  const db = guarded(prisma)
  const c = await mine(prisma, session)
  const filter = FILTERS[cleanText(input.filter, 10)] ? cleanText(input.filter, 10) : 'all'
  const where: Prisma.OrderWhereInput = { customerId: c.id, ...FILTERS[filter] }
  const take = Math.min(Math.max(Number(input.take) || 20, 1), 50), skip = Math.max(Number(input.skip) || 0, 0)
  const [rows, total, upcoming, due] = await Promise.all([
    db.order.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take, select: { id: true, ticketNumber: true, status: true, channel: true, paymentStatus: true, pieceCount: true, bagsIn: true, needsDetail: true, totalAmount: true, balanceAmount: true, promisedAt: true, readyAt: true, completedAt: true, createdAt: true, postedToAccountAt: true, rackLabel: false, publicToken: true } }),
    db.order.count({ where }),
    db.deliveryStop.findMany({ where: { customerId: c.id, status: { in: ['scheduled', 'assigned', 'en_route'] } }, orderBy: [{ date: 'asc' }, { windowStart: 'asc' }], take: 10, select: { id: true, orderId: true, kind: true, status: true, date: true, windowStart: true, windowEnd: true, address1: true, order: { select: { ticketNumber: true } } } }),
    db.order.aggregate({ where: { customerId: c.id, status: { in: ['ready', 'unclaimed'] }, balanceAmount: { gt: 0 }, postedToAccountAt: null, needsDetail: false }, _sum: { balanceAmount: true }, _count: { _all: true } }),
  ])
  return {
    filter, total, skip, take, creditBalanceAmount: c.creditBalanceAmount, dueAmount: due._sum.balanceAmount ?? 0, dueOrders: due._count._all,
    orders: rows.map(({ publicToken, ...o }) => ({ ...o, orderId: o.id, id: undefined, trackPath: `/track/${publicToken}` })),
    upcomingStops: upcoming.map((x) => ({ stopId: x.id, orderId: x.orderId, ticketNumber: x.order.ticketNumber, kind: x.kind, status: x.status, date: dateToDay(x.date), windowStart: x.windowStart, windowEnd: x.windowEnd, address1: x.address1 })),
  }
}

/** S8: one of the customer's own orders, as the track page shows it. */
export async function myOrder(prisma: PrismaClient, session: Session | undefined, input: { id: string }) {
  const db = guarded(prisma)
  const c = await mine(prisma, session)
  const [row, s, cards] = await Promise.all([db.order.findFirst({ where: { id: cleanText(input.id, 64), customerId: c.id }, select: VIEW }), getSettings(db), cardsOn(db)])
  if (!row) throw new CommandError('That order was not found.')
  return { order: orderView(row, s, cards), trackPath: `/track/${row.publicToken}` }
}

const NO_CUSTOMER_ID = (i: PickupInput): PickupInput => ({ ...i, customerId: null })

/** S3, signed in: book a pickup. A saved card is needed when the store asks for one and takes cards. */
export async function requestPickup(prisma: PrismaClient, session: Session | undefined, input: PickupInput) {
  const c = await mine(prisma, session)
  const key = requireKey(input.idempotencyKey)
  const db = guarded(prisma)
  const [s, cards] = await Promise.all([getSettings(db), cardsOn(db)])
  if (input.lockerSiteId) throw new CommandError('To leave a bag in a locker, use the locker page.')
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    const prior = await bookedByKey(tx, key)
    if (prior) { await assertOwn(tx, prior.orderId, c.id); return prior }
    return bookPickup(tx, s, c.id, { ...NO_CUSTOMER_ID(input), idempotencyKey: key }, { actor: asCustomer(c.id), byStaff: false, requireCard: s.requireCardForPickup && cards }, outbox)
  })
  await flush(prisma, outbox, s)
  return result
}

async function assertOwn(db: Db, orderId: string, customerId: string) {
  if (!(await db.order.count({ where: { id: orderId, customerId } }))) throw new CommandError('That request key was used for another order.')
}

/** S4: leave a bag in a locker and tell us which. */
export async function placeLockerOrder(prisma: PrismaClient, session: Session | undefined, input: { lockerSiteId: string; lockerNumber?: string | null; servicesRequested?: string[] | null; bagCount?: number | null; isExpress?: boolean | null; customerNote?: string | null; idempotencyKey: string }) {
  const c = await mine(prisma, session)
  const key = requireKey(input.idempotencyKey)
  const s = await getSettings(guarded(prisma))
  if (!input.lockerSiteId) throw new CommandError('Choose a locker site.')
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    const prior = await bookedByKey(tx, key)
    if (prior) { await assertOwn(tx, prior.orderId, c.id); return prior }
    return bookPickup(tx, s, c.id, { lockerSiteId: input.lockerSiteId, lockerNumber: input.lockerNumber, servicesRequested: input.servicesRequested, bagCount: input.bagCount, isExpress: input.isExpress, customerNote: input.customerNote, idempotencyKey: key }, { actor: asCustomer(c.id), byStaff: false, requireCard: false }, outbox)
  })
  await flush(prisma, outbox, s)
  return result
}

async function ownLockedOrder(tx: Db, customerId: string, orderId: string) {
  const id = cleanText(orderId, 64)
  await locks.order(tx as never, id)
  const order = await tx.order.findFirst({ where: { id, customerId } })
  if (!order) throw new CommandError('That order was not found.')
  return order
}

/** S5: the customer picks the delivery window for an order (when the store lets them). */
export async function scheduleMyDelivery(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; slotId: string; date: string; addressId?: string | null }) {
  const c = await mine(prisma, session)
  const s = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const order = await ownLockedOrder(tx, c.id, input.orderId)
    if (order.channel !== 'delivery') throw new CommandError('This order is collected from a locker.')
    return stopCard(await bookDelivery(tx, s, order, { slotId: input.slotId, date: input.date, addressId: input.addressId }, { actor: asCustomer(c.id), byStaff: false }, outbox))
  })
  await flush(prisma, outbox, s)
  return result
}

export async function rescheduleMyStop(prisma: PrismaClient, session: Session | undefined, input: { stopId: string; slotId: string; date: string }) {
  const c = await mine(prisma, session)
  const s = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    const seen = await tx.deliveryStop.findFirst({ where: { id: cleanText(input.stopId, 64), customerId: c.id }, select: { orderId: true } })
    if (!seen) throw new CommandError('That stop was not found.')
    const order = await ownLockedOrder(tx, c.id, seen.orderId)
    const stop = await tx.deliveryStop.findUniqueOrThrow({ where: { id: cleanText(input.stopId, 64) } })
    return { stop: stopCard(await moveStop(tx, s, stop, order, input, { actor: asCustomer(c.id), byStaff: false }, outbox)), replacedStopId: stop.id }
  })
  await flush(prisma, outbox, s)
  return result
}

/** Cancels an order that has not been collected, before the cutoff. */
export async function cancelMyOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId: string; reason?: string | null }) {
  const c = await mine(prisma, session)
  const s = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    const order = await ownLockedOrder(tx, c.id, input.orderId)
    const stop = await tx.deliveryStop.findFirst({ where: { orderId: order.id, kind: 'pickup', status: { in: ['scheduled', 'assigned'] } } })
    if (stop?.windowStart && businessWallTime(dateToDay(stop.date)!, minutesOf(stop.windowStart), s.timezone).getTime() - Date.now() < s.customerCancelCutoffHours * 3_600_000) throw new CommandError('It is too close to the pickup to cancel online. Please call us.')
    await cancelUncollected(tx, order, asCustomer(c.id), cleanText(input.reason, 200) || 'Cancelled by the customer')
    return { orderId: order.id, status: 'cancelled' }
  })
}

/** S7 "Same as last time": a new pickup with the last order's address, services, note and window. */
export async function repeatMyOrder(prisma: PrismaClient, session: Session | undefined, input: { orderId?: string | null; slotId?: string | null; date?: string | null; idempotencyKey: string }) {
  const db = guarded(prisma)
  const c = await mine(prisma, session)
  const key = requireKey(input.idempotencyKey)
  const last = await db.order.findFirst({ where: { customerId: c.id, ...(input.orderId ? { id: cleanText(input.orderId, 64) } : { channel: { in: ['delivery', 'locker'] } }), status: { not: 'cancelled' } }, orderBy: { createdAt: 'desc' }, select: { id: true, channel: true, lockerSiteId: true, servicesRequested: true, customerNote: true, bagsIn: true, isExpress: true, stops: { where: { kind: 'pickup' }, orderBy: { createdAt: 'asc' }, take: 1, select: { slotId: true, postalCode: true, address1: true } } } })
  if (!last) throw new CommandError('There is no earlier order to repeat. Book a pickup instead.')
  const base: PickupInput = { servicesRequested: (last.servicesRequested ?? []) as string[], customerNote: last.customerNote, bagCount: last.bagsIn || 1, isExpress: last.isExpress, idempotencyKey: key }
  if (last.channel === 'locker' && last.lockerSiteId) return placeLockerOrder(prisma, session, { ...base, lockerSiteId: last.lockerSiteId, idempotencyKey: key })
  const was = last.stops[0]
  const address = was ? await db.customerAddress.findFirst({ where: { customerId: c.id, address1: was.address1, postalCode: was.postalCode }, select: { id: true } }) : null
  let slotId = cleanText(input.slotId, 64), date = input.date ? dayKey(input.date) : ''
  if (!slotId || !date) {
    const open = await availableSlots(prisma, session, { postalCode: was?.postalCode, kind: 'pickup', days: 14 })
    const days = open.days
    const pick = days.flatMap((d) => d.slots.filter((x) => !x.full).map((x) => ({ slotId: x.slotId, date: d.date }))).sort((a, b) => Number(b.slotId === was?.slotId) - Number(a.slotId === was?.slotId))[0]
    if (!pick) throw new CommandError('There is no open pickup window in the next two weeks. Please call us.')
    slotId = pick.slotId; date = pick.date
  }
  return requestPickup(prisma, session, { ...base, addressId: address?.id ?? null, slotId, date })
}

// ── Repeat pickup (S9) ──────────────────────────────────────────────────────

export async function myRecurringPickup(prisma: PrismaClient, session: Session | undefined) {
  const c = await mine(prisma, session)
  return { recurring: recurringCard(await recurringOf(guarded(prisma), c.id)) }
}

export async function saveMyRecurringPickup(prisma: PrismaClient, session: Session | undefined, input: RecurringInput) {
  const c = await mine(prisma, session)
  const s = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => { await locks.customer(tx, c.id); return writeRecurring(tx, s, c, { ...input, customerId: c.id }) })
}

export async function pauseMyRecurringPickup(prisma: PrismaClient, session: Session | undefined, input: { paused?: boolean | null }) {
  const c = await mine(prisma, session)
  const s = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    await locks.customer(tx, c.id)
    const r = await recurringOf(tx, c.id)
    if (!r) throw new CommandError('You have no repeat pickup yet.')
    if (input.paused === false) return writeRecurring(tx, s, c, { status: 'active', startDate: addDays(businessDay(s), 1) })
    await tx.recurringPickup.update({ where: { id: r.id }, data: { status: 'paused' } })
    return recurringCard({ ...r, status: 'paused' })!
  })
}

/** S9 "skip one" when signed in. */
export async function skipMyRecurringPickup(prisma: PrismaClient, session: Session | undefined, input: { date: string }) {
  const c = await mine(prisma, session)
  const s = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    await locks.customer(tx, c.id)
    const r = await recurringOf(tx, c.id)
    if (!r) throw new CommandError('You have no repeat pickup yet.')
    return skipRecurringDate(tx, s, r.id, input.date, asCustomer(c.id))
  })
}
