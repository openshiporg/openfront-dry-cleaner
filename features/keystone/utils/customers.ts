import type { Prisma, PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { normalisePhone } from '../models/people'
import { CommandError, audit, cleanEmail, cleanText, getSettings, guarded, locks, newToken, requireStaff, transaction, wholeNumber, type Db } from './business'
import { requireApproval } from './approvals'
import { smsConsentData } from './consent'

const CUSTOMER_CARD = {
  id: true, firstName: true, lastName: true, phone: true, email: true, alertNote: true, notes: true, preferences: true, creditBalanceAmount: true, orderCount: true,
  lifetimeSpendAmount: true, lastOrderAt: true, standingDiscountBps: true, taxExempt: true, taxExemptNote: true, smsOptIn: true, smsConsentAt: true, smsConsentSource: true, autoChargeScope: true, autoChargeConsentAt: true, emailOptIn: true, marketingOptIn: true, isActive: true,
  priceList: { select: { id: true, name: true } }, businessAccount: { select: { id: true, name: true, accountNumber: true, status: true, requireReference: true, referenceLabel: true } },
  homeLocation: { select: { id: true, name: true } }, route: { select: { id: true, name: true } }, userId: true,
} satisfies Prisma.CustomerSelect

type Card = Prisma.CustomerGetPayload<{ select: typeof CUSTOMER_CARD }>
export const customerCard = ({ userId, ...c }: Card) => ({ ...c, name: `${c.firstName} ${c.lastName}`.trim(), hasOnlineAccount: Boolean(userId) })

/** Counter search: phone digits (any part), name, email, or last four digits. */
export async function findCustomers(prisma: PrismaClient, session: Session | undefined, input: { query?: string | null; limit?: number | null }) {
  requireStaff(session, 'canManageOrders', 'canManageCustomers', 'canTakePayments', 'canManageDelivery', 'canManageIssues')
  const db = guarded(prisma)
  const query = cleanText(input.query, 80)
  const take = Math.min(Math.max(Number(input.limit) || 20, 1), 50)
  const digits = query.replace(/\D/g, '')
  const words = query.split(/\s+/).filter(Boolean).slice(0, 3)
  const or: Prisma.CustomerWhereInput[] = []
  if (digits.length === 4) or.push({ phoneLast4: digits })
  if (digits.length >= 3) or.push({ phone: { contains: digits } })
  if (query.includes('@')) or.push({ email: { contains: query.toLowerCase() } })
  if (words.length && !/^\+?[\d\s().-]+$/.test(query)) {
    or.push({ AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: 'insensitive' as const } }, { lastName: { contains: w, mode: 'insensitive' as const } }] })) })
  }
  const rows = await db.customer.findMany({ where: { isActive: true, mergedIntoId: null, ...(query ? { OR: or.length ? or : [{ id: '' }] } : {}) }, select: CUSTOMER_CARD, orderBy: [{ lastOrderAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }], take })
  return { customers: rows.map(customerCard) }
}

export type CustomerInput = {
  id?: string | null; firstName?: string | null; lastName?: string | null; phone?: string | null; email?: string | null; notes?: string | null; alertNote?: string | null
  preferences?: Record<string, unknown> | null; smsOptIn?: boolean | null; emailOptIn?: boolean | null; marketingOptIn?: boolean | null
  priceListId?: string | null; standingDiscountBps?: number | null; taxExempt?: boolean | null; taxExemptNote?: string | null; businessAccountId?: string | null; homeLocationId?: string | null
  address?: AddressInput | null
}
export type AddressInput = { id?: string | null; label?: string | null; address1?: string | null; address2?: string | null; city?: string | null; region?: string | null; postalCode?: string | null; instructions?: string | null; leaveAtDoorOk?: boolean | null; isDefault?: boolean | null }

export function cleanPreferences(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
      const key = cleanText(k, 40), val = cleanText(v, 120)
      if (key && val) out[key] = val
    }
  }
  return out
}

