import type { Payment, PrismaClient, StoreSettings } from '@prisma/client'

import type { Session } from '../access'
import { ProviderError, type ProviderPaymentState } from '../../integrations/payment'
import { CommandError, cleanText, getSettings, moneyDate, guarded, idList, locks, nextNumber, orderEvent, requireKey, requireStaff, transaction, wholeAmount, type Tx } from './business'
import { STRIPE_CODE, adapterFor, cardCustomer, providerCustomerId, requireCards, returnUrl } from './cards'
import { applyInvoicePayment } from './accounts'
import { writeCredit } from './ledger'
import { fmtMoney, flush, type Outbox } from './notify'
import { mayChargeAutomatically } from './consent'
import { payableOrders } from './payments'
import { recalcOrder } from './pricing'

/**
 * Card money (dossier 3.5). One path decides every card payment:
 * `applyState`, under the payment's lock, from what the processor itself
 * answered. The browser return, the webhook, the staff "check" button and the
 * job all end there, so a payment is recorded once however many of them fire.
 */

const OPEN = ['pending', 'unknown']
export type PaymentSummary = { paymentId: string; number: string; status: string; tender: string; purpose: string; amount: number; tipAmount: number; failureMessage: string; nextRetryAt: string | null; orders: Array<{ orderId: string; ticketNumber: string; paidAmount: number; balanceAmount: number; paymentStatus: string }> }

export async function paymentSummary(prisma: PrismaClient, paymentId: string): Promise<PaymentSummary> {
  const p = await guarded(prisma).payment.findUniqueOrThrow({ where: { id: paymentId }, include: { allocations: { include: { order: { select: { id: true, ticketNumber: true, paidAmount: true, balanceAmount: true, paymentStatus: true } } } } } })
  return { paymentId: p.id, number: p.number, status: p.status, tender: p.tender, purpose: p.purpose, amount: p.amount, tipAmount: p.tipAmount, failureMessage: p.failureMessage, nextRetryAt: p.nextRetryAt?.toISOString() ?? null, orders: p.allocations.map((a) => ({ orderId: a.order.id, ticketNumber: a.order.ticketNumber, paidAmount: a.order.paidAmount, balanceAmount: a.order.balanceAmount, paymentStatus: a.order.paymentStatus })) }
}

/** The next automatic try after a failed saved-card charge: `chargeRetryDays` (default 1, 4, 9) counted from the first try. */
function nextRetry(settings: StoreSettings, payment: Payment) {
  const days = (Array.isArray(settings.chargeRetryDays) ? settings.chargeRetryDays : []).map(Number).filter((d) => Number.isInteger(d) && d > 0)
  const wait = days[payment.attempt - 1]
  return wait ? new Date(payment.createdAt.getTime() + wait * 86_400_000) : null
}

/**
 * Records what the processor said about one payment. Does nothing when the
 * payment was already decided. A success is accepted only for the exact
 * amount and currency we asked for.
 */
