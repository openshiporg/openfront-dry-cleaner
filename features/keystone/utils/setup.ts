import type { PrismaClient } from '@prisma/client'

import { SEEDED_ROLES, type Session } from '../access'
import { normalisePostalCode } from '../models/delivery'
import { normalisePhone } from '../models/people'
import { CommandError, audit, cleanEmail, cleanText, getSettings, guarded, requireStaff, transaction, wholeAmount, wholeNumber, type Tx } from './business'
import { stripeConfigured } from '../../integrations/payment/stripe'
import { cardsOn } from './cards'
import { MESSAGE_TEMPLATES } from './notify'
import { policyFacts, seedPolicyTexts } from './policies'
import { MANUAL_PROVIDER, STRIPE_PROVIDER } from './payments'

/**
 * First-run setup (dossier P22). The starter catalog is what a typical dry
 * cleaner sells, with the reference prices of dossier 1.1 as starting values
 * the owner edits before saving. It creates configuration only: no customers,
 * no orders.
 */

type StarterProduct = { name: string; price: number; expressPrice?: number; pricingKind?: 'piece' | 'weight' | 'quoted'; piecesPerUnit?: number; minimumWeightGrams?: number; turnaroundDays?: number; outsourced?: boolean; releaseForm?: boolean; lifeYears?: number }
type StarterSection = { kind: string; name: string; slug: string; color: string; blurb: string; products: StarterProduct[] }

export const STARTER_SECTIONS: StarterSection[] = [
  { kind: 'dry_clean', name: 'Dry cleaning', slug: 'dry-cleaning', color: '#1d4ed8', blurb: 'Suits, dresses, coats and everything with a "dry clean only" label.', products: [
    { name: 'Pants', price: 1295, lifeYears: 4 }, { name: 'Blouse', price: 1095, lifeYears: 3 }, { name: 'Skirt', price: 1025, lifeYears: 3 }, { name: 'Sweater', price: 1495, lifeYears: 4 },
    { name: 'Tie', price: 895, lifeYears: 2 }, { name: 'Dress', price: 1800, lifeYears: 3 }, { name: 'Suit jacket', price: 1200, lifeYears: 4 }, { name: '2-piece suit', price: 2000, piecesPerUnit: 2, lifeYears: 4 },
    { name: '3-piece suit', price: 2875, piecesPerUnit: 3, lifeYears: 4 }, { name: 'Gown', price: 2600, lifeYears: 5 }, { name: 'Outer jacket', price: 2600, lifeYears: 4 }, { name: 'Down coat', price: 4000, turnaroundDays: 5, lifeYears: 4 },
  ] },
  { kind: 'laundry', name: 'Laundered shirts', slug: 'shirts', color: '#0f766e', blurb: 'Washed and pressed, on a hanger or boxed.', products: [
    { name: 'Shirt on hanger', price: 415, lifeYears: 2 }, { name: 'Shirt boxed', price: 575, lifeYears: 2 }, { name: 'Shirt hand-pressed', price: 775, lifeYears: 2 },
  ] },
  { kind: 'press_only', name: 'Press only', slug: 'press-only', color: '#7c3aed', blurb: 'Pressing without cleaning.', products: [
    { name: 'Press only: shirt', price: 350 }, { name: 'Press only: pants', price: 700 }, { name: 'Press only: jacket', price: 800 }, { name: 'Press only: dress', price: 1000 },
  ] },
  { kind: 'wash_fold', name: 'Wash and fold', slug: 'wash-and-fold', color: '#0369a1', blurb: 'Everyday laundry washed, dried and folded, priced by weight.', products: [
    { name: 'Wash and fold', price: 200, pricingKind: 'weight', minimumWeightGrams: 4536 },
  ] },
  { kind: 'household', name: 'Household', slug: 'household', color: '#b45309', blurb: 'Comforters, blankets, drapes and table linens.', products: [
    { name: 'Comforter', price: 3500, turnaroundDays: 5 }, { name: 'Blanket', price: 2500, turnaroundDays: 5 }, { name: 'Duvet cover', price: 2500, turnaroundDays: 5 }, { name: 'Pillowcase', price: 400 },
    { name: 'Tablecloth', price: 1800 }, { name: 'Drapes (per panel)', price: 2000, turnaroundDays: 7 },
  ] },
  { kind: 'alteration', name: 'Alterations and repairs', slug: 'alterations', color: '#be123c', blurb: 'Hems, tapers, zips, buttons and repairs.', products: [
    { name: 'Hem pants', price: 1500, turnaroundDays: 5 }, { name: 'Hem skirt or dress', price: 2000, turnaroundDays: 5 }, { name: 'Taper pants', price: 2200, turnaroundDays: 5 }, { name: 'Shorten sleeves', price: 2500, turnaroundDays: 5 },
    { name: 'Replace zipper', price: 2500, turnaroundDays: 5 }, { name: 'Sew on button', price: 300 }, { name: 'Alteration (quoted)', price: 0, pricingKind: 'quoted', turnaroundDays: 5 },
  ] },
  { kind: 'specialty', name: 'Specialty', slug: 'specialty', color: '#4d7c0f', blurb: 'Wedding gowns, leather, suede and fur, priced after we see the item.', products: [
    { name: 'Wedding gown: clean and preserve', price: 0, pricingKind: 'quoted', turnaroundDays: 21, outsourced: true, releaseForm: true, lifeYears: 5 },
    { name: 'Leather or suede jacket', price: 0, pricingKind: 'quoted', turnaroundDays: 14, outsourced: true, releaseForm: true, lifeYears: 5 },
    { name: 'Fur', price: 0, pricingKind: 'quoted', turnaroundDays: 21, outsourced: true, releaseForm: true, lifeYears: 10 },
  ] },
]