/** Finds the customer a phone number or email already belongs to (a phone is one person: dossier D5). */
export async function findByContact(db: Db, phone: string, email: string, exceptId?: string) {
  if (!phone && !email) return null
  return db.customer.findFirst({ where: { mergedIntoId: null, ...(exceptId ? { id: { not: exceptId } } : {}), ...(phone ? { phone } : { email }) }, select: { id: true, firstName: true, lastName: true } })
}

/** Create or edit a customer at the counter. Terms (price list, discount, tax exemption, account) need the customers permission. */
export async function saveCustomer(prisma: PrismaClient, session: Session | undefined, input: CustomerInput) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageCustomers')
  const canSetTerms = requireFlag(session, 'canManageCustomers')
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const id = cleanText(input.id, 64) || null
  const existing = id ? await db.customer.findUnique({ where: { id } }) : null
  if (id && !existing) throw new CommandError('That customer was not found.')
  const firstName = input.firstName == null && existing ? existing.firstName : cleanText(input.firstName, 80)
  const lastName = input.lastName == null && existing ? existing.lastName : cleanText(input.lastName, 80)
  const phone = input.phone == null && existing ? existing.phone : normalisePhone(input.phone, settings.countryCode)
  const email = input.email == null && existing ? existing.email : cleanEmail(input.email)
  if (!firstName && !lastName) throw new CommandError('Enter the customer\'s name.')
  if (!phone && !email) throw new CommandError('Enter a mobile number or an email.')
  if (phone && phone.replace(/\D/g, '').length < 7) throw new CommandError('Enter a full phone number.')
  const clash = await findByContact(db, phone, phone ? '' : email, id ?? undefined)
  if (clash) throw new CommandError(`${phone ? 'That number' : 'That email'} already belongs to ${`${clash.firstName} ${clash.lastName}`.trim()}.`)

  const data: Prisma.CustomerUncheckedUpdateInput = {
    firstName, lastName, phone, phoneLast4: phone.replace(/\D/g, '').slice(-4), email,
    ...(input.notes != null ? { notes: cleanText(input.notes, 4000) } : {}),
    ...(input.alertNote != null ? { alertNote: cleanText(input.alertNote, 300) } : {}),
    ...(input.preferences != null ? { preferences: cleanPreferences(input.preferences) } : {}),
    ...(input.smsOptIn != null ? smsConsentData(settings, Boolean(input.smsOptIn), 'counter', existing) : {}),
    ...(input.emailOptIn != null ? { emailOptIn: Boolean(input.emailOptIn) } : {}),
    ...(input.marketingOptIn != null ? { marketingOptIn: Boolean(input.marketingOptIn) } : {}),
    ...(input.homeLocationId !== undefined ? { homeLocationId: input.homeLocationId || null } : {}),
  }
  const terms = ['priceListId', 'standingDiscountBps', 'taxExempt', 'taxExemptNote', 'businessAccountId'] as const
  if (terms.some((k) => input[k] !== undefined && input[k] !== null) || input.priceListId === null || input.businessAccountId === null) {
    if (!canSetTerms) throw new CommandError('Your role cannot change a customer\'s price list, discount, tax status or account.')
    if (input.priceListId !== undefined) data.priceListId = input.priceListId || null
    if (input.businessAccountId !== undefined) data.businessAccountId = input.businessAccountId || null
    if (input.standingDiscountBps != null) data.standingDiscountBps = wholeNumber(input.standingDiscountBps, 'Discount', 0, 10_000)
    if (input.taxExempt != null) data.taxExempt = Boolean(input.taxExempt)
    if (input.taxExemptNote != null) data.taxExemptNote = cleanText(input.taxExemptNote, 300)
  }
  const saved = await transaction(prisma, async (tx) => {
    const row = existing
      ? await tx.customer.update({ where: { id: existing.id }, data, select: { id: true } })
      : await tx.customer.create({ data: { ...(data as Prisma.CustomerUncheckedCreateInput), publicToken: newToken(), homeLocationId: (data.homeLocationId as string | null | undefined) ?? session?.data.defaultLocation?.id ?? null }, select: { id: true } })
    if (existing && canSetTerms && terms.some((k) => input[k] !== undefined)) {
      await audit(tx, { actorId: actor.userId, action: 'customer_terms', subjectKind: 'Customer', subjectId: row.id, before: { priceListId: existing.priceListId, standingDiscountBps: existing.standingDiscountBps, taxExempt: existing.taxExempt, businessAccountId: existing.businessAccountId }, after: { priceListId: data.priceListId, standingDiscountBps: data.standingDiscountBps, taxExempt: data.taxExempt, businessAccountId: data.businessAccountId } })
    }
    if (input.address) await writeAddress(tx, row.id, input.address)
    return row
  })
  return { customer: customerCard(await db.customer.findUniqueOrThrow({ where: { id: saved.id }, select: CUSTOMER_CARD })), created: !existing }
}

