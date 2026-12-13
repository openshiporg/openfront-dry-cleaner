import { createHash } from 'node:crypto'

import type { Prisma, PrismaClient, StoreSettings } from '@prisma/client'

import type { Session } from '../access'
import { CommandError, audit, cleanText, getSettings, guarded, requireStaff, transaction, type Db } from './business'
import { cardCustomer } from './cards'

/**
 * Consent, kept as records. Texts are opt-in (`smsOptIn` starts false, with when,
 * where and the words shown). Saving a card is not consent to charge it: that is
 * `autoChargeScope`, given by the customer (or by staff with the customer present,
 * with a note) and withdrawn the same way. Default wording is never consent.
 */

export const SMS_SOURCES = ['pickup_form', 'account', 'counter', 'staff_entry'] as const
export type SmsSource = (typeof SMS_SOURCES)[number]
export const AUTO_SCOPES = ['delivery_only', 'always'] as const

/** An id for a piece of wording: the customer sends back the id of what they were shown, so a change in between is caught. */
export const textId = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** The fields to write when someone says yes or no to texts. `already` is the customer's current choice (a repeat yes keeps its first record). */
export function smsConsentData(settings: Pick<StoreSettings, 'smsConsentText'>, optIn: boolean, source: SmsSource, already?: { smsOptIn: boolean } | null): Prisma.CustomerUncheckedUpdateInput {
  if (!optIn) return already?.smsOptIn === false ? {} : { smsOptIn: false, smsOptOutAt: new Date() }
  if (already?.smsOptIn) return {}
  return { smsOptIn: true, smsConsentAt: new Date(), smsConsentSource: source, smsConsentText: settings.smsConsentText, smsOptOutAt: null }
}

const asSource = (value: unknown, allowed: readonly SmsSource[], fallback: SmsSource): SmsSource => (allowed.includes(value as SmsSource) ? (value as SmsSource) : fallback)

/** Customer: say yes or no to texts. `optIn: false` is the unsubscribe on the account page. */
export async function setMySmsConsent(prisma: PrismaClient, session: Session | undefined, input: { optIn: boolean }) {
  const db = guarded(prisma)
  const { customer } = await cardCustomer(db, session)
  const settings = await getSettings(db)
  const data = smsConsentData(settings, Boolean(input.optIn), 'account', customer)
  if (Object.keys(data).length) {
    await transaction(prisma, async (tx) => {
      await tx.customer.update({ where: { id: customer.id }, data })
      await audit(tx, { action: input.optIn ? 'sms_consent_given' : 'sms_consent_withdrawn', subjectKind: 'Customer', subjectId: customer.id, after: { source: 'account' } })
    })
  }
  return { customerId: customer.id, smsOptIn: Boolean(input.optIn), smsConsentText: input.optIn ? settings.smsConsentText : '' }
}

/** Staff: record a customer's text consent (said at the counter, or typed in from a paper form), or switch texts off for them. */
export async function setCustomerSmsConsent(prisma: PrismaClient, session: Session | undefined, input: { customerId: string; optIn: boolean; source?: string | null; note?: string | null }) {
  const actor = requireStaff(session, 'canManageOrders', 'canManageCustomers', 'canTakePayments')
  const db = guarded(prisma)
  const customer = await db.customer.findUnique({ where: { id: cleanText(input.customerId, 64) } })
  if (!customer) throw new CommandError('Choose a customer.')
  const settings = await getSettings(db)
  const source = asSource(input.source, ['counter', 'staff_entry'], 'counter')
  const data = smsConsentData(settings, Boolean(input.optIn), source, customer)
  if (Object.keys(data).length) {
    await transaction(prisma, async (tx) => {
      await tx.customer.update({ where: { id: customer.id }, data })
      await audit(tx, { actorId: actor.userId, action: input.optIn ? 'sms_consent_given' : 'sms_consent_withdrawn', subjectKind: 'Customer', subjectId: customer.id, after: { source, note: cleanText(input.note, 300) } })
    })
  }
  return { customerId: customer.id, smsOptIn: Boolean(input.optIn), smsConsentSource: input.optIn ? (customer.smsOptIn ? customer.smsConsentSource : source) : customer.smsConsentSource }
}

const scopeOf = (value: unknown) => {
  const v = cleanText(value, 20)
  if (v === 'none' || v === '') return 'none' as const
  if ((AUTO_SCOPES as readonly string[]).includes(v)) return v as 'delivery_only' | 'always'
  throw new CommandError('Choose when the card may be charged automatically.')
}