export async function applyState(prisma: PrismaClient, paymentId: string, state: ProviderPaymentState): Promise<void> {
  const db = guarded(prisma)
  const seen = await db.payment.findUnique({ where: { id: paymentId }, include: { allocations: { select: { orderId: true } } } })
  if (!seen || !OPEN.includes(seen.status)) return
  if (state.status === 'pending') {
    if (state.paymentId && !seen.providerPaymentId) await db.payment.updateMany({ where: { id: seen.id, status: { in: OPEN }, providerPaymentId: '' }, data: { providerPaymentId: state.paymentId } })
    return
  }
  if (state.status === 'not_found') {
    // Asked the processor for a charge carrying our payment id and attempt: there is none. Give its list two minutes to catch up before believing that.
    if (Date.now() - seen.updatedAt.getTime() < 120_000) return
    state = { ...state, status: 'failed', failureCode: 'not_charged', failureMessage: 'The charge did not reach the card processor. The card was not charged.' }
  }
  const outbox: Outbox = []
  await transaction(prisma, async (tx) => {
    await locks.orders(tx, seen.allocations.map((a) => a.orderId))
    if (seen.customerId && seen.purpose === 'credit_topup') await locks.customer(tx, seen.customerId)
    // An invoice payment takes the invoice, then its account (the same order the counter commands take them in).
    if (seen.purpose === 'invoice' && seen.invoiceId) { await locks.key(tx, `invoice:${seen.invoiceId}`); if (seen.businessAccountId) await locks.account(tx, seen.businessAccountId) }
    await locks.payment(tx, seen.id)
    const p = await tx.payment.findUniqueOrThrow({ where: { id: seen.id }, include: { allocations: { include: { order: { select: { id: true, ticketNumber: true, publicToken: true, status: true } } } } } })
    if (!OPEN.includes(p.status)) return
    const settings = await getSettings(tx)
    const now = new Date()
    if (state.status === 'succeeded') {
      if (state.amount !== p.amount || String(state.currency || '').toUpperCase() !== p.currencyCode.toUpperCase()) {
        console.error('[dry-cleaner] card payment amount or currency differs from what was asked', p.number)
        await tx.payment.update({ where: { id: p.id }, data: { status: 'unknown', providerPaymentId: state.paymentId || p.providerPaymentId, failureCode: 'amount_mismatch', failureMessage: 'The processor reports a different amount. Check this payment in the Stripe dashboard.' } })
        return
      }
      await tx.payment.update({ where: { id: p.id }, data: { status: 'succeeded', capturedAt: now, businessDate: await moneyDate(tx, settings, p.locationId, now), providerPaymentId: state.paymentId || p.providerPaymentId, failureCode: '', failureMessage: '', nextRetryAt: null } })
      const label = p.tender === 'card_on_file' ? 'card on file' : 'card'
      for (const a of p.allocations) {
        const totals = await recalcOrder(tx, a.orderId)
        const late = ['cancelled', 'disposed'].includes(a.order.status) || totals.balanceAmount < 0
        await orderEvent(tx, { orderId: a.orderId, kind: 'payment', summary: `Paid ${fmtMoney(a.amount, settings)} by ${label}${late ? '. More than is owed: refund the difference' : ''}`, data: { paymentId: p.id, amount: a.amount, tender: p.tender }, actorId: p.takenById, actorKind: p.takenById ? 'staff' : p.tender === 'card_on_file' ? 'system' : 'customer' })
      }
      if (p.customerId) await tx.customer.update({ where: { id: p.customerId }, data: { lifetimeSpendAmount: { increment: p.amount } } })
      if (p.purpose === 'invoice') {
        await applyInvoicePayment(tx, p, settings, null)
        const inv = await tx.invoice.findUnique({ where: { id: p.invoiceId! }, select: { invoiceNumber: true } })
        outbox.push({ kind: 'receipt', key: p.id, to: await invoiceReceiptTo(tx, p.businessAccountId), invoiceId: p.invoiceId, vars: { amount: fmtMoney(p.amount, settings), tender: label, tickets: `invoice ${inv?.invoiceNumber ?? ''}` } })
        return
      }
      if (p.purpose === 'credit_topup' && p.customerId) {
        await writeCredit(tx, { customerId: p.customerId, amount: p.amount, kind: 'topup', key: `topup:${p.id}`, paymentId: p.id, note: `Bought with payment ${p.number}` })
        if (p.bonusAmount > 0) await writeCredit(tx, { customerId: p.customerId, amount: p.bonusAmount, kind: 'bonus', key: `bonus:${p.id}`, paymentId: p.id, note: `Bonus with payment ${p.number}` })
      }
      const token = p.allocations[0]?.order.publicToken
      outbox.push({ kind: 'receipt', key: p.id, customerId: p.customerId, orderId: p.allocations.length === 1 ? p.allocations[0].orderId : null, path: token ? `/api/print/receipt/${p.id}?token=${token}` : undefined, linkLabel: 'Open your receipt', vars: { amount: fmtMoney(p.amount, settings), tender: label, tickets: p.purpose === 'credit_topup' ? 'account credit' : p.allocations.map((a) => `order ${a.order.ticketNumber}`).join(', ') } })
      return
    }
    const failed = state.status === 'failed'
    const retryAt = failed && p.tender === 'card_on_file' ? nextRetry(settings, p) : null
    await tx.payment.update({ where: { id: p.id }, data: { status: failed ? 'failed' : 'cancelled', providerPaymentId: state.paymentId || p.providerPaymentId, failureCode: state.failureCode.slice(0, 80), failureMessage: state.failureMessage.slice(0, 300), nextRetryAt: retryAt } })
    if (!failed) return
    for (const a of p.allocations) {
      await orderEvent(tx, { orderId: a.orderId, kind: 'payment', summary: `Card payment of ${fmtMoney(a.amount, settings)} failed${state.failureMessage ? `: ${state.failureMessage}` : ''}`.slice(0, 300), data: { paymentId: p.id, failureCode: state.failureCode, attempt: p.attempt }, actorKind: 'system' })
      // The customer hears about a failed charge they did not start themselves, with a link to pay.
      if (p.tender === 'card_on_file') outbox.push({ kind: 'payment_failed', key: `${p.id}:${p.attempt}:${a.orderId}`, customerId: p.customerId, orderId: a.orderId, path: `/track/${a.order.publicToken}`, linkLabel: 'Pay for your order', vars: { ticket: a.order.ticketNumber, total: fmtMoney(a.amount, settings) } })
    }
  })
  await flush(prisma, outbox)
}