const requireFlag = (session: Session | undefined, flag: 'canManageCustomers') => Boolean(session?.data.role?.[flag])

export async function writeAddress(tx: Db, customerId: string, input: AddressInput) {
  const address1 = cleanText(input.address1, 200)
  const postalCode = cleanText(input.postalCode, 12).toUpperCase().replace(/\s+/g, ' ')
  if (!address1 || !postalCode) throw new CommandError('Enter the street address and postal code.')
  const data = { label: cleanText(input.label, 40), address1, address2: cleanText(input.address2, 200), city: cleanText(input.city, 80), region: cleanText(input.region, 80), postalCode, instructions: cleanText(input.instructions, 500), leaveAtDoorOk: Boolean(input.leaveAtDoorOk) }
  const count = await tx.customerAddress.count({ where: { customerId } })
  const isDefault = input.isDefault === true || count === 0
  if (isDefault) await tx.customerAddress.updateMany({ where: { customerId, isDefault: true }, data: { isDefault: false } })
  if (input.id) {
    const own = await tx.customerAddress.findFirst({ where: { id: input.id, customerId }, select: { id: true, isDefault: true } })
    if (!own) throw new CommandError('That address was not found.')
    return tx.customerAddress.update({ where: { id: own.id }, data: { ...data, isDefault: isDefault || (own.isDefault && input.isDefault !== false) } })
  }
  if (count >= 10) throw new CommandError('A customer can have at most 10 addresses.')
  return tx.customerAddress.create({ data: { ...data, customerId, isDefault } })
}

/** The customer page (P7): the card plus addresses, saved cards, recent orders and the credit ledger. */
export async function customerDetail(prisma: PrismaClient, session: Session | undefined, input: { id: string }) {
  requireStaff(session, 'canManageOrders', 'canManageCustomers', 'canTakePayments', 'canManageDelivery', 'canManageIssues')
  const db = guarded(prisma)
  const id = cleanText(input.id, 64)
  // Independent reads, sent together: the time of one round trip, not six.
  const [customer, addresses, cards, orders, credit, issues] = await Promise.all([
    db.customer.findUnique({ where: { id }, select: CUSTOMER_CARD }),
    db.customerAddress.findMany({ where: { customerId: id }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }], take: 10 }),
    db.savedCard.findMany({ where: { customerId: id, status: 'active' }, select: { id: true, brand: true, last4: true, expMonth: true, expYear: true, isDefault: true }, take: 5 }),
    db.order.findMany({ where: { customerId: id }, select: { id: true, ticketNumber: true, status: true, paymentStatus: true, channel: true, pieceCount: true, totalAmount: true, balanceAmount: true, rackLabel: true, promisedAt: true, readyAt: true, completedAt: true, createdAt: true, needsDetail: true, hasOpenIssue: true }, orderBy: { createdAt: 'desc' }, take: 50 }),
    db.creditEntry.findMany({ where: { customerId: id }, select: { id: true, amount: true, kind: true, note: true, balanceAfterAmount: true, createdAt: true, orderId: true }, orderBy: { createdAt: 'desc' }, take: 50 }),
    db.orderIssue.findMany({ where: { order: { customerId: id } }, select: { id: true, kind: true, status: true, description: true, createdAt: true, order: { select: { id: true, ticketNumber: true } } }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ])
  if (!customer) throw new CommandError('That customer was not found.')
  return { customer: customerCard(customer), addresses: addresses.map(({ customerId: _c, ...a }) => a), cards, orders, credit, issues }
}

