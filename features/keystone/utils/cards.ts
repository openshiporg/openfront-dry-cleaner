import type { PrismaClient } from '@prisma/client'

import { has, type Session } from '../access'
import { getPaymentAdapter, type PaymentAdapter } from '../../integrations/payment'
import { createCardSetupSession, createStripeCustomer, detachPaymentMethod, readCardSetup, stripeConfigured, type SavedCardDetails } from '../../integrations/payment/stripe'
import { siteOrigin } from '../../shared/site-origin'
import { CommandError, audit, cleanText, getSettings, guarded, locks, transaction, type Db } from './business'

export const STRIPE_CODE = 'pp_stripe'

/** Cards work when the secret key is set and the owner has not switched the provider off. Screens hide card buttons otherwise. */
export async function cardsOn(db: Db) {
  if (!stripeConfigured()) return false
  const provider = await db.paymentProvider.findUnique({ where: { code: STRIPE_CODE }, select: { isInstalled: true } })
  return provider?.isInstalled !== false
}

export async function requireCards(db: Db) {
  if (!(await cardsOn(db))) throw new CommandError('Card payments are not connected for this store.')
}

/** The adapter a provider row selects for one operation. The row can only name a code this repository ships. */
export async function adapterFor(db: Db, providerCode: string, operation: keyof PaymentAdapter): Promise<PaymentAdapter> {
  const provider = await db.paymentProvider.findUnique({ where: { code: providerCode } })
  const selected = provider ? String(provider[operation] || '') : ''
  const registration = getPaymentAdapter(selected)
  if (!provider || provider.isInstalled === false || !registration) throw new CommandError('That payment provider is not available.')
  return registration.load()
}

/** Links need a full address: Stripe sends the customer back to it. */
export function returnUrl(path: string) {
  const origin = siteOrigin()
  if (!origin) throw new CommandError('Set the public address of this site (APP_URL) before taking cards online.')
  return `${origin}${path}`
}

/** The customer a card command acts for: staff name one, a signed-in customer is their own. */
export async function cardCustomer(db: Db, session: Session | undefined, customerId?: string | null) {
  if (!session || session.data.isActive === false) throw new CommandError('Sign in first.')
  const staff = has(session, 'canAccessDashboard') && (has(session, 'canTakePayments') || has(session, 'canManageCustomers'))
  const customer = staff && customerId ? await db.customer.findUnique({ where: { id: cleanText(customerId, 64) } }) : await db.customer.findUnique({ where: { userId: session.itemId } })
  if (!customer || !customer.isActive) throw new CommandError(staff ? 'Choose a customer.' : 'Your login has no customer profile yet.')
  return { customer, staff }
}

/** The customer's id at the card processor, created the first time it is needed. */
export async function providerCustomerId(prisma: PrismaClient, customerId: string) {
  const db = guarded(prisma)
  const customer = await db.customer.findUniqueOrThrow({ where: { id: customerId }, select: { id: true, stripeCustomerId: true, email: true, phone: true, firstName: true, lastName: true } })
  if (customer.stripeCustomerId) return customer.stripeCustomerId
  // The call is keyed by our customer id, so two tabs get the same processor customer.
  const id = await createStripeCustomer({ ownerKey: customer.id, email: customer.email || undefined, phone: customer.phone || undefined, name: `${customer.firstName} ${customer.lastName}`.trim() || undefined })
  await db.customer.updateMany({ where: { id: customer.id, stripeCustomerId: '' }, data: { stripeCustomerId: id } })
  return id
}

/** Saving a card is only that: keeping it on file. Automatic charges are a separate agreement (`setAutoChargeConsent`). */
export const cardConsentText = (storeName: string) => `I allow ${storeName || 'the store'} to keep this card on file. Saving it does not allow automatic charges; the store charges it only when I am there or have separately agreed.`

/** Opens the card processor's own page to save a card. Card numbers never reach this server. */
export async function startCardSetup(prisma: PrismaClient, session: Session | undefined, input: { customerId?: string | null; returnPath?: string | null } = {}) {
  const db = guarded(prisma)
  const { customer, staff } = await cardCustomer(db, session, input.customerId)
  await requireCards(db)
  const back = /^\/[A-Za-z0-9/_-]{0,120}$/.test(input.returnPath ?? '') ? input.returnPath! : staff ? `/dashboard/platform/customers/${customer.id}` : '/account/cards'
  const success = returnUrl(`${back}?card_setup={CHECKOUT_SESSION_ID}`)
  const settings = await getSettings(db)
  const page = await createCardSetupSession({ providerCustomerId: await providerCustomerId(prisma, customer.id), successUrl: success, cancelUrl: returnUrl(back), metadata: { purpose: 'card_setup', customerId: customer.id } })
  return { url: page.url, setupId: page.id, consentText: cardConsentText(settings.name) }
}