/**
 * Reads one undecided card payment back from the processor and records the
 * answer. Safe to call any number of times, from anywhere. Never charges.
 */
export async function settlePaymentById(prisma: PrismaClient, paymentId: string): Promise<PaymentSummary> {
  const db = guarded(prisma)
  const p = await db.payment.findUnique({ where: { id: paymentId }, include: { savedCard: { select: { providerCustomerId: true } } } })
  if (!p) throw new CommandError('That payment was not found.')
  if (OPEN.includes(p.status) && ['card_online', 'card_on_file'].includes(p.tender)) {
    try {
      const adapter = await adapterFor(db, STRIPE_CODE, 'getPaymentStatusFunction')
      if (p.providerPaymentId) await applyState(prisma, p.id, await adapter.getPaymentStatusFunction({ paymentId: p.providerPaymentId }))
      else if (p.providerSessionId) await applyState(prisma, p.id, await adapter.getPaymentStatusFunction({ sessionId: p.providerSessionId }))
      else if (p.tender === 'card_on_file' && p.savedCard?.providerCustomerId) await applyState(prisma, p.id, await adapter.getPaymentStatusFunction({ lookup: { providerCustomerId: p.savedCard.providerCustomerId, ourPaymentId: p.id, attempt: p.attempt, since: p.createdAt } }))
      // A pay page that never opened has nothing behind it.
      else if (Date.now() - p.updatedAt.getTime() > 120_000) await applyState(prisma, p.id, { status: 'cancelled', amount: null, currency: null, paymentId: '', failureCode: 'not_opened', failureMessage: 'The payment page was never opened.' })
    } catch (error) {
      // No answer again: it stays undecided, to be read back later.
      if (!(error instanceof ProviderError) && !(error instanceof CommandError)) throw error
    }
    await settleRefunds(prisma, p.id)
  }
  return paymentSummary(prisma, p.id)
}

/** Staff: "check this payment with the processor". */
export async function settlePayment(prisma: PrismaClient, session: Session | undefined, input: { paymentId: string }) {
  requireStaff(session, 'canTakePayments')
  return settlePaymentById(prisma, cleanText(input.paymentId, 64))
}

/** The browser came back from the pay page. Public: the session id only selects which payment to read back from the processor. */
export async function confirmPaymentReturn(prisma: PrismaClient, input: { sessionId: string }) {
  const sessionId = cleanText(input.sessionId, 200)
  const p = /^cs_(test|live)_[A-Za-z0-9]+$/.test(sessionId) ? await guarded(prisma).payment.findFirst({ where: { providerSessionId: sessionId }, select: { id: true } }) : null
  if (!p) throw new CommandError('That payment was not found.')
  const s = await settlePaymentById(prisma, p.id)
  return { status: s.status, amount: s.amount, number: s.number, purpose: s.purpose, tickets: s.orders.map((o) => o.ticketNumber), balanceAmount: s.orders.reduce((n, o) => n + Math.max(o.balanceAmount, 0), 0) }
}

// ── Pay page (Stripe Checkout) ──────────────────────────────────────────────

type CheckoutInput = { orderIds: string[]; session?: Session; expectCustomerId?: string; tipAmount?: number | null; takenById?: string | null; successPath: string; cancelPath: string; description?: string }

/**
 * Opens a pay page for one or several orders of one customer. The pending
 * `Payment` is written first; the page is created with a key made from its id,
 * so asking again returns the same page instead of a second one.
 */
