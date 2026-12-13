import type { BusinessAccount, Invoice, Prisma, PrismaClient, StoreSettings } from '@prisma/client'

import type { Session } from '../access'
import { businessWallTime } from '../../shared/business-time'
import { requireApproval } from './approvals'
import { CommandError, addDays, audit, businessDay, cleanText, dateToDay, dayKey, dayToDate, getSettings, guarded, locks, moneyDate, newToken, nextNumber, requireKey, requireStaff, resolveLocation, transaction, wholeAmount, type Tx } from './business'
import { flush, fmtMoney, type Outbox } from './notify'
import { MANUAL_PROVIDER } from './payments'

/**
 * Business accounts and invoices (dossier 3.4). An order of an account is
 * posted to the account when it is handed back (`postToAccount`); an invoice
 * collects the posted orders that are not on one yet. From the moment an order
 * is on an invoice (draft or issued) it cannot be amended (invariant 8);
 * voiding the invoice frees it.
 *
 * Lock order: idempotency key, invoice, orders, account. The payment commands
 * never take order locks: the orders of an issued invoice cannot change money.
 */

const OPEN_INVOICE = ['open', 'partially_paid']
const OFFLINE_TENDERS = ['cash', 'check', 'card_external', 'bank_transfer']

export type InvoiceCard = ReturnType<typeof invoiceCard>

export function invoiceCard(i: Invoice, today: string, orderCount?: number) {
  const due = dateToDay(i.dueDate)
  return {
    invoiceId: i.id, invoiceNumber: i.invoiceNumber, status: i.status, overdue: OPEN_INVOICE.includes(i.status) && Boolean(due) && due! < today,
    businessAccountId: i.businessAccountId, issuedAt: i.issuedAt?.toISOString() ?? null, dueDate: due, periodStart: dateToDay(i.periodStart), periodEnd: dateToDay(i.periodEnd),
    subtotalAmount: i.subtotalAmount, discountAmount: i.discountAmount, taxAmount: i.taxAmount, totalAmount: i.totalAmount, paidAmount: i.paidAmount, balanceAmount: i.balanceAmount,
    poNumber: i.poNumber, note: i.note, voidReason: i.voidReason, sentAt: i.sentAt?.toISOString() ?? null, orderCount: orderCount ?? null,
    publicPath: i.publicToken && i.status !== 'draft' ? `/invoice/${i.publicToken}` : null, printPath: `/api/print/invoice/${i.id}`,
  }
}

const basisWhere = (basis: string, end: Date): Prisma.OrderWhereInput =>
  basis === 'created' ? { createdAt: { lte: end } }
    : basis === 'completed' ? { OR: [{ completedAt: { lte: end } }, { completedAt: null }] }
      : { OR: [{ readyAt: { lte: end } }, { readyAt: null }] }

const BASIS_DATE = { ready: 'readyAt', created: 'createdAt', completed: 'completedAt' } as const

type BuildInput = { through?: string | null; orderIds?: string[] | null; poNumber?: string | null; note?: string | null }