/**
 * Merge a duplicate into the customer that stays (manager). Orders, addresses,
 * cards, credit, stops, payments, claims and messages move; the duplicate is
 * kept, inactive, pointing at the survivor.
 */
export async function mergeCustomers(prisma: PrismaClient, session: Session | undefined, input: { keepId: string; mergeId: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageCustomers', 'canManageOrders')
  const keepId = cleanText(input.keepId, 64), mergeId = cleanText(input.mergeId, 64)
  if (!keepId || !mergeId || keepId === mergeId) throw new CommandError('Choose two different customers.')
  await transaction(prisma, async (tx) => {
    for (const id of [keepId, mergeId].sort()) await locks.customer(tx, id)
    const [keep, dup] = await Promise.all([tx.customer.findUnique({ where: { id: keepId } }), tx.customer.findUnique({ where: { id: mergeId } })])
    if (!keep || !dup || keep.mergedIntoId || dup.mergedIntoId) throw new CommandError('One of those customers was not found.')
    if (dup.userId && keep.userId) throw new CommandError('Both customers have an online account. Keep the one the customer signs in with.')
    await requireApproval(tx, actor.session, input.approvalToken, { action: 'reassign_customer', subjectKind: 'Customer', subjectId: keepId, reason: `Merge ${mergeId}` })
    const where = { customerId: mergeId }, data = { customerId: keepId }
    await tx.order.updateMany({ where, data })
    await tx.customerAddress.updateMany({ where, data: { ...data, isDefault: false } })
    await tx.savedCard.updateMany({ where, data: { ...data, isDefault: false } })
    await tx.creditEntry.updateMany({ where, data })
    await tx.deliveryStop.updateMany({ where, data })
    await tx.payment.updateMany({ where, data })
    await tx.claim.updateMany({ where, data })
    await tx.recurringPickup.updateMany({ where, data })
    await tx.notificationLog.updateMany({ where, data })
    await tx.garmentLabel.updateMany({ where, data })
    await tx.customer.update({ where: { id: mergeId }, data: { isActive: false, mergedIntoId: keepId, phone: '', phoneLast4: '', email: '', userId: null, creditBalanceAmount: 0, publicToken: null } })
    await tx.customer.update({ where: { id: keepId }, data: {
      creditBalanceAmount: keep.creditBalanceAmount + dup.creditBalanceAmount, orderCount: keep.orderCount + dup.orderCount, lifetimeSpendAmount: keep.lifetimeSpendAmount + dup.lifetimeSpendAmount,
      lastOrderAt: [keep.lastOrderAt, dup.lastOrderAt].filter(Boolean).sort((a, b) => b!.getTime() - a!.getTime())[0] ?? null,
      phone: keep.phone || dup.phone, phoneLast4: keep.phoneLast4 || dup.phoneLast4, email: keep.email || dup.email, userId: keep.userId ?? dup.userId,
      notes: [keep.notes, dup.notes].filter(Boolean).join('\n'), alertNote: keep.alertNote || dup.alertNote, stripeCustomerId: keep.stripeCustomerId || dup.stripeCustomerId,
    } })
    await audit(tx, { actorId: actor.userId, action: 'customer_merge', subjectKind: 'Customer', subjectId: keepId, before: { mergeId, name: `${dup.firstName} ${dup.lastName}`.trim(), phone: dup.phone, email: dup.email } })
  })
  return { customerId: keepId }
}