export async function openOrderCheckout(prisma: PrismaClient, input: CheckoutInput) {
  const db = guarded(prisma)
  await requireCards(db)
  const orderIds = idList(input.orderIds).sort()
  const success = returnUrl(input.successPath), cancel = returnUrl(input.cancelPath)
  const made = await transaction(prisma, async (tx) => {
    const orders = await payableOrders(tx, input.session, orderIds)
    const settings = await getSettings(tx)
    if (input.expectCustomerId && orders.some((o) => o.customerId !== input.expectCustomerId)) throw new CommandError('One of those orders was not found.')
    const owing = orders.filter((o) => o.balanceAmount > 0)
    if (!owing.length) throw new CommandError('Nothing is owed on those orders.')
    const tip = settings.tipsEnabled ? wholeAmount(input.tipAmount ?? 0, 'The tip', { max: 100_000 }) : 0
    const due = owing.reduce((n, o) => n + o.balanceAmount, 0)
    const amount = due + tip
    // The same request again (a second tap, a reopened message) gets the page already made for it.
    const open = await tx.payment.findMany({ where: { tender: 'card_online', purpose: 'order', status: 'pending', amount, tipAmount: tip, customerId: owing[0].customerId, createdAt: { gt: new Date(Date.now() - 20 * 3_600_000) }, allocations: { some: { orderId: owing[0].id } } }, include: { allocations: { select: { orderId: true, amount: true } } }, orderBy: { createdAt: 'desc' }, take: 5 })
    const same = open.find((p) => p.allocations.length === owing.length && owing.every((o) => p.allocations.some((a) => a.orderId === o.id && a.amount === o.balanceAmount)))
    const description = (input.description || `${settings.name || 'Dry cleaning'}: order ${owing.map((o) => o.ticketNumber).join(', ')}`).slice(0, 120)
    if (same) return { payment: same, description, email: '' }
    const provider = await tx.paymentProvider.findUnique({ where: { code: STRIPE_CODE }, select: { id: true } })
    const payment = await tx.payment.create({ data: {
      number: `P${await nextNumber(tx, 'payment', 100001)}`, providerId: provider?.id ?? null, tender: 'card_online', purpose: 'order', status: 'pending', amount, tipAmount: tip, currencyCode: settings.currencyCode, customerId: owing[0].customerId,
      idempotencyKey: `checkout:${cryptoId()}`, takenById: input.takenById ?? null, locationId: owing[0].currentLocationId ?? owing[0].intakeLocationId, attempt: 1,
      allocations: { create: owing.map((o) => ({ orderId: o.id, amount: o.balanceAmount })) },
    } })
    return { payment, description, email: '' }
  })
  return openPage(prisma, made.payment, { description: made.description, success, cancel })
}

const cryptoId = () => globalThis.crypto.randomUUID()

async function openPage(prisma: PrismaClient, payment: Payment, page: { description: string; success: string; cancel: string }) {
  const db = guarded(prisma)
  const customer = payment.customerId ? await db.customer.findUnique({ where: { id: payment.customerId }, select: { email: true, stripeCustomerId: true } }) : null
  try {
    const adapter = await adapterFor(db, STRIPE_CODE, 'createPaymentFunction')
    const made = await adapter.createPaymentFunction({ amount: payment.amount, currency: payment.currencyCode, description: page.description, successUrl: page.success, cancelUrl: page.cancel, metadata: { paymentId: payment.id, number: payment.number, purpose: payment.purpose }, customerEmail: customer?.email || undefined, providerCustomerId: customer?.stripeCustomerId || undefined, idempotencyKey: `dc-checkout:${payment.id}` })
    await db.payment.updateMany({ where: { id: payment.id, status: 'pending', providerSessionId: '' }, data: { providerSessionId: made.id } })
    return { paymentId: payment.id, number: payment.number, amount: payment.amount, url: made.url }
  } catch (error) {
    // No page, so nobody can pay it: close the row. (A page that did open keeps its row.)
    await db.payment.updateMany({ where: { id: payment.id, status: 'pending', providerSessionId: '' }, data: { status: 'cancelled', failureCode: 'not_opened', failureMessage: error instanceof Error ? error.message.slice(0, 300) : '' } })
    if (error instanceof CommandError) throw error
    console.error('[dry-cleaner] pay page failed', error instanceof Error ? error.message : 'unknown')
    throw new CommandError('The payment page did not open. Try again.')
  }
}

/** Counter: a pay link (shown as a QR code or sent to the customer) for orders that owe money. */
export async function startCounterCheckout(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[] }) {
  const actor = requireStaff(session, 'canTakePayments')
  const first = await guarded(prisma).order.findUnique({ where: { id: idList(input.orderIds)[0] }, select: { publicToken: true } })
  if (!first?.publicToken) throw new CommandError('One of those orders was not found.')
  return openOrderCheckout(prisma, { orderIds: input.orderIds, session, takenById: actor.userId, successPath: `/track/${first.publicToken}?paid={CHECKOUT_SESSION_ID}`, cancelPath: `/track/${first.publicToken}` })
}

/** Public: pay from the link in a message. The token is one order's; it may pay that customer's other orders in the same go. */
export async function payByToken(prisma: PrismaClient, input: { token: string; orderIds?: string[] | null; tipAmount?: number | null }) {
  const token = cleanText(input.token, 120)
  const order = token.length >= 20 ? await guarded(prisma).order.findUnique({ where: { publicToken: token }, select: { id: true, customerId: true } }) : null
  if (!order) throw new CommandError('That link is not valid.')
  return openOrderCheckout(prisma, { orderIds: input.orderIds?.length ? input.orderIds : [order.id], expectCustomerId: order.customerId, tipAmount: input.tipAmount, successPath: `/track/${token}?paid={CHECKOUT_SESSION_ID}`, cancelPath: `/track/${token}` })
}