export const STARTER_UPCHARGES = [
  { name: 'Silk', kind: 'percent', percentBps: 2500, amount: 0 }, { name: 'Linen', kind: 'percent', percentBps: 2000, amount: 0 }, { name: 'Pleats', kind: 'amount', percentBps: 0, amount: 300 },
  { name: 'Beads or sequins', kind: 'percent', percentBps: 5000, amount: 0 }, { name: 'Lined', kind: 'amount', percentBps: 0, amount: 200 }, { name: 'Heavy soil', kind: 'percent', percentBps: 2500, amount: 0 },
  { name: 'Hand finish', kind: 'amount', percentBps: 0, amount: 400 }, { name: 'Oversized', kind: 'percent', percentBps: 2500, amount: 0 },
] as const

export const STARTER_ITEM_NOTES: Record<string, string[]> = {
  color: ['Black', 'White', 'Navy', 'Grey', 'Blue', 'Brown', 'Beige', 'Red', 'Green', 'Pink', 'Multi'],
  stain: ['Collar', 'Cuff', 'Underarm', 'Food', 'Oil or grease', 'Ink', 'Wine', 'Coffee', 'Makeup', 'Unknown stain'],
  damage: ['Missing button', 'Tear', 'Hole', 'Loose hem', 'Broken zipper', 'Pilling', 'Fading', 'Shine', 'Loose seam', 'Snag'],
  pattern: ['Solid', 'Stripe', 'Check', 'Floral', 'Print'],
  material: ['Cotton', 'Wool', 'Silk', 'Linen', 'Cashmere', 'Polyester', 'Leather trim', 'Down'],
  brand: [],
}

export const STARTER_PREFERENCES: Record<string, Array<[string, boolean?]>> = {
  starch: [['No starch', true], ['Light'], ['Medium'], ['Heavy']],
  shirt_finish: [['On hanger', true], ['Folded and boxed']],
  crease: [['Crease', true], ['No crease']],
  detergent: [['Regular', true], ['Hypoallergenic'], ['Customer\'s own']],
  scent: [['Scented', true], ['Unscented']],
  softener: [['No softener', true], ['Softener']],
  wash_temp: [['Warm', true], ['Cold'], ['Hot']],
  dry_heat: [['Medium', true], ['Low'], ['High']],
}