/** Stores the card a finished setup page saved. Called from the return page and from the webhook; both read the page back from the processor. */
export async function saveCardFromSetup(prisma: PrismaClient, setupId: string, expectCustomerId?: string) {
  let details: SavedCardDetails | null
  try { details = await readCardSetup(cleanText(setupId, 200)) } catch { throw new CommandError('We could not read the card page. Try again in a moment.') }
  if (!details) return null
  const customerId = details.metadata.customerId
  if (details.metadata.purpose !== 'card_setup' || !customerId || (expectCustomerId && customerId !== expectCustomerId)) throw new CommandError('That card page belongs to someone else.')
  return transaction(prisma, async (tx) => {
    await locks.customer(tx, customerId)
    const customer = await tx.customer.findUnique({ where: { id: customerId }, select: { id: true, stripeCustomerId: true } })
    if (!customer || customer.stripeCustomerId !== details.providerCustomerId) throw new CommandError('That card page belongs to someone else.')
    const settings = await getSettings(tx)
    const existing = await tx.savedCard.findFirst({ where: { customerId, providerPaymentMethodId: details.paymentMethodId } })
    await tx.savedCard.updateMany({ where: { customerId, isDefault: true, ...(existing ? { id: { not: existing.id } } : {}) }, data: { isDefault: false } })
    const data = { brand: details.brand, last4: details.last4, expMonth: details.expMonth, expYear: details.expYear, isDefault: true, status: 'active' }
    const card = existing
      ? await tx.savedCard.update({ where: { id: existing.id }, data })
      : await tx.savedCard.create({ data: { ...data, customerId, provider: 'stripe', providerCustomerId: details.providerCustomerId, providerPaymentMethodId: details.paymentMethodId, consentAt: new Date(), consentText: cardConsentText(settings.name) } })
    if (!existing) await audit(tx, { action: 'card_saved', subjectKind: 'Customer', subjectId: customerId, after: { cardId: card.id, brand: card.brand, last4: card.last4 } })
    return { cardId: card.id, brand: card.brand, last4: card.last4, expMonth: card.expMonth, expYear: card.expYear, isDefault: true, customerId }
  })
}

export async function confirmCardSetup(prisma: PrismaClient, session: Session | undefined, input: { setupId: string; customerId?: string | null }) {
  const { customer } = await cardCustomer(guarded(prisma), session, input.customerId)
  const card = await saveCardFromSetup(prisma, input.setupId, customer.id)
  if (!card) throw new CommandError('The card was not saved. Open the card page again and finish it.')
  return card
}

/** Removes a saved card here first, then at the processor. A card with a charge still being decided cannot be removed. */
export async function removeCard(prisma: PrismaClient, session: Session | undefined, input: { cardId: string; customerId?: string | null }) {
  const { customer } = await cardCustomer(guarded(prisma), session, input.customerId)
  const removed = await transaction(prisma, async (tx) => {
    await locks.customer(tx, customer.id)
    const card = await tx.savedCard.findFirst({ where: { id: cleanText(input.cardId, 64), customerId: customer.id, status: { not: 'removed' } } })
    if (!card) throw new CommandError('That card was not found.')
    if (await tx.payment.count({ where: { savedCardId: card.id, status: { in: ['pending', 'unknown'] } } })) throw new CommandError('A charge on this card is still being confirmed. Try again in a few minutes.')
    await tx.savedCard.update({ where: { id: card.id }, data: { status: 'removed', isDefault: false } })
    // Scheduled retries on this card stop.
    await tx.payment.updateMany({ where: { savedCardId: card.id, status: 'failed', nextRetryAt: { not: null } }, data: { nextRetryAt: null } })
    if (card.isDefault) {
      const next = await tx.savedCard.findFirst({ where: { customerId: customer.id, status: 'active' }, orderBy: { createdAt: 'desc' }, select: { id: true } })
      if (next) await tx.savedCard.update({ where: { id: next.id }, data: { isDefault: true } })
    }
    await audit(tx, { actorId: session?.itemId, action: 'card_removed', subjectKind: 'Customer', subjectId: customer.id, before: { cardId: card.id, brand: card.brand, last4: card.last4 } })
    return card
  })
  // Already unusable here; the processor copy is tidied up when it answers.
  await detachPaymentMethod(removed.providerPaymentMethodId).catch((error) => console.error('[dry-cleaner] card detach failed', error instanceof Error ? error.message : 'unknown'))
  return { cardId: removed.id, removed: true }
}

export async function customerCards(db: Db, customerId: string) {
  return db.savedCard.findMany({ where: { customerId, status: 'active' }, select: { id: true, brand: true, last4: true, expMonth: true, expYear: true, isDefault: true, consentAt: true }, orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }], take: 10 })
}
