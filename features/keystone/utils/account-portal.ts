import type { PrismaClient } from '@prisma/client'

import type { Session } from '../access'
import { invoiceCard } from './accounts'
import { CommandError, businessDay, cleanText, getSettings, guarded, locks, requireKey, transaction } from './business'
import { cardCustomer } from './cards'
import { bookPickup, type PickupInput } from './delivery'
import { flush, type Outbox } from './notify'
import { openInvoiceCheckout } from './settlement'

/**
 * S14: the business portal. A signed-in customer whose profile belongs to a
 * business account (or who is a contact of one) sees that account, places
 * orders against it, and pays its invoices. What each person may do is on
 * their `AccountContact` row; a customer with no contact row may place orders
 * and read invoices but not pay them.
 */

async function access(prisma: PrismaClient, session: Session | undefined) {
  const db = guarded(prisma)
  const { customer, staff } = await cardCustomer(db, session)
  if (staff) throw new CommandError('Sign in as the customer to use the account page.')
  const contact = await db.accountContact.findFirst({ where: { userId: session!.itemId }, select: { accountId: true, canPlaceOrders: true, canViewInvoices: true, canPay: true } })
  const accountId = contact?.accountId ?? customer.businessAccountId
  if (!accountId) throw new CommandError('Your login is not linked to a business account.')
  const account = await db.businessAccount.findUnique({ where: { id: accountId } })
  if (!account) throw new CommandError('That account was not found.')
  return { db, customer, account, can: { place: contact?.canPlaceOrders ?? true, view: contact?.canViewInvoices ?? true, pay: contact?.canPay ?? false } }
}

export async function myAccount(prisma: PrismaClient, session: Session | undefined) {
  const { db, customer, account, can } = await access(prisma, session)
  const [settings, invoices, orders] = await Promise.all([
    getSettings(db),
    can.view ? db.invoice.findMany({ where: { businessAccountId: account.id, status: { not: 'draft' } }, orderBy: { createdAt: 'desc' }, take: 50 }) : [],
    db.order.findMany({ where: { businessAccountId: account.id }, select: { id: true, ticketNumber: true, status: true, accountReference: true, totalAmount: true, invoiceId: true, promisedAt: true, createdAt: true }, orderBy: { createdAt: 'desc' }, take: 30 }),
  ])
  const today = businessDay(settings)
  return {
    account: { accountId: account.id, accountNumber: account.accountNumber, name: account.name, status: account.status, termsDays: account.termsDays, billingCycle: account.billingCycle, requireReference: account.requireReference, referenceLabel: account.referenceLabel, balanceAmount: can.view ? account.balanceAmount : null, creditLimitAmount: account.creditLimitAmount },
    can, customerId: customer.id, currencyCode: settings.currencyCode,
    invoices: invoices.map((i) => invoiceCard(i, today)),
    orders: orders.map((o) => ({ orderId: o.id, ticketNumber: o.ticketNumber, status: o.status, accountReference: o.accountReference, totalAmount: o.totalAmount, invoiced: Boolean(o.invoiceId), promisedAt: o.promisedAt?.toISOString() ?? null })),
  }
}

/** A pickup booked against the account: the same booking as any pickup, with the account's reference on it. */
export async function placeAccountOrder(prisma: PrismaClient, session: Session | undefined, input: PickupInput & { accountReference?: string | null; idempotencyKey: string }) {
  const { customer, account, can } = await access(prisma, session)
  if (!can.place) throw new CommandError('You cannot place orders for this account.')
  if (account.status !== 'active') throw new CommandError('This account is not taking orders right now. Please call us.')
  const key = requireKey(input.idempotencyKey)
  const reference = cleanText(input.accountReference, 80)
  if (account.requireReference && !reference) throw new CommandError(`Enter the ${account.referenceLabel || 'reference'} for this order.`)
  const s = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, async (tx) => {
    await locks.key(tx, `order:${key}`)
    const prior = await tx.order.findUnique({ where: { idempotencyKey: key }, select: { id: true, customerId: true, ticketNumber: true, status: true, publicToken: true } })
    if (prior) {
      if (prior.customerId !== customer.id) throw new CommandError('That request key was used for another order.')
      return { orderId: prior.id, ticketNumber: prior.ticketNumber, status: prior.status, publicToken: prior.publicToken, trackPath: prior.publicToken ? `/track/${prior.publicToken}` : null, replayed: true }
    }
    const { customerId: _ignored, ...rest } = input
    return bookPickup(tx, s, customer.id, { ...rest, idempotencyKey: key }, { actor: { id: null, kind: 'customer' }, byStaff: false, requireCard: false, accountReference: reference || null }, outbox)
  })
  await flush(prisma, outbox, s)
  return result
}

/** The card pay page for an invoice's balance. Contacts who may pay only. */
export async function payMyInvoice(prisma: PrismaClient, session: Session | undefined, input: { invoiceId: string }) {
  const { account, can } = await access(prisma, session)
  if (!can.pay) throw new CommandError('You are not set up to pay this account\'s invoices. Ask the account holder or call us.')
  const id = cleanText(input.invoiceId, 64)
  const invoice = await guarded(prisma).invoice.findFirst({ where: { id, businessAccountId: account.id }, select: { id: true } })
  if (!invoice) throw new CommandError('That invoice was not found.')
  return openInvoiceCheckout(prisma, { invoiceId: id, successPath: '/account/invoices?paid={CHECKOUT_SESSION_ID}', cancelPath: '/account/invoices' })
}

// ── Public invoice link (no login) ──────────────────────────────────────────

const byToken = async (prisma: PrismaClient, token: unknown) => {
  const t = cleanText(token, 200)
  const invoice = t.length >= 20 ? await guarded(prisma).invoice.findUnique({ where: { publicToken: t }, include: { businessAccount: { select: { name: true, accountNumber: true } } } }) : null
  if (!invoice || invoice.status === 'draft') throw new CommandError('That link is not valid.')
  return invoice
}

export async function publicInvoice(prisma: PrismaClient, input: { token: string }) {
  const invoice = await byToken(prisma, input.token)
  const db = guarded(prisma)
  const [settings, orders] = await Promise.all([getSettings(db), db.order.findMany({ where: { invoiceId: invoice.id }, select: { ticketNumber: true, accountReference: true, totalAmount: true, createdAt: true }, orderBy: { createdAt: 'asc' }, take: 500 })])
  const cards = invoice.status === 'open' || invoice.status === 'partially_paid'
  return {
    invoice: invoiceCard(invoice, businessDay(settings)), account: { name: invoice.businessAccount.name, accountNumber: invoice.businessAccount.accountNumber }, currencyCode: settings.currencyCode,
    store: { name: settings.name, phone: settings.phone, email: settings.email }, canPay: cards,
    orders: orders.map((o) => ({ ticketNumber: o.ticketNumber, accountReference: o.accountReference, totalAmount: o.totalAmount, date: o.createdAt.toISOString().slice(0, 10) })),
  }
}

export async function payInvoiceByToken(prisma: PrismaClient, input: { token: string }) {
  const invoice = await byToken(prisma, input.token)
  const back = `/invoice/${invoice.publicToken}`
  return openInvoiceCheckout(prisma, { invoiceId: invoice.id, successPath: `${back}?paid={CHECKOUT_SESSION_ID}`, cancelPath: back })
}
