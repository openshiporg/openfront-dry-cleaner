import { createHash } from 'node:crypto'

import type { Prisma, PrismaClient, StoreSettings } from '@prisma/client'

import type { Session } from '../access'
import { CommandError, audit, cleanText, getSettings, guarded, requireStaff, transaction, type Tx } from './business'
import { asPolicyState, policyKeys, withEditedPolicies, type PolicyKey } from './policy-state'

/**
 * The wording a business shows its customers: terms, privacy, claims rules,
 * the unclaimed-garment notice, and the words next to the text-message and
 * automatic-charge checkboxes. Onboarding writes usable starting wording filled
 * with the business's own details; the merchant edits it (nothing here is
 * legal advice, and the text says only what the product does). Where a rule
 * depends on local law or a number the merchant must choose, the text has a
 * marked fill-in line instead of an invented claim.
 *
 * Default wording is never consent: texts and automatic charges stay opt-in,
 * and disposal stays blocked until a manager confirms the rules.
 */

export type PolicyFacts = {
  name: string; phone: string; email: string; address: string; hours: string
  unclaimedAfterDays: number; reminderDays: number[]
}

const hash = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16)
const list = (days: number[]) => (days.length ? days.join(', ') : '[reminder days]')
const contact = (f: PolicyFacts) => [f.phone && `phone ${f.phone}`, f.email && `email ${f.email}`, f.address && `in person at ${f.address}`].filter(Boolean).join(', ') || '[how customers reach you]'

/** The shipped wording. Each text is written with the business's details; fill-in lines are in square brackets. */
export function defaultPolicies(f: PolicyFacts): Record<PolicyKey, string> {
  const who = f.name || 'The store'
  return {
    termsText: [
      `Terms of service: ${who}`,
      `These terms cover the cleaning, laundry and alteration services ${who} provides, and your use of this website.`,
      `1. Your order. We clean or repair the items you hand us as described on your ticket. Your ticket shows what we received, the price, and when it should be ready (${f.hours ? `we are open ${f.hours}` : 'see our hours on the contact page'}).`,
      '2. Prices. Prices are those shown when you place your order. Items that need specialist care or a quote are priced after we see them, and we tell you before we go ahead.',
      '3. Payment. You pay when you collect your order unless you have arranged otherwise. If you save a card with us, it is used for an automatic charge only if you have separately agreed to that.',
      '4. Care and results. We follow the care label and our professional judgement. Some stains, wear and damage already present cannot be removed or may show more after cleaning. We note the condition of your items when we receive them.',
      '5. Claims. If something goes wrong with your items, see our claims rules.',
      `6. Items left with us. If an order is not collected, see the notice about uncollected garments. Waiting period: ${f.unclaimedAfterDays || '[number of days]'} days after the ready date, unless your local rules say otherwise: [your state or region's rule].`,
      `7. Contact. ${contact(f)}.`,
      '[Anything else your business needs to say here: edit this text in Settings.]',
    ].join('\n\n'),
    privacyPolicyText: [
      `Privacy policy: ${who}`,
      `This explains what ${who} keeps about you and why.`,
      'What we keep: your name, phone number, email, addresses for pickup and delivery, your orders and what is on them, your preferences, payments and the messages we send you. Card numbers are never stored by us: a card is saved with our payment processor, and we keep only its brand, last four digits and expiry.',
      'Why: to take and return your orders, charge and refund payments, tell you when your order is ready, and keep our records.',
      'Messages: order messages are sent by email, and by text only if you have said yes to texts. You can stop texts at any time from your account or by telling us.',
      'Who sees it: our staff, our payment processor, and the companies that send our texts and emails for us. We do not sell your details. [Add anyone else your business shares data with.]',
      `How long: we keep order and payment records as long as the law or our accounts require. [Your retention period.]`,
      `Your choices: ask us to see, correct or delete your details. ${contact(f)}.`,
    ].join('\n\n'),
    claimPolicyText: [
      `Claims: ${who}`,
      'If an item is damaged or lost while in our care, tell us as soon as you can. You can report a problem from your order page or contact us.',
      'Claim window: tell us within [number of days] days of collecting your order.',
      'How a claim is looked at: we review the item and our records, and may ask for photos or the item itself. We then make an offer or tell you why we cannot.',
      'How a claim is valued: a lost or damaged item is valued by its replacement cost, adjusted for its age and condition. Our manager decides the amount and shows you how it was worked out.',
      'How a claim is settled: by store credit, or by refund to the card or payment used, or another way we agree with you. You can accept or decline an offer.',
      'Limit of liability: [your limit, if you have one. Leave this out if you do not].',
      `Questions: ${contact(f)}.`,
    ].join('\n\n'),
    unclaimedNoticeText: [
      `Items not collected within ${f.unclaimedAfterDays || '[number of days]'} days of the ready date may be donated, sold or discarded, as the rules where we are allow: [your state or region's rule].`,
      `We remind you ${f.reminderDays.length ? `after ${list(f.reminderDays)} days` : 'before then'}, and write to you once more before we do anything.`,
      `To collect or ask us to hold your order, contact us: ${contact(f)}.`,
    ].join(' '),
    smsConsentText: `Yes, text me about my orders from ${who}: when they are ready, pickup and delivery times and receipts. Message and data rates may apply. Reply STOP to stop. I can change this any time in my account.`,
    autoChargeConsentText: `I allow ${who} to charge my saved card automatically for my orders when they are ready, for the amount shown on my order. I can withdraw this at any time in my account or by telling the store. Saving a card alone does not allow this.`,
  }
}