/** Collects the account's posted, not yet invoiced orders into a draft invoice. */
async function buildIn(tx: Tx, account: BusinessAccount, settings: StoreSettings, input: BuildInput, actorId: string | null) {
  const through = input.through ? dayKey(input.through) : businessDay(settings)
  const end = new Date(businessWallTime(addDays(through, 1), 0, settings.timezone).getTime() - 1)
  const picked = [...new Set((input.orderIds ?? []).map((id) => cleanText(id, 64)).filter(Boolean))]
  const where: Prisma.OrderWhereInput = { businessAccountId: account.id, postedToAccountAt: { not: null }, invoiceId: null, status: { notIn: ['cancelled', 'disposed'] }, ...(picked.length ? { id: { in: picked } } : {}), AND: [basisWhere(account.invoiceDateBasis, end)] }
  const found = await tx.order.findMany({ where, select: { id: true }, take: 500 })
  if (!found.length) throw new CommandError('There is nothing to invoice for this account yet.')
  // The orders are locked, then read again: an order that was amended or put on another invoice meanwhile drops out.
  await locks.orders(tx, found.map((o) => o.id))
  const orders = await tx.order.findMany({ where, select: { id: true, ticketNumber: true, totalAmount: true, taxAmount: true, discountAmount: true, readyAt: true, createdAt: true, completedAt: true, postedToAccountAt: true }, orderBy: { postedToAccountAt: 'asc' } })
  if (!orders.length) throw new CommandError('There is nothing to invoice for this account yet.')
  const total = orders.reduce((n, o) => n + o.totalAmount, 0)
  const tax = orders.reduce((n, o) => n + o.taxAmount, 0)
  const discount = orders.reduce((n, o) => n + Math.abs(o.discountAmount), 0)
  const dates = orders.map((o) => (o[BASIS_DATE[account.invoiceDateBasis as keyof typeof BASIS_DATE]] ?? o.postedToAccountAt ?? o.createdAt).getTime())
  const invoice = await tx.invoice.create({ data: {
    businessAccountId: account.id, status: 'draft', periodStart: new Date(Math.min(...dates)), periodEnd: dayToDate(through), subtotalAmount: total - tax + discount, discountAmount: discount, taxAmount: tax, totalAmount: total,
    paidAmount: 0, balanceAmount: total, currencyCode: settings.currencyCode, poNumber: cleanText(input.poNumber, 80), note: cleanText(input.note, 500), createdById: actorId,
  } })
  await tx.order.updateMany({ where: { id: { in: orders.map((o) => o.id) } }, data: { invoiceId: invoice.id } })
  await tx.orderEvent.createMany({ data: orders.map((o) => ({ orderId: o.id, kind: 'invoice', summary: 'Added to an invoice draft', data: { invoiceId: invoice.id }, actorId, actorKind: actorId ? 'staff' : 'system' })) })
  return { invoice, count: orders.length }
}

const accountOf = async (tx: Tx, id: unknown) => {
  const account = await tx.businessAccount.findUnique({ where: { id: cleanText(id, 64) } })
  if (!account) throw new CommandError('That account was not found.')
  return account
}

/** P16: the account page. */
export async function accountSummary(prisma: PrismaClient, session: Session | undefined, input: { accountId: string }) {
  requireStaff(session, 'canManageAccounts', 'canTakePayments', 'canManageOrders')
  const db = guarded(prisma)
  const id = cleanText(input.accountId, 64)
  const [account, settings, open, invoices] = await Promise.all([
    db.businessAccount.findUnique({ where: { id }, include: { contacts: { select: { id: true, name: true, email: true, phone: true, canPlaceOrders: true, canViewInvoices: true, canPay: true, userId: true } } } }),
    getSettings(db),
    db.order.findMany({ where: { businessAccountId: id, postedToAccountAt: { not: null }, invoiceId: null, status: { notIn: ['cancelled', 'disposed'] } }, select: { id: true, ticketNumber: true, accountReference: true, totalAmount: true, readyAt: true, completedAt: true }, orderBy: { postedToAccountAt: 'asc' }, take: 300 }),
    db.invoice.findMany({ where: { businessAccountId: id }, orderBy: { createdAt: 'desc' }, take: 50 }),
  ])
  // The orders on each invoice, so the account page can show what a bill is made of.
  const onInvoices = invoices.length ? await db.order.findMany({ where: { invoiceId: { in: invoices.map((i) => i.id) } }, select: { id: true, invoiceId: true, ticketNumber: true, accountReference: true, totalAmount: true, status: true, readyAt: true }, orderBy: { readyAt: 'asc' }, take: 2000 }) : []
  if (!account) throw new CommandError('That account was not found.')
  const today = businessDay(settings)
  const { stripeCustomerId: _secret, ...safe } = account
  return {
    account: { ...safe, contacts: safe.contacts.map(({ userId, ...c }) => ({ ...c, contactId: c.id, hasLogin: Boolean(userId) })), createdAt: undefined, updatedAt: undefined },
    unbilled: { count: open.length, totalAmount: open.reduce((n, o) => n + o.totalAmount, 0), orders: open.map((o) => ({ orderId: o.id, ticketNumber: o.ticketNumber, accountReference: o.accountReference, totalAmount: o.totalAmount, readyAt: o.readyAt?.toISOString() ?? null })) },
    invoices: invoices.map((i) => { const mine = onInvoices.filter((o) => o.invoiceId === i.id); return { ...invoiceCard(i, today, mine.length), orders: mine.map((o) => ({ orderId: o.id, ticketNumber: o.ticketNumber, accountReference: o.accountReference, totalAmount: o.totalAmount, status: o.status, readyAt: o.readyAt?.toISOString() ?? null })) } }),
    overdueAmount: invoices.filter((i) => OPEN_INVOICE.includes(i.status) && i.dueDate && dateToDay(i.dueDate)! < today).reduce((n, i) => n + i.balanceAmount, 0),
  }
}