async function writeAutoConsent(prisma: PrismaClient, customerId: string, scope: 'none' | 'delivery_only' | 'always', how: { source: 'account' | 'staff'; actorId?: string | null; note?: string | null; textId?: string | null }) {
  return transaction(prisma, async (tx) => {
    const settings = await getSettings(tx)
    const before = await tx.customer.findUniqueOrThrow({ where: { id: customerId }, select: { autoChargeScope: true } })
    if (scope === 'none') {
      if (before.autoChargeScope === 'none') return { customerId, autoChargeScope: 'none', changed: false }
      await tx.customer.update({ where: { id: customerId }, data: { autoChargeScope: 'none', autoChargeConsentAt: null, autoChargeConsentText: '', autoChargeConsentSource: 'none', autoChargeConsentNote: '', autoChargeConsentById: null } })
      await audit(tx, { actorId: how.actorId ?? null, action: 'auto_charge_consent_withdrawn', subjectKind: 'Customer', subjectId: customerId, before: { scope: before.autoChargeScope }, after: { source: how.source, note: cleanText(how.note, 300) } })
      return { customerId, autoChargeScope: 'none', changed: true }
    }
    // The exact words the customer saw: the store's current wording, which they must have been shown (its id is sent back).
    const text = settings.autoChargeConsentText.trim()
    if (!text) throw new CommandError('This store has not set the wording for automatic charges, so it cannot be agreed to yet.')
    if (how.textId !== textId(settings.autoChargeConsentText)) throw new CommandError('The wording for automatic charges has changed. Read it again and agree to the new wording.')
    if (!(await tx.savedCard.count({ where: { customerId, status: 'active' } }))) throw new CommandError('Save a card first. Agreeing to automatic charges applies to a card on file.')
    await tx.customer.update({ where: { id: customerId }, data: { autoChargeScope: scope, autoChargeConsentAt: new Date(), autoChargeConsentText: settings.autoChargeConsentText, autoChargeConsentSource: how.source, autoChargeConsentNote: cleanText(how.note, 300), autoChargeConsentById: how.actorId ?? null } })
    await audit(tx, { actorId: how.actorId ?? null, action: 'auto_charge_consent_given', subjectKind: 'Customer', subjectId: customerId, before: { scope: before.autoChargeScope }, after: { scope, source: how.source, note: cleanText(how.note, 300), textId: how.textId } })
    return { customerId, autoChargeScope: scope, changed: true }
  })
}

/** Customer: agree to (or withdraw) automatic charges to their saved card. `textId` is the id of the wording they were shown (`publicStore.autoChargeConsentTextId`). */
export async function setAutoChargeConsent(prisma: PrismaClient, session: Session | undefined, input: { scope: string; textId?: string | null }) {
  const { customer } = await cardCustomer(guarded(prisma), session)
  return writeAutoConsent(prisma, customer.id, scopeOf(input.scope), { source: 'account', textId: input.textId })
}

/** Staff, with the customer present: the same on their behalf, with a note of how it was agreed. */
export async function setCustomerAutoChargeConsent(prisma: PrismaClient, session: Session | undefined, input: { customerId: string; scope: string; textId?: string | null; note?: string | null }) {
  const actor = requireStaff(session, 'canTakePayments', 'canManageCustomers')
  const scope = scopeOf(input.scope)
  const note = cleanText(input.note, 300)
  if (scope !== 'none' && note.length < 3) throw new CommandError('Write a note of how the customer agreed (in person, signed form...).')
  const customer = await guarded(prisma).customer.findUnique({ where: { id: cleanText(input.customerId, 64) }, select: { id: true } })
  if (!customer) throw new CommandError('Choose a customer.')
  return writeAutoConsent(prisma, customer.id, scope, { source: 'staff', actorId: actor.userId, note, textId: input.textId })
}

/** Whether an automatic charge may be made for this order's customer, given how the order came in. */
export function mayChargeAutomatically(customer: { autoChargeScope: string }, channel: string, setting: string) {
  if (setting === 'never') return false
  if (customer.autoChargeScope === 'always') return setting === 'all' || channel !== 'counter'
  if (customer.autoChargeScope === 'delivery_only') return channel !== 'counter'
  return false
}

export type { Db }