/** Where the receipt of an invoice payment goes: the account's billing address. */
async function invoiceReceiptTo(tx: Tx, accountId: string | null) {
  const a = accountId ? await tx.businessAccount.findUnique({ where: { id: accountId }, select: { name: true, billingEmail: true } }) : null
  return { email: a?.billingEmail ?? null, phone: null, firstName: a?.name ?? '' }
}

/** A pay page for an invoice's whole balance. A second tap finds the page already open for it. */
export async function openInvoiceCheckout(prisma: PrismaClient, input: { invoiceId: string; successPath: string; cancelPath: string; takenById?: string | null }) {
  const db = guarded(prisma)
  await requireCards(db)
  const success = returnUrl(input.successPath), cancel = returnUrl(input.cancelPath)
  const made = await transaction(prisma, async (tx) => {
    const id = cleanText(input.invoiceId, 64)
    await locks.key(tx, `invoice:${id}`)
    const invoice = await tx.invoice.findUnique({ where: { id } })
    if (!invoice) throw new CommandError('That invoice was not found.')
    if (!['open', 'partially_paid'].includes(invoice.status) || invoice.balanceAmount <= 0) throw new CommandError(invoice.status === 'paid' ? 'This invoice is already paid.' : 'This invoice cannot be paid.')
    const settings = await getSettings(tx)
    const description = `${settings.name || 'Dry cleaning'}: invoice ${invoice.invoiceNumber}`
    const open = await tx.payment.findFirst({ where: { invoiceId: id, purpose: 'invoice', tender: 'card_online', status: 'pending', amount: invoice.balanceAmount, createdAt: { gt: new Date(Date.now() - 20 * 3_600_000) } }, orderBy: { createdAt: 'desc' } })
    if (open) return { payment: open, description }
    // A payment already being decided could take the money; wait for its answer first.
    if (await tx.payment.count({ where: { invoiceId: id, status: 'unknown' } })) throw new CommandError('A payment on this invoice is still being confirmed. Try again in a few minutes.')
    const provider = await tx.paymentProvider.findUnique({ where: { code: STRIPE_CODE }, select: { id: true } })
    const payment = await tx.payment.create({ data: { number: `P${await nextNumber(tx, 'payment', 100001)}`, providerId: provider?.id ?? null, tender: 'card_online', purpose: 'invoice', status: 'pending', amount: invoice.balanceAmount, currencyCode: settings.currencyCode,
      businessAccountId: invoice.businessAccountId, invoiceId: id, idempotencyKey: `checkout:${cryptoId()}`, takenById: input.takenById ?? null, attempt: 1 } })
    return { payment, description }
  })
  return openPage(prisma, made.payment, { description: made.description, success, cancel })
}

/** A pay page for prepaid credit: the credit is added when the processor confirms the money. */
export async function openCreditCheckout(prisma: PrismaClient, input: { customerId: string; amount: number; takenById?: string | null; successPath: string; cancelPath: string }) {
  const db = guarded(prisma)
  await requireCards(db)
  const amount = wholeAmount(input.amount, 'The amount', { min: 100, max: 1_000_000 })
  const success = returnUrl(input.successPath), cancel = returnUrl(input.cancelPath)
  const made = await transaction(prisma, async (tx) => {
    // The same top-up asked twice (a second tap) gets the page already made, not a second payment. The customer lock makes two taps at once find each other.
    await locks.customer(tx, input.customerId)
    const settings = await getSettings(tx)
    const open = await tx.payment.findFirst({ where: { customerId: input.customerId, purpose: 'credit_topup', tender: 'card_online', status: 'pending', amount, createdAt: { gt: new Date(Date.now() - 20 * 3_600_000) } }, orderBy: { createdAt: 'desc' } })
    if (open) return { payment: open, description: `${settings.name || 'Dry cleaning'}: account credit` }
    const provider = await tx.paymentProvider.findUnique({ where: { code: STRIPE_CODE }, select: { id: true } })
    const payment = await tx.payment.create({ data: { number: `P${await nextNumber(tx, 'payment', 100001)}`, providerId: provider?.id ?? null, tender: 'card_online', purpose: 'credit_topup', status: 'pending', amount, bonusAmount: Math.floor((amount * settings.creditBonusPct) / 100), currencyCode: settings.currencyCode, customerId: input.customerId, idempotencyKey: `checkout:${cryptoId()}`, takenById: input.takenById ?? null, attempt: 1 } })
    return { payment, description: `${settings.name || 'Dry cleaning'}: account credit` }
  })
  return openPage(prisma, made.payment, { description: made.description, success, cancel })
}