const RELEASE_FORM = {
  title: 'Specialty item release',
  text: 'This item needs specialist cleaning. Trims, beads, sequins, glued parts, leather, suede and fur can change in colour, feel or shape in cleaning, and existing stains, yellowing or weak areas may not come out or may show more afterwards. I have been told this and ask you to go ahead.',
}

export type OnboardingInput = {
  business: { name: string; phone?: string | null; email?: string | null; website?: string | null; timezone?: string | null; currencyCode?: string | null; countryCode?: string | null; locale?: string | null; weightUnit?: string | null }
  location: { name?: string | null; code?: string | null; address1?: string | null; address2?: string | null; city?: string | null; region?: string | null; postalCode?: string | null; phone?: string | null }
  services?: string[] | null
  catalog?: Array<{ kind: string; name?: string | null; products: Array<{ name: string; price?: number | null; expressPrice?: number | null }> }> | null
  tax?: { rateBps?: number | null; name?: string | null; pricesIncludeTax?: boolean | null } | null
  turnaround?: { standardDays?: number | null; cutoffTime?: string | null; expressHours?: number | null; closedWeekdays?: number[] | null; trackingLevel?: string | null } | null
  delivery?: { postalCodes?: string[] | null; weekdays?: number[] | null; windowStart?: string | null; windowEnd?: string | null; maxBookings?: number | null; feeAmount?: number | null; minimumAmount?: number | null } | null
}

function validTimeZone(value: unknown) {
  const tz = cleanText(value, 60)
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return tz } catch { return '' }
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/

/** The suggested catalog for the chosen services, for the owner to edit before saving (P22 step 2). */
export async function starterCatalog(prisma: PrismaClient, session: Session | undefined, input: { services?: string[] | null }) {
  requireStaff(session, 'canManageSettings')
  const wanted = input.services?.length ? input.services : STARTER_SECTIONS.map((s) => s.kind)
  return {
    sections: STARTER_SECTIONS.filter((s) => wanted.includes(s.kind)).map((s) => ({ kind: s.kind, name: s.name, blurb: s.blurb, products: s.products.map((p) => ({ name: p.name, price: p.price, pricingKind: p.pricingKind ?? 'piece', piecesPerUnit: p.piecesPerUnit ?? 1 })) })),
    allSections: STARTER_SECTIONS.map((s) => ({ kind: s.kind, name: s.name, blurb: s.blurb })),
    upcharges: STARTER_UPCHARGES, note: 'These are starting prices. Change any of them now or later in Settings, Catalog.',
  }
}

/** Roles, payment providers and message templates every deployment needs. Safe to run again. */
export async function ensureBasics(tx: Tx) {
  const roles = new Set((await tx.role.findMany({ select: { name: true }, take: 200 })).map((r) => r.name))
  const missing = SEEDED_ROLES.filter((r) => !roles.has(r.name))
  if (missing.length) await tx.role.createMany({ data: missing.map((r) => ({ ...r })) })
  const manual = { createPaymentFunction: 'manual', getPaymentStatusFunction: 'manual', capturePaymentFunction: 'manual', refundPaymentFunction: 'manual', handleWebhookFunction: 'manual' }
  const stripe = { createPaymentFunction: 'stripe', getPaymentStatusFunction: 'stripe', capturePaymentFunction: 'stripe', refundPaymentFunction: 'stripe', handleWebhookFunction: 'stripe' }
  // skipDuplicates: rows a store already has (and may have edited) are left as they are.
  await tx.paymentProvider.createMany({ skipDuplicates: true, data: [
    { code: MANUAL_PROVIDER, name: 'Cash, check and external terminal', isInstalled: true, ...manual },
    { code: STRIPE_PROVIDER, name: 'Stripe', isInstalled: true, ...stripe },
  ] })
  await tx.messageTemplate.createMany({ skipDuplicates: true, data: Object.entries(MESSAGE_TEMPLATES).map(([kind, t]) => ({ kind, smsText: t.smsText, emailSubject: t.emailSubject, emailBody: t.emailBody, isEnabled: true })) })
}