/** `draft`: the account's posted orders that are not on an invoice, by the account's date basis. */
export async function buildInvoice(prisma: PrismaClient, session: Session | undefined, input: BuildInput & { accountId: string }) {
  const actor = requireStaff(session, 'canManageAccounts')
  const settings = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    const account = await accountOf(tx, input.accountId)
    const { invoice, count } = await buildIn(tx, account, settings, input, actor.userId)
    return invoiceCard(invoice, businessDay(settings), count)
  })
}

/** Messages for an invoice go to the billing address and to every contact who may read invoices. */
async function invoiceRecipients(tx: Tx, account: BusinessAccount) {
  const contacts = await tx.accountContact.findMany({ where: { accountId: account.id, canViewInvoices: true }, select: { name: true, email: true, phone: true }, take: 20 })
  const seen = new Set<string>()
  const out: Array<{ email: string; phone: string; firstName: string }> = []
  for (const r of [{ name: account.name, email: account.billingEmail, phone: '' }, ...contacts]) {
    const email = r.email.trim().toLowerCase()
    if (!email || seen.has(email)) continue
    seen.add(email)
    out.push({ email, phone: r.phone, firstName: r.name.split(' ')[0] })
  }
  return out
}

function queueInvoiceMessages(outbox: Outbox, invoice: Invoice, recipients: Awaited<ReturnType<typeof invoiceRecipients>>, settings: StoreSettings, kind: 'invoice_issued' | 'invoice_overdue', keyPart: string, account: BusinessAccount) {
  for (const r of recipients) {
    outbox.push({ kind, key: `${invoice.id}:${r.email}:${keyPart}`, invoiceId: invoice.id, to: { email: r.email, phone: null, firstName: r.firstName }, path: `/invoice/${invoice.publicToken}`, linkLabel: 'Read and pay the invoice',
      vars: { invoice: invoice.invoiceNumber ?? '', total: fmtMoney(invoice.balanceAmount || invoice.totalAmount, settings), dueDate: dateToDay(invoice.dueDate) ?? '', account: account.name } })
  }
}

async function issueIn(tx: Tx, invoiceId: string, settings: StoreSettings, outbox: Outbox, send: boolean) {
  await locks.key(tx, `invoice:${invoiceId}`)
  const invoice = await tx.invoice.findUnique({ where: { id: invoiceId } })
  if (!invoice) throw new CommandError('That invoice was not found.')
  if (invoice.status !== 'draft') return { invoice, replayed: true }
  const account = await accountOf(tx, invoice.businessAccountId)
  const number = `INV${await nextNumber(tx, 'invoice', 1001)}`
  const now = new Date()
  const issued = await tx.invoice.update({ where: { id: invoice.id }, data: { status: 'open', invoiceNumber: number, issuedAt: now, dueDate: dayToDate(addDays(businessDay(settings, now), account.termsDays)), publicToken: invoice.publicToken ?? newToken(), sentAt: send ? now : null } })
  await tx.orderEvent.createMany({ data: (await tx.order.findMany({ where: { invoiceId: invoice.id }, select: { id: true } })).map((o) => ({ orderId: o.id, kind: 'invoice', summary: `On invoice ${number}`, data: { invoiceId: invoice.id }, actorKind: 'system' })) })
  if (send) queueInvoiceMessages(outbox, issued, await invoiceRecipients(tx, account), settings, 'invoice_issued', 'issued', account)
  return { invoice: issued, replayed: false }
}