// ── Card on file ────────────────────────────────────────────────────────────

type ChargeInput = { orderIds: string[]; cardId?: string | null; idempotencyKey: string; session?: Session; expectCustomerId?: string; takenById?: string | null; tipAmount?: number | null }

/**
 * Charges the customer's saved card for orders that owe money. The pending
 * `Payment` (with the key) is committed before the processor is called, and
 * the call carries a key made from the payment id and attempt, so a repeat of
 * either never charges twice. No answer from the processor leaves the payment
 * `unknown`; it is then only ever read back, never sent again.
 */
export async function chargeOrders(prisma: PrismaClient, input: ChargeInput): Promise<PaymentSummary> {
  const key = requireKey(input.idempotencyKey)
  const db = guarded(prisma)
  await requireCards(db)
  const orderIds = idList(input.orderIds).sort()
  const reserved = await transaction(prisma, async (tx) => {
    await locks.key(tx, `payment:${key}`)
    const prior = await tx.payment.findUnique({ where: { idempotencyKey: key }, select: { id: true } })
    if (prior) return { id: prior.id, fresh: false }
    const orders = await payableOrders(tx, input.session, orderIds)
    if (input.expectCustomerId && orders.some((o) => o.customerId !== input.expectCustomerId)) throw new CommandError('One of those orders was not found.')
    const owing = orders.filter((o) => o.balanceAmount > 0)
    if (!owing.length) throw new CommandError('Nothing is owed on those orders.')
    const customerId = owing[0].customerId
    await locks.customer(tx, customerId)
    const card = await tx.savedCard.findFirst({ where: { customerId, status: 'active', ...(input.cardId ? { id: cleanText(input.cardId, 64) } : {}) }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] })
    if (!card) throw new CommandError('This customer has no card on file.')
    // One card charge at a time per order: a second while the first is undecided could take the money twice.
    const busy = await tx.payment.findFirst({ where: { tender: 'card_on_file', status: { in: OPEN }, allocations: { some: { orderId: { in: owing.map((o) => o.id) } } } }, select: { number: true } })
    if (busy) throw new CommandError(`A card charge for these orders is still being confirmed (${busy.number}). Check it before charging again.`)
    const settings = await getSettings(tx)
    const tip = settings.tipsEnabled ? wholeAmount(input.tipAmount ?? 0, 'The tip', { max: 100_000 }) : 0
    // An earlier failed charge for the same orders stops retrying: this one replaces it.
    await tx.payment.updateMany({ where: { tender: 'card_on_file', status: 'failed', nextRetryAt: { not: null }, allocations: { some: { orderId: { in: owing.map((o) => o.id) } } } }, data: { nextRetryAt: null } })
    const provider = await tx.paymentProvider.findUnique({ where: { code: STRIPE_CODE }, select: { id: true } })
    const payment = await tx.payment.create({ data: {
      number: `P${await nextNumber(tx, 'payment', 100001)}`, providerId: provider?.id ?? null, tender: 'card_on_file', purpose: 'order', status: 'pending', amount: owing.reduce((n, o) => n + o.balanceAmount, 0) + tip, tipAmount: tip, currencyCode: settings.currencyCode, customerId,
      savedCardId: card.id, idempotencyKey: key, takenById: input.takenById ?? null, locationId: owing[0].currentLocationId ?? owing[0].intakeLocationId, attempt: 1,
      allocations: { create: owing.map((o) => ({ orderId: o.id, amount: o.balanceAmount })) },
    } })
    return { id: payment.id, fresh: true }
  })
  if (reserved.fresh) await sendCharge(prisma, reserved.id)
  return paymentSummary(prisma, reserved.id)
}

/** The one place a saved card is charged. Only ever called for a payment that has just been moved to `pending` for this attempt. */
async function sendCharge(prisma: PrismaClient, paymentId: string) {
  const db = guarded(prisma)
  const p = await db.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { savedCard: true, allocations: { include: { order: { select: { ticketNumber: true } } } } } })
  if (p.status !== 'pending' || p.tender !== 'card_on_file' || !p.savedCard) return
  const settings = await getSettings(db)
  try {
    const adapter = await adapterFor(db, STRIPE_CODE, 'capturePaymentFunction')
    const state = await adapter.capturePaymentFunction({ amount: p.amount, currency: p.currencyCode, providerCustomerId: p.savedCard.providerCustomerId, paymentMethodId: p.savedCard.providerPaymentMethodId, description: `${settings.name || 'Dry cleaning'}: order ${p.allocations.map((a) => a.order.ticketNumber).join(', ')}`, metadata: { paymentId: p.id, number: p.number, attempt: String(p.attempt) }, idempotencyKey: `dc-charge:${p.id}:${p.attempt}` })
    await applyState(prisma, p.id, state)
  } catch (error) {
    if (error instanceof ProviderError && error.definite) return applyState(prisma, p.id, { status: 'failed', amount: null, currency: null, paymentId: '', failureCode: error.code || 'refused', failureMessage: error.message })
    // No clear answer: the card may have been charged. Never sent again; read back by `settlePayment` and the job.
    await db.payment.updateMany({ where: { id: p.id, status: 'pending' }, data: { status: 'unknown', failureCode: 'no_answer', failureMessage: 'The card processor did not answer. Checking before anything else is charged.' } })
    console.error('[dry-cleaner] card charge outcome unknown', p.number, error instanceof Error ? error.message : 'unknown')
  }
}