export async function runOnboarding(prisma: PrismaClient, session: Session | undefined, input: OnboardingInput) {
  const actor = requireStaff(session, 'canManageSettings')
  const name = cleanText(input.business?.name, 120)
  if (!name) throw new CommandError('Enter the name of your business.')
  const timezone = validTimeZone(input.business.timezone || 'America/New_York')
  if (!timezone) throw new CommandError('Choose your timezone.')
  const currencyCode = (cleanText(input.business.currencyCode, 3) || 'USD').toUpperCase()
  if (!/^[A-Z]{3}$/.test(currencyCode)) throw new CommandError('Choose a currency.')
  const countryCode = (cleanText(input.business.countryCode, 2) || 'US').toUpperCase()
  const weightUnit = input.business.weightUnit === 'kg' ? 'kg' : 'lb'
  const email = cleanEmail(input.business.email)
  const phone = normalisePhone(input.business.phone, countryCode)
  const loc = input.location ?? {}
  const locationName = cleanText(loc.name, 80) || name
  const code = (cleanText(loc.code, 4) || locationName.replace(/[^A-Za-z]/g, '').slice(0, 3) || 'ST').toUpperCase().padEnd(2, 'X')
  if (!/^[A-Z]{2,4}$/.test(code)) throw new CommandError('The location code is 2 to 4 letters. It is printed on tags.')
  const taxRateBps = wholeNumber(input.tax?.rateBps ?? 0, 'Tax rate', 0, 5000)
  const t = input.turnaround ?? {}
  const standardDays = wholeNumber(t.standardDays ?? 3, 'Turnaround days', 0, 30)
  const cutoffTime = cleanText(t.cutoffTime, 5) || '10:00'
  if (!HHMM.test(cutoffTime)) throw new CommandError('Enter the cutoff time as HH:MM.')
  const closedWeekdays = [...new Set((t.closedWeekdays ?? [0]).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
  if (closedWeekdays.length >= 7) throw new CommandError('Leave at least one working day.')
  const trackingLevel = t.trackingLevel === 'garment' ? 'garment' : 'order'
  const services = (input.services?.length ? input.services : STARTER_SECTIONS.map((s) => s.kind)).filter((k) => STARTER_SECTIONS.some((s) => s.kind === k))
  if (!services.length) throw new CommandError('Choose at least one service you offer.')
  const delivery = input.delivery?.postalCodes?.length ? input.delivery : null
  const postalCodes = delivery ? [...new Set(delivery.postalCodes!.map((c) => normalisePostalCode(c)).filter(Boolean))].slice(0, 500) : []
  const weekdays = delivery ? [...new Set((delivery.weekdays ?? [1, 2, 3, 4, 5]).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))] : []
  const windowStart = cleanText(delivery?.windowStart, 5) || '17:00', windowEnd = cleanText(delivery?.windowEnd, 5) || '20:00'
  if (delivery && (!HHMM.test(windowStart) || !HHMM.test(windowEnd) || windowStart >= windowEnd)) throw new CommandError('Enter the pickup window as HH:MM to HH:MM.')
  if (delivery && !weekdays.length) throw new CommandError('Choose at least one pickup day.')

  const result = await transaction(prisma, async (tx) => {
    // Raw SQL: one advisory lock so two tabs cannot both run setup. Bound parameters only.
    await tx.$executeRawUnsafe('SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))', 'dc-setup', 'store')
    const settings = await getSettings(tx)
    if (settings.setupCompletedAt) throw new CommandError('Setup is already done. Change anything in Settings.')
    await ensureBasics(tx)
    const before = { name: settings.name, timezone: settings.timezone }
    await tx.storeSettings.update({ where: { id: 1 }, data: {
      name, phone, email, website: cleanText(input.business.website, 200), timezone, currencyCode, countryCode, locale: cleanText(input.business.locale, 12) || settings.locale, weightUnit,
      trackingLevel, standardTurnaroundDays: standardDays, cutoffTime, expressTurnaroundHours: wholeNumber(t.expressHours ?? 24, 'Express hours', 1, 240), turnaroundSkipWeekdays: closedWeekdays,
      pricesIncludeTax: Boolean(input.tax?.pricesIncludeTax), deliveryEnabled: Boolean(delivery), ...(delivery ? { deliveryFeeAmount: wholeAmount(delivery.feeAmount ?? 0, 'Delivery fee'), deliveryMinimumAmount: wholeAmount(delivery.minimumAmount ?? settings.deliveryMinimumAmount, 'Delivery minimum') } : {}),
      heroDefaultFile: settings.heroDefaultFile || DEFAULT_HERO_FILE,
      heroHeadline: settings.heroHeadline || `${name}: dry cleaning and laundry`, setupCompletedAt: new Date().toISOString(),
      hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, closedWeekdays.includes(d) ? null : { open: '07:00', close: '19:00' }])),
    } })
    if (await tx.location.findUnique({ where: { code }, select: { id: true } })) throw new CommandError(`The location code ${code} is already used. Choose another.`)
    const location = await tx.location.create({ data: {
      name: locationName, code, kind: 'store_and_plant', address1: cleanText(loc.address1, 200), address2: cleanText(loc.address2, 200), city: cleanText(loc.city, 80), region: cleanText(loc.region, 80), postalCode: cleanText(loc.postalCode, 12),
      phone: normalisePhone(loc.phone, countryCode) || phone, taxRateBps, taxName: cleanText(input.tax?.name, 40) || 'Sales tax',
      hours: Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, closedWeekdays.includes(d) ? null : { open: '07:00', close: '19:00' }])),
    } })
    await tx.user.update({ where: { id: actor.userId }, data: { defaultLocationId: location.id } })

    // Catalog: only when none exists, so a store that already built its own keeps it.
    let products = 0
    let priceListId = (await tx.priceList.findFirst({ where: { isDefaultCounter: true }, select: { id: true } }))?.id ?? null
    if (!(await tx.serviceSection.count())) {
      const list = await tx.priceList.create({ data: { name: 'Standard', isDefaultCounter: true, isDefaultDelivery: true } })
      priceListId = list.id
      const form = await tx.releaseForm.create({ data: { title: RELEASE_FORM.title, text: RELEASE_FORM.text } })
      const edits = new Map((input.catalog ?? []).map((s) => [s.kind, s]))
      for (const [i, section] of STARTER_SECTIONS.filter((s) => services.includes(s.kind)).entries()) {
        const edit = edits.get(section.kind)
        const row = await tx.serviceSection.create({ data: { name: cleanText(edit?.name, 80) || section.name, slug: section.slug, kind: section.kind, color: section.color, sortOrder: i } })
        // The owner's edited list wins: products they removed are not created, ones they added are.
        const chosen = edit ? edit.products.slice(0, 100).map((p) => ({ ...(section.products.find((s) => s.name === p.name) ?? { name: cleanText(p.name, 120), price: 0 }), price: wholeAmount(p.price ?? section.products.find((s) => s.name === p.name)?.price ?? 0, `The price of ${p.name}`), expressPrice: p.expressPrice == null ? undefined : wholeAmount(p.expressPrice, 'Express price') })) : section.products
        // A name appears once per section, so a price entry can be matched to its product.
        const wanted = chosen.filter((p, j) => p.name && chosen.findIndex((x) => x.name === p.name) === j)
        // One insert per section, ids returned so the price entries can follow in a second insert.
        const made = await tx.product.createManyAndReturn({ select: { id: true, name: true }, data: wanted.map((p, j) => ({
          name: p.name, sectionId: row.id, pricingKind: p.pricingKind ?? 'piece', piecesPerUnit: p.piecesPerUnit ?? 1,
          minimumWeightGrams: p.minimumWeightGrams ? (weightUnit === 'kg' ? 5000 : p.minimumWeightGrams) : 0, turnaroundDaysOverride: p.turnaroundDays ?? null, isOutsourcedByDefault: Boolean(p.outsourced),
          requiresReleaseFormId: p.releaseForm ? form.id : null, lifeExpectancyYears: p.lifeYears ?? null, sortOrder: j,
        })) })
        const priced = wanted.filter((p) => (p.pricingKind ?? 'piece') !== 'quoted')
        if (priced.length) await tx.priceListEntry.createMany({ data: priced.map((p) => ({ priceListId: list.id, productId: made.find((m) => m.name === p.name)!.id, price: p.price, expressPrice: p.expressPrice ?? null })) })
        products += made.length
      }
      await tx.upcharge.createMany({ data: STARTER_UPCHARGES.map((u, i) => ({ ...u, sortOrder: i })) })
      await tx.itemNoteOption.createMany({ data: Object.entries(STARTER_ITEM_NOTES).flatMap(([group, labels]) => labels.map((label, i) => ({ group, label, sortOrder: i }))) })
      await tx.preferenceOption.createMany({ data: Object.entries(STARTER_PREFERENCES).flatMap(([group, labels]) => labels.map(([label, isDefault], i) => ({ group, label, isDefault: Boolean(isDefault), sortOrder: i }))) })
    }

    let routeId: string | null = null
    if (delivery) {
      const taken = await tx.route.findMany({ where: { isActive: true }, select: { name: true, postalCodes: true } })
      const clash = postalCodes.find((c) => taken.some((r) => Array.isArray(r.postalCodes) && (r.postalCodes as string[]).includes(c)))
      if (clash) throw new CommandError(`Postal code ${clash} is already on another route.`)
      const route = await tx.route.create({ data: { name: 'Home delivery', postalCodes, locationId: location.id } })
      await tx.routeSlot.createMany({ data: weekdays.map((weekday) => ({ routeId: route.id, weekday, startTime: windowStart, endTime: windowEnd, maxBookings: wholeNumber(delivery.maxBookings ?? 10, 'Bookings per window', 1, 500) })) })
      routeId = route.id
    }
    // Starting wording for the customer-facing texts, written from the details just saved. Texts a person already edited are kept.
    const seeded = await seedPolicyTexts(tx, await getSettings(tx), await policyFacts(tx, await getSettings(tx)), { actorId: actor.userId })
    await audit(tx, { actorId: actor.userId, action: 'onboarding', subjectKind: 'StoreSettings', subjectId: '1', before, after: { name, timezone, services, trackingLevel, taxRateBps, delivery: Boolean(delivery) } })
    return { locationId: location.id, locationCode: code, priceListId, products, routeId, policyTextsSeeded: seeded }
  })
  return { ...result, cardPayments: await cardsOn(guarded(prisma)), next: '/dashboard/platform/pos' }
}