/** `draft` to `open`: numbers the invoice, sets the due date from the account's terms, and tells the account. A second tap changes nothing. */
export async function issueInvoice(prisma: PrismaClient, session: Session | undefined, input: { invoiceId: string; send?: boolean | null }) {
  requireStaff(session, 'canManageAccounts')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const result = await transaction(prisma, (tx) => issueIn(tx, cleanText(input.invoiceId, 64), settings, outbox, input.send !== false))
  await flush(prisma, outbox, settings)
  return { ...invoiceCard(result.invoice, businessDay(settings)), replayed: result.replayed }
}

/** Sends the invoice again (a fresh message each time, on purpose: staff pressed the button). */
export async function sendInvoice(prisma: PrismaClient, session: Session | undefined, input: { invoiceId: string }) {
  requireStaff(session, 'canManageAccounts')
  const settings = await getSettings(guarded(prisma))
  const outbox: Outbox = []
  const card = await transaction(prisma, async (tx) => {
    await locks.key(tx, `invoice:${cleanText(input.invoiceId, 64)}`)
    const invoice = await tx.invoice.findUnique({ where: { id: cleanText(input.invoiceId, 64) } })
    if (!invoice || !invoice.publicToken || !['open', 'partially_paid', 'paid'].includes(invoice.status)) throw new CommandError('Issue the invoice before sending it.')
    const account = await accountOf(tx, invoice.businessAccountId)
    const sent = await tx.invoice.update({ where: { id: invoice.id }, data: { sentAt: new Date() } })
    queueInvoiceMessages(outbox, sent, await invoiceRecipients(tx, account), settings, 'invoice_issued', String(sent.sentAt!.getTime()), account)
    return invoiceCard(sent, businessDay(settings))
  })
  await flush(prisma, outbox, settings)
  return card
}

/** A draft or open invoice with no money on it is cancelled and its orders go back to "not invoiced". An open one needs a manager. */
export async function voidInvoice(prisma: PrismaClient, session: Session | undefined, input: { invoiceId: string; reason: string; approvalToken?: string | null }) {
  const actor = requireStaff(session, 'canManageAccounts')
  const reason = cleanText(input.reason, 300)
  if (reason.length < 3) throw new CommandError('Say why the invoice is voided.')
  const settings = await getSettings(guarded(prisma))
  return transaction(prisma, async (tx) => {
    const id = cleanText(input.invoiceId, 64)
    await locks.key(tx, `invoice:${id}`)
    const invoice = await tx.invoice.findUnique({ where: { id } })
    if (!invoice) throw new CommandError('That invoice was not found.')
    if (invoice.status === 'void') return { ...invoiceCard(invoice, businessDay(settings)), replayed: true }
    if (!['draft', 'open'].includes(invoice.status) || invoice.paidAmount > 0) throw new CommandError('An invoice that has been paid, even in part, cannot be voided. Refund the payment first.')
    if (await tx.payment.count({ where: { invoiceId: id, status: { in: ['pending', 'unknown', 'succeeded', 'partially_refunded'] } } })) throw new CommandError('A payment on this invoice is still being confirmed. Check it first.')
    if (invoice.status === 'open') await requireApproval(tx, actor.session, input.approvalToken, { action: 'void_invoice', subjectKind: 'Invoice', subjectId: id, amount: invoice.totalAmount, reason })
    const orders = await tx.order.findMany({ where: { invoiceId: id }, select: { id: true } })
    await tx.order.updateMany({ where: { invoiceId: id }, data: { invoiceId: null } })
    if (orders.length) await tx.orderEvent.createMany({ data: orders.map((o) => ({ orderId: o.id, kind: 'invoice', summary: `Taken off invoice ${invoice.invoiceNumber ?? '(draft)'}: ${reason}`.slice(0, 300), actorId: actor.userId, actorKind: 'staff' })) })
    const voided = await tx.invoice.update({ where: { id }, data: { status: 'void', voidedAt: new Date(), voidReason: reason, balanceAmount: 0 } })
    await audit(tx, { actorId: actor.userId, action: 'invoice_voided', subjectKind: 'Invoice', subjectId: id, before: { status: invoice.status, total: invoice.totalAmount }, after: { reason } })
    return { ...invoiceCard(voided, businessDay(settings), orders.length), replayed: false }
  })
}