/** The facts the texts are written from, read from settings and the first location. */
export async function policyFacts(tx: Tx | PrismaClient, settings: StoreSettings): Promise<PolicyFacts> {
  const loc = await tx.location.findFirst({ where: { isActive: true, kind: { not: 'plant' } }, orderBy: { createdAt: 'asc' }, select: { address1: true, city: true, region: true, postalCode: true, phone: true } })
  const open = Object.entries((settings.hours ?? {}) as Record<string, { open: string; close: string } | null>).filter(([, h]) => h)
  const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  const hours = open.length ? `${open.map(([d]) => names[Number(d)]).join(', ')} ${open[0][1]!.open} to ${open[0][1]!.close}` : ''
  return {
    name: settings.name, phone: loc?.phone || settings.phone, email: settings.email, address: [loc?.address1, loc?.city, loc?.region, loc?.postalCode].filter(Boolean).join(', '), hours,
    unclaimedAfterDays: settings.unclaimedAfterDays, reminderDays: (Array.isArray(settings.pickupReminderDays) ? settings.pickupReminderDays : []).map(Number).filter((d) => Number.isInteger(d) && d > 0),
  }
}

/**
 * Writes the shipped wording into every text that is empty and not edited, or
 * still the wording a previous seed wrote. A text a person changed (or cleared)
 * is never touched. Returns the keys it wrote.
 */
export async function seedPolicyTexts(tx: Tx, settings: StoreSettings, facts: PolicyFacts, opts: { actorId?: string | null; refresh?: boolean } = {}): Promise<PolicyKey[]> {
  const wording = defaultPolicies(facts)
  const state = asPolicyState(settings.policyTextState)
  const data: Record<string, unknown> = {}
  const nextState = { ...state }
  const wrote: PolicyKey[] = []
  for (const key of policyKeys) {
    const current = String(settings[key] ?? '')
    const mark = state[key]
    // The old built-in sentence counts as "never written by a person": it is replaced, not kept.
    const untouched = mark === undefined ? current === '' || current === LEGACY_UNCLAIMED : mark !== 'edited' && (opts.refresh ? current === '' || mark === hash(current) : current === '')
    if (!untouched) continue
    // Already the wording this would write: nothing to rewrite.
    if (current === wording[key] && mark === hash(current)) continue
    data[key] = wording[key]
    nextState[key] = hash(wording[key])
    wrote.push(key)
  }
  if (!wrote.length) return wrote
  await tx.storeSettings.update({ where: { id: 1 }, data: { ...data, policyTextState: nextState as Prisma.InputJsonValue } })
  return wrote
}

const LEGACY_UNCLAIMED = 'Items not collected within 90 days of the ready date may be disposed of as the law allows.'

/** Staff: the six texts, whether each is still the shipped wording, and the two optional links. */
export async function policyTexts(prisma: PrismaClient, session: Session | undefined) {
  requireStaff(session, 'canManageSettings')
  const s = await getSettings(guarded(prisma))
  const state = asPolicyState(s.policyTextState)
  return {
    texts: Object.fromEntries(policyKeys.map((k) => [k, { text: String(s[k] ?? ''), edited: state[k] === 'edited', isShippedWording: state[k] !== undefined && state[k] !== 'edited' && state[k] === hash(String(s[k] ?? '')) }])),
    termsUrl: s.termsUrl, privacyPolicyUrl: s.privacyPolicyUrl, updatedAt: s.policyTextsUpdatedAt?.toISOString() ?? null,
    note: 'This wording is a starting point written from your details. Read it, change what does not fit, and fill the [bracketed] lines.',
  }
}