/** Counter: charge the card on file for these orders. */
export async function chargeCardOnFile(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[]; cardId?: string | null; idempotencyKey: string }) {
  const actor = requireStaff(session, 'canTakePayments')
  return chargeOrders(prisma, { ...input, session, takenById: actor.userId })
}

/**
 * Tries a failed saved-card charge again as a new attempt of the same payment.
 * Cancelled instead when the orders no longer owe that money (paid another way).
 */
export async function retryCharge(prisma: PrismaClient, paymentId: string): Promise<PaymentSummary> {
  const db = guarded(prisma)
  const seen = await db.payment.findUnique({ where: { id: paymentId }, include: { allocations: { select: { orderId: true } } } })
  if (!seen) throw new CommandError('That payment was not found.')
  if (!(await db.paymentProvider.findUnique({ where: { code: STRIPE_CODE } }))?.isInstalled) return paymentSummary(prisma, seen.id)
  await requireCards(db)
  const go = await transaction(prisma, async (tx) => {
    await locks.orders(tx, seen.allocations.map((a) => a.orderId))
    if (seen.customerId) await locks.customer(tx, seen.customerId)
    await locks.payment(tx, seen.id)
    const p = await tx.payment.findUniqueOrThrow({ where: { id: seen.id }, include: { allocations: { include: { order: true } }, savedCard: true } })
    if (p.status !== 'failed' || p.tender !== 'card_on_file') return false
    const stale = p.allocations.some((a) => a.order.balanceAmount < a.amount || ['cancelled', 'disposed'].includes(a.order.status) || a.order.invoiceId || a.order.postedToAccountAt)
    const card = p.savedCard?.status === 'active' ? p.savedCard : p.customerId ? await tx.savedCard.findFirst({ where: { customerId: p.customerId, status: 'active' }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }] }) : null
    if (stale || !card) { await tx.payment.update({ where: { id: p.id }, data: { nextRetryAt: null, ...(stale ? { status: 'cancelled', failureMessage: 'No longer owed.' } : {}) } }); return false }
    if (await tx.payment.count({ where: { id: { not: p.id }, tender: 'card_on_file', status: { in: OPEN }, allocations: { some: { orderId: { in: p.allocations.map((a) => a.orderId) } } } } })) return false
    // A new attempt forgets the last attempt's processor id, so a later read-back never reads the old answer.
    await tx.payment.update({ where: { id: p.id }, data: { status: 'pending', attempt: p.attempt + 1, providerPaymentId: '', savedCardId: card.id, failureCode: '', failureMessage: '', nextRetryAt: null } })
    return true
  })
  if (go) await sendCharge(prisma, seen.id)
  return paymentSummary(prisma, seen.id)
}

export async function retryCardCharge(prisma: PrismaClient, session: Session | undefined, input: { paymentId: string }) {
  requireStaff(session, 'canTakePayments')
  return retryCharge(prisma, cleanText(input.paymentId, 64))
}

/** After an order is marked ready: charge the card on file when the store's setting says so. Never throws; a failure is a failed payment with a pay link. */
export async function autoChargeReady(prisma: PrismaClient, orderIds: string[]) {
  try {
    const db = guarded(prisma)
    const settings = await getSettings(db)
    if (settings.autoChargeOnReady === 'never' || !orderIds.length) return
    const orders = await db.order.findMany({ where: { id: { in: orderIds }, status: 'ready', balanceAmount: { gt: 0 }, invoiceId: null, postedToAccountAt: null, businessAccountId: null, needsDetail: false, ...(settings.autoChargeOnReady === 'delivery_only' ? { channel: { not: 'counter' } } : {}), customer: { savedCards: { some: { status: 'active' } }, autoChargeScope: { not: 'none' } } }, select: { id: true, customerId: true, readyAt: true, channel: true, customer: { select: { autoChargeScope: true } } } })
    // Saving a card is not consent to charge it: only a customer who agreed to automatic charges (and for this kind of order) is charged.
    const allowed = orders.filter((o) => mayChargeAutomatically(o.customer, o.channel, settings.autoChargeOnReady))
    if (!allowed.length) return
    const { cardsOn } = await import('./cards')
    if (!(await cardsOn(db))) return
    for (const o of allowed) await chargeOrders(prisma, { orderIds: [o.id], idempotencyKey: `auto-ready:${o.id}:${o.readyAt?.getTime() ?? 0}` }).catch((error) => console.error('[dry-cleaner] charge on ready failed', error instanceof Error ? error.message : 'unknown'))
  } catch (error) {
    console.error('[dry-cleaner] charge on ready failed', error instanceof Error ? error.message : 'unknown')
  }
}