/**
 * Adds a successful payment to its invoice and takes it off the account's
 * balance. The caller holds the invoice key lock and the account lock. When the
 * invoice is fully paid its orders become paid (`recalcOrder` reads that).
 */
export async function applyInvoicePayment(tx: Tx, payment: { id: string; invoiceId: string | null; businessAccountId: string | null; amount: number; number: string }, settings: StoreSettings, actorId: string | null) {
  if (!payment.invoiceId) return
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: payment.invoiceId } })
  const paid = invoice.paidAmount + payment.amount
  const balance = invoice.totalAmount - paid
  const status = balance <= 0 ? 'paid' : 'partially_paid'
  await tx.invoice.update({ where: { id: invoice.id }, data: { paidAmount: paid, balanceAmount: balance, status } })
  await tx.businessAccount.update({ where: { id: invoice.businessAccountId }, data: { balanceAmount: { decrement: payment.amount } } })
  if (status !== 'paid') return
  // The invoice settled what the orders owed: they show as paid, and their own balance is nil. (Their lines do not change; invoice orders cannot be amended.)
  const orders = await tx.order.findMany({ where: { invoiceId: invoice.id }, select: { id: true, totalAmount: true } })
  await tx.order.updateMany({ where: { invoiceId: invoice.id }, data: { paymentStatus: 'paid', balanceAmount: 0 } })
  await tx.orderEvent.createMany({ data: orders.map((o) => ({ orderId: o.id, kind: 'payment', summary: `Paid with invoice ${invoice.invoiceNumber}`, data: { invoiceId: invoice.id, paymentId: payment.id }, actorId, actorKind: actorId ? ('staff' as const) : ('customer' as const) })) })
  void settings
}

/** Money received for an invoice by cash, check, the shop's terminal or bank transfer. */
export async function recordInvoicePayment(prisma: PrismaClient, session: Session | undefined, input: { invoiceId: string; tender: string; amount?: number | null; reference?: string | null; idempotencyKey: string }) {
  const actor = requireStaff(session, 'canManageAccounts', 'canTakePayments')
  const key = requireKey(input.idempotencyKey)
  const tender = cleanText(input.tender, 30)
  if (!OFFLINE_TENDERS.includes(tender)) throw new CommandError('Choose how the account paid.')
  const db = guarded(prisma)
  const [settings, seen] = await Promise.all([getSettings(db), db.invoice.findUnique({ where: { id: cleanText(input.invoiceId, 64) }, select: { id: true, businessAccountId: true } })])
  if (!seen) throw new CommandError('That invoice was not found.')
  const location = tender === 'cash' ? await resolveLocation(db, session) : null
  return transaction(prisma, async (tx) => {
    await locks.key(tx, `payment:${key}`)
    const prior = await tx.payment.findUnique({ where: { idempotencyKey: key } })
    if (prior) return { paymentId: prior.id, number: prior.number, amount: prior.amount, tender: prior.tender, invoiceId: prior.invoiceId, replayed: true }
    await locks.key(tx, `invoice:${seen.id}`)
    await locks.account(tx, seen.businessAccountId)
    const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: seen.id } })
    if (!OPEN_INVOICE.includes(invoice.status)) throw new CommandError(invoice.status === 'paid' ? 'This invoice is already paid.' : 'Only an issued invoice can be paid.')
    const amount = input.amount == null ? invoice.balanceAmount : wholeAmount(input.amount, 'The amount', { min: 1 })
    if (amount > invoice.balanceAmount) throw new CommandError(`Only ${fmtMoney(invoice.balanceAmount, settings)} is owed on this invoice.`)
    const provider = await tx.paymentProvider.findUnique({ where: { code: MANUAL_PROVIDER }, select: { id: true } })
    const now = new Date()
    const paidAt = location?.id ?? session?.data.defaultLocation?.id ?? null
    const payment = await tx.payment.create({ data: {
      number: `P${await nextNumber(tx, 'payment', 100001)}`, providerId: provider?.id ?? null, tender, purpose: 'invoice', status: 'succeeded', amount, currencyCode: settings.currencyCode, businessAccountId: invoice.businessAccountId, invoiceId: invoice.id,
      idempotencyKey: key, reference: cleanText(input.reference, 120), takenById: actor.userId, locationId: paidAt, businessDate: await moneyDate(tx, settings, paidAt, now), capturedAt: now,
    } })
    await applyInvoicePayment(tx, payment, settings, actor.userId)
    const after = await tx.invoice.findUniqueOrThrow({ where: { id: invoice.id } })
    return { paymentId: payment.id, number: payment.number, amount, tender, invoiceId: invoice.id, invoiceStatus: after.status, balanceAmount: after.balanceAmount, replayed: false }
  })
}