/** What the dashboard needs to decide between Setup and Today, and what to render (no card buttons without a card provider). */
/** The hero picture that ships with the product (`public/`). Onboarding stores its name; an upload replaces it, removing the upload brings it back. */
export const DEFAULT_HERO_FILE = 'dry-cleaner-hero.jpg'

export async function setupStatus(prisma: PrismaClient, session: Session | undefined) {
  requireStaff(session)
  const db = guarded(prisma)
  const [settings, locations, products, stripe] = await Promise.all([getSettings(db), db.location.findMany({ where: { isActive: true }, select: { id: true, name: true, code: true, kind: true }, orderBy: { createdAt: 'asc' }, take: 50 }), db.product.count({ where: { isActive: true } }), db.paymentProvider.findUnique({ where: { code: STRIPE_PROVIDER }, select: { isInstalled: true } })])
  return {
    setupDone: Boolean(settings.setupCompletedAt), storeName: settings.name, locations, productCount: products, currencyCode: settings.currencyCode, locale: settings.locale, timezone: settings.timezone, weightUnit: settings.weightUnit,
    trackingLevel: settings.trackingLevel, quickDropEnabled: settings.quickDropEnabled, deliveryEnabled: settings.deliveryEnabled, lockersEnabled: settings.lockersEnabled, acceptedTenders: settings.acceptedTenders,
    cardPayments: Boolean(stripe?.isInstalled && stripeConfigured()), counterPaymentTiming: settings.counterPaymentTiming, overrideLimitPct: settings.overrideLimitPct,
    promptRackOnReady: settings.promptRackOnReady, promptBagCountOnReady: settings.promptBagCountOnReady, cashRounding: settings.cashRounding, cashRoundingScope: settings.cashRoundingScope,
    defaultLocationId: session?.data.defaultLocation?.id ?? locations[0]?.id ?? null,
  }
}