// ── Customer's own payments ─────────────────────────────────────────────────

/** Signed-in customer: pay ready orders with the card on file, a new card (pay page) or account credit. */
export async function payMyOrders(prisma: PrismaClient, session: Session | undefined, input: { orderIds: string[]; method: string; tipAmount?: number | null; cardId?: string | null; idempotencyKey?: string | null }) {
  const db = guarded(prisma)
  const { customer } = await cardCustomer(db, session)
  const method = cleanText(input.method, 30)
  // `appliedAmount` is what this payment took (for credit: how much credit was used), `remainingAmount` what is still owed on those orders.
  const withTotals = (p: PaymentSummary) => ({ ...p, appliedAmount: p.amount, remainingAmount: p.orders.reduce((n, o) => n + Math.max(o.balanceAmount, 0), 0) })
  if (method === 'card_on_file') return withTotals(await chargeOrders(prisma, { orderIds: input.orderIds, cardId: input.cardId, idempotencyKey: requireKey(input.idempotencyKey), expectCustomerId: customer.id, tipAmount: input.tipAmount }))
  if (method === 'card_online') return openOrderCheckout(prisma, { orderIds: input.orderIds, expectCustomerId: customer.id, tipAmount: input.tipAmount, successPath: '/account/orders?paid={CHECKOUT_SESSION_ID}', cancelPath: '/account/orders' })
  if (method === 'account_credit') return withTotals(await payWithCredit(prisma, { orderIds: input.orderIds, customerId: customer.id, idempotencyKey: requireKey(input.idempotencyKey) }))
  throw new CommandError('Choose how to pay.')
}

/** Pays orders from the customer's prepaid credit, as far as the credit goes. */
async function payWithCredit(prisma: PrismaClient, input: { orderIds: string[]; customerId: string; idempotencyKey: string }): Promise<PaymentSummary> {
  const outbox: Outbox = []
  const id = await transaction(prisma, async (tx) => {
    await locks.key(tx, `payment:${input.idempotencyKey}`)
    const prior = await tx.payment.findUnique({ where: { idempotencyKey: input.idempotencyKey }, select: { id: true } })
    if (prior) return prior.id
    const orders = await payableOrders(tx, undefined, idList(input.orderIds).sort())
    if (orders.some((o) => o.customerId !== input.customerId)) throw new CommandError('One of those orders was not found.')
    const { takeCounterPayment } = await import('./payments')
    await locks.customer(tx, input.customerId)
    const balance = (await tx.creditEntry.aggregate({ where: { customerId: input.customerId }, _sum: { amount: true } }))._sum.amount ?? 0
    const due = orders.reduce((n, o) => n + Math.max(o.balanceAmount, 0), 0)
    if (balance <= 0) throw new CommandError('You have no credit to pay with.')
    const taken = await takeCounterPayment(tx, null, await getSettings(tx), orders, { tender: 'account_credit', amount: Math.min(balance, due), idempotencyKey: input.idempotencyKey }, outbox)
    return taken.paymentId
  })
  await flush(prisma, outbox)
  return paymentSummary(prisma, id)
}

export async function buyCredit(prisma: PrismaClient, session: Session | undefined, input: { amount: number }) {
  const { customer } = await cardCustomer(guarded(prisma), session)
  await providerCustomerId(prisma, customer.id).catch(() => null)
  return openCreditCheckout(prisma, { customerId: customer.id, amount: input.amount, successPath: '/account/credit?paid={CHECKOUT_SESSION_ID}', cancelPath: '/account/credit' })
}

// ── Refunds read-back (the sending side is in refunds.ts) ───────────────────

/** Reads undecided card refunds of a payment back from the processor. */
export async function settleRefunds(prisma: PrismaClient, paymentId: string) {
  const { settleRefundsOf } = await import('./refunds')
  await settleRefundsOf(prisma, paymentId)
}