// ── Statements (the job, and the "run statements" button) ───────────────────

const CYCLE_DAYS: Record<string, number> = { per_order: 0, weekly: 7, biweekly: 14, monthly: 30 }

/** Builds and issues an invoice for every active account whose billing cycle has come round and that has orders to bill. Safe to run any number of times. */
export async function runStatementsFor(prisma: PrismaClient, actorId: string | null, only?: string[] | null) {
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const accounts = await db.businessAccount.findMany({ where: { status: 'active', ...(only?.length ? { id: { in: only } } : {}) }, take: 500 })
  const now = Date.now()
  let invoiced = 0, skipped = 0
  const made: Array<{ accountId: string; invoiceId: string; invoiceNumber: string | null }> = []
  for (const account of accounts) {
    const since = account.lastStatementThrough?.getTime() ?? 0
    // A named account is billed on request whatever its cycle says; the job waits for the cycle.
    if (!only?.length && now - since < (CYCLE_DAYS[account.billingCycle] ?? 30) * 86_400_000) { skipped++; continue }
    const outbox: Outbox = []
    try {
      const invoice = await transaction(prisma, async (tx) => {
        const fresh = await accountOf(tx, account.id)
        const built = await buildIn(tx, fresh, settings, {}, actorId)
        const issued = await issueIn(tx, built.invoice.id, settings, outbox, true)
        await tx.businessAccount.update({ where: { id: account.id }, data: { lastStatementThrough: new Date() } })
        return issued.invoice
      })
      await flush(prisma, outbox, settings)
      invoiced++
      made.push({ accountId: account.id, invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber })
    } catch (error) {
      // Nothing to bill is normal; anything else is told to the person (or logged by the job).
      if (!(error instanceof CommandError)) throw error
      skipped++
    }
  }
  return { invoiced, skipped, invoices: made }
}

export async function runStatements(prisma: PrismaClient, session: Session | undefined, input: { accountIds?: string[] | null } = {}) {
  const actor = requireStaff(session, 'canManageAccounts')
  return runStatementsFor(prisma, actor.userId, input.accountIds)
}

/** One reminder a week to every account with an overdue invoice. The message key carries the week, so a repeat run in the same week sends nothing. */
export async function remindOverdueInvoices(prisma: PrismaClient) {
  const db = guarded(prisma)
  const settings = await getSettings(db)
  const today = businessDay(settings)
  const late = await db.invoice.findMany({ where: { status: { in: OPEN_INVOICE }, dueDate: { lt: dayToDate(today) } }, include: { businessAccount: true }, take: 200 })
  const outbox: Outbox = []
  for (const i of late) {
    const weeks = Math.floor((dayToDate(today).getTime() - i.dueDate!.getTime()) / (7 * 86_400_000))
    const recipients = await invoiceRecipients(db as unknown as Tx, i.businessAccount)
    queueInvoiceMessages(outbox, i, recipients, settings, 'invoice_overdue', `late${weeks}`, i.businessAccount)
  }
  await flush(prisma, outbox, settings)
  return { overdue: late.length }
}