export type PolicyInput = Partial<Record<PolicyKey, string | null>> & { termsUrl?: string | null; privacyPolicyUrl?: string | null }

const cleanUrl = (value: unknown, label: string) => {
  const v = cleanText(value, 500)
  if (!v) return ''
  try { const u = new URL(v); if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('x'); return u.href } catch { throw new CommandError(`${label} must be a full web address starting with https://`) }
}

/** The merchant edits the wording. A text that is sent is theirs from then on (including an empty one). Stamps who and when. */
export async function savePolicyTexts(prisma: PrismaClient, session: Session | undefined, input: PolicyInput) {
  const actor = requireStaff(session, 'canManageSettings')
  return transaction(prisma, async (tx) => {
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', 'dc-setup', 'policies')
    const s = await getSettings(tx)
    const data: Prisma.StoreSettingsUncheckedUpdateInput = {}
    const changed: PolicyKey[] = []
    for (const key of policyKeys) {
      if (input[key] == null) continue
      const text = cleanText(input[key], 20_000)
      if (text !== s[key]) { (data as Record<string, unknown>)[key] = text; changed.push(key) }
    }
    if (input.termsUrl !== undefined && input.termsUrl !== null) data.termsUrl = cleanUrl(input.termsUrl, 'The terms link')
    if (input.privacyPolicyUrl !== undefined && input.privacyPolicyUrl !== null) data.privacyPolicyUrl = cleanUrl(input.privacyPolicyUrl, 'The privacy link')
    if (changed.length) { data.policyTextState = withEditedPolicies(s.policyTextState, changed) as Prisma.InputJsonValue; data.policyTextsUpdatedAt = new Date(); data.policyTextsUpdatedById = actor.userId }
    if (!Object.keys(data).length) return { changed: [] as string[] }
    await tx.storeSettings.update({ where: { id: 1 }, data })
    await audit(tx, { actorId: actor.userId, action: 'policy_texts_saved', subjectKind: 'StoreSettings', subjectId: '1', after: { changed, links: Object.keys(data).filter((k) => k.endsWith('Url')) } })
    return { changed }
  })
}

/** Puts one text back to the shipped wording (made from the business's details as they are now). */
export async function resetPolicyText(prisma: PrismaClient, session: Session | undefined, input: { key: string }) {
  const actor = requireStaff(session, 'canManageSettings')
  const key = cleanText(input.key, 40) as PolicyKey
  if (!policyKeys.includes(key)) throw new CommandError('Choose which text to reset.')
  return transaction(prisma, async (tx) => {
    const s = await getSettings(tx)
    const text = defaultPolicies(await policyFacts(tx, s))[key]
    await tx.storeSettings.update({ where: { id: 1 }, data: { [key]: text, policyTextState: { ...asPolicyState(s.policyTextState), [key]: hash(text) } as Prisma.InputJsonValue, policyTextsUpdatedAt: new Date(), policyTextsUpdatedById: actor.userId } })
    await audit(tx, { actorId: actor.userId, action: 'policy_text_reset', subjectKind: 'StoreSettings', subjectId: '1', after: { key } })
    return { key, text }
  })
}

/** Re-runs the seed: fills empty texts that were never edited, and refreshes ones still on the shipped wording. Never overwrites an edit. */
export async function reseedPolicyTexts(prisma: PrismaClient, session: Session | undefined) {
  const actor = requireStaff(session, 'canManageSettings')
  return transaction(prisma, async (tx) => {
    const s = await getSettings(tx)
    const wrote = await seedPolicyTexts(tx, s, await policyFacts(tx, s), { actorId: actor.userId, refresh: true })
    return { seeded: wrote }
  })
}

/** What the storefront shows, and the words stored with a consent. */
export const publicPolicies = (s: StoreSettings) => ({
  termsText: s.termsText, privacyPolicyText: s.privacyPolicyText, claimPolicyText: s.claimPolicyText, unclaimedNoticeText: s.unclaimedNoticeText,
  smsConsentText: s.smsConsentText, autoChargeConsentText: s.autoChargeConsentText, termsUrl: s.termsUrl, privacyPolicyUrl: s.privacyPolicyUrl,
})