/** The POS catalog (P2): sections with products and prices on one price list, upcharges, note chips and preferences. */
export async function posCatalog(prisma: PrismaClient, session: Session | undefined, input: { priceListId?: string | null; customerId?: string | null }) {
  requireStaff(session, 'canManageOrders', 'canWorkPlant')
  const db = guarded(prisma)
  // Two rounds: everything that does not depend on the chosen price list together, then the products with that list's prices.
  const [lists, customer, upcharges, notes, preferences] = await Promise.all([
    db.priceList.findMany({ where: { isActive: true }, select: { id: true, name: true, isDefaultCounter: true, isDefaultDelivery: true }, orderBy: { createdAt: 'asc' }, take: 50 }),
    input.customerId ? db.customer.findUnique({ where: { id: cleanText(input.customerId, 64) }, select: { priceListId: true, businessAccount: { select: { priceListId: true } } } }) : null,
    db.upcharge.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, take: 100, select: { id: true, name: true, kind: true, amount: true, percentBps: true, sections: { select: { id: true } }, products: { select: { id: true } } } }),
    db.itemNoteOption.findMany({ where: { isActive: true }, orderBy: [{ group: 'asc' }, { sortOrder: 'asc' }], take: 500, select: { id: true, group: true, label: true } }),
    db.preferenceOption.findMany({ where: { isActive: true }, orderBy: [{ group: 'asc' }, { sortOrder: 'asc' }], take: 200, select: { id: true, group: true, label: true, isDefault: true } }),
  ])
  const fallback = lists.find((l) => l.isDefaultCounter) ?? lists[0] ?? null
  const chosen = lists.find((l) => l.id === (input.priceListId || customer?.businessAccount?.priceListId || customer?.priceListId)) ?? fallback
  const listIds = [chosen?.id, fallback?.id].filter(Boolean) as string[]
  const sections = await db.serviceSection.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, take: 50, select: { id: true, name: true, kind: true, color: true, taxable: true,
      products: { where: { isActive: true }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], take: 300, select: { id: true, name: true, pricingKind: true, piecesPerUnit: true, minimumWeightGrams: true, icon: true, isOutsourcedByDefault: true, requiresReleaseForm: { select: { title: true, text: true } }, entries: { where: { priceListId: { in: listIds } }, select: { priceListId: true, price: true, expressPrice: true } } } } } })
  return {
    priceList: chosen, priceLists: lists,
    sections: sections.map((s) => ({ ...s, products: s.products.map(({ entries, ...p }) => { const e = entries.find((x) => x.priceListId === chosen?.id) ?? entries[0]; return { ...p, price: e?.price ?? null, expressPrice: e?.expressPrice ?? null } }) })),
    upcharges: upcharges.map((u) => ({ ...u, sectionIds: u.sections.map((x) => x.id), productIds: u.products.map((x) => x.id), sections: undefined, products: undefined })), itemNotes: notes, preferences,
  }
}
