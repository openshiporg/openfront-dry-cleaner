import { list } from '@keystone-6/core'
import { calendarDay, image, integer, json, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { amount, choice, commandList, commandUi, configList, count, fieldKit, flag, longText, name, no, prismaExtras, requiredRelation, serverOnly, userRef } from './fields'
import { policyKeys, withEditedPolicies } from '../utils/policy-state'

export const DEFAULT_UNCLAIMED_NOTICE = 'Items not collected within 90 days of the ready date may be disposed of as the law allows.'
export const DEFAULT_TENDERS = ['cash', 'check', 'card_external', 'bank_transfer']
const WEEK_HOURS = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((day) => [day, day === 0 ? null : { open: '07:00', close: '19:00' }]))

/** Dossier 5.3. One business per deployment (D1). Read by the public only through `publicStore`. */
export const StoreSettings = list({
  isSingleton: true,
  graphql: { plural: 'StoreSettingsItems' },
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canManageSettings, update: permissions.canManageSettings, delete: no } },
  ui: { labelField: 'name', hideDelete: true },
  hooks: {
    // The settings screen saves through generic CRUD: a policy text a person changes is theirs from then on (a re-seed never touches it),
    // and a change to the disposal rules takes back an earlier confirmation, so only `confirmDisposalRules` can confirm.
    resolveInput: ({ operation, resolvedData, item, context }) => {
      if (operation !== 'update' || !item) return resolvedData
      const data: Record<string, unknown> = { ...resolvedData }
      const changed = policyKeys.filter((k) => typeof data[k] === 'string' && data[k] !== (item as Record<string, unknown>)[k])
      if (changed.length) {
        data.policyTextState = withEditedPolicies((item as Record<string, unknown>).policyTextState, changed)
        data.policyTextsUpdatedAt = new Date()
        const by = (context.session as { itemId?: string } | undefined)?.itemId
        if (by) data.policyTextsUpdatedBy = { connect: { id: by } }
      }
      const rules = ['disposalWaitingDays', 'disposalNoticeMethod', 'disposalRegionNote'] as const
      if (rules.some((k) => k in data && data[k] !== (item as Record<string, unknown>)[k])) { data.disposalConfirmedAt = null; data.disposalConfirmedBy = { disconnect: true } }
      return data
    },
  },
  fields: {
    // Identity
    name: text({ defaultValue: '' }),
    tagline: text(),
    logo: image({ storage: 'dc_images' }),
    heroImage: image({ storage: 'dc_images' }),
    heroDefaultFile: text({ ...fieldKit.commandOnly, ui: { ...fieldKit.commandOnly.ui, description: 'File in /public shown as the storefront hero while no hero image is uploaded. Set by onboarding.' } }),
    phone: text(),
    email: text(),
    website: text(),
    currencyCode: text({ defaultValue: 'USD', validation: { isRequired: true, match: { regex: /^[A-Z]{3}$/, explanation: 'Use a three-letter currency code, e.g. USD.' } } }),
    locale: text({ defaultValue: 'en-US', validation: { isRequired: true } }),
    timezone: text({ defaultValue: 'America/New_York', validation: { isRequired: true } }),
    countryCode: text({ defaultValue: 'US', validation: { isRequired: true } }),
    weightUnit: choice(['lb', 'kg'], 'lb'),
    setupCompletedAt: text({ ...fieldKit.commandOnly, ui: { ...fieldKit.commandOnly.ui, description: 'When onboarding finished (ISO time). Empty until then.' } }),
    // Tracking
    trackingLevel: choice(['order', 'garment'], 'order', { ui: { description: 'order: pieces are counted. garment: every piece is scanned through the plant.' } }),
    quickDropEnabled: flag(true),
    autoReadyWhenAssembled: flag(true),
    promptRackOnReady: flag(true),
    promptBagCountOnReady: flag(true),
    ticketStartNumber: integer({ defaultValue: 10001, validation: { isRequired: true, min: 1 } }),
    tagLabelSize: choice(['40x60mm', '95x25mm', 'a4_sheet'], '40x60mm'),
    // Turnaround
    standardTurnaroundDays: count(3),
    cutoffTime: text({ defaultValue: '10:00', validation: { isRequired: true, match: { regex: /^([01]\d|2[0-3]):[0-5]\d$/, explanation: 'Use 24-hour time, e.g. 10:00.' } } }),
    expressTurnaroundHours: count(24),
    turnaroundSkipWeekdays: json({ defaultValue: [0] }),
    capacityExtraDays: count(0),
    // Pricing
    expressSurchargePct: count(50),
    overrideLimitPct: count(20),
    counterMinimumAmount: amount({ validation: { isRequired: true, min: 0 } }),
    deliveryMinimumAmount: amount({ defaultValue: 3000, validation: { isRequired: true, min: 0 } }),
    lockerMinimumAmount: amount({ validation: { isRequired: true, min: 0 } }),
    expressMinimumAmount: amount({ validation: { isRequired: true, min: 0 } }),
    firstOrderDiscountPct: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 } }),
    requireApprovalOverEstimatePct: integer({ defaultValue: 0, validation: { isRequired: true, min: 0 }, ui: { description: '0 = off. Otherwise an order whose detailed total exceeds the estimate by this percent waits for the customer.' } }),
    pricesIncludeTax: flag(false),
    taxDeliveryFee: flag(false),
    taxExpressFee: flag(false),
    cashRounding: choice(['none', '0.05', '0.10'], 'none'),
    cashRoundingScope: choice(['cash_only', 'all'], 'cash_only'),
    // Payment
    counterPaymentTiming: choice(['at_pickup', 'at_dropoff'], 'at_pickup'),
    autoChargeOnReady: choice(['never', 'delivery_only', 'all'], 'never', { ui: { description: 'Charging a saved card when an order is ready also needs that customer\'s own consent to automatic charges.' } }),
    requireCardForPickup: flag(true, { ui: { description: 'Applies only while a card provider is connected.' } }),
    requirePaymentBeforeLockerCode: flag(true),
    chargeRetryDays: json({ defaultValue: [1, 4, 9] }),
    tipsEnabled: flag(false),
    creditBonusPct: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 }, ui: { description: 'Extra prepaid credit given on every credit purchase, as a percent of the amount paid. 10 means pay 100, get 110.' } }),
    tipPresetsPct: json({ defaultValue: [10, 15, 20] }),
    acceptedTenders: json({ defaultValue: DEFAULT_TENDERS }),
    // Delivery
    deliveryEnabled: flag(false),
    deliveryFeeAmount: amount({ validation: { isRequired: true, min: 0 } }),
    deliveryFeeFreeOverAmount: amount({ validation: { isRequired: true, min: 0 } }),
    excludeDeliveryFeeFromDiscount: flag(true),
    nothingOutFeeAmount: amount({ validation: { isRequired: true, min: 0 } }),
    pickupLeadHours: count(12),
    pickupDaysShown: count(14),
    minHoursPickupToDelivery: count(48),
    customerCancelCutoffHours: count(2),
    customerRescheduleCutoffHours: count(2),
    customerPicksDeliverySlot: flag(true),
    lockersEnabled: flag(false),
    // Unclaimed
    pickupReminderDays: json({ defaultValue: [3, 10, 30, 60] }),
    unclaimedAfterDays: count(90),
    unclaimedNoticeText: longText(),
    // Disposal rules: the merchant's own, confirmed by a manager. Nothing is sent or disposed of until `disposalConfirmedAt` is set.
    disposalWaitingDays: count(0, { ui: { description: 'Days after the ready date before an uncollected order may be disposed of. Set by confirming the rules.' } }),
    disposalNoticeMethod: choice(['text_and_email', 'letter', 'in_person', 'other'], 'text_and_email'),
    disposalRegionNote: longText({ ui: { description: 'What your state or region requires for unclaimed garments, in your words.' } }),
    disposalConfirmedBy: userRef(fieldKit.commandOnly),
    disposalConfirmedAt: timestamp({ ...fieldKit.commandOnly }),
    // Ticket
    ticketFooterText: longText(),
    // Policy texts: seeded with editable wording by onboarding, then the merchant's. Default wording is never consent.
    termsText: longText(),
    privacyPolicyText: longText(),
    claimPolicyText: longText(),
    smsConsentText: longText(),
    autoChargeConsentText: longText(),
    termsUrl: text({ ui: { description: 'Optional. When set, the storefront links here instead of its own terms page.' } }),
    privacyPolicyUrl: text({ ui: { description: 'Optional. When set, the storefront links here instead of its own privacy page.' } }),
    policyTextState: json({ defaultValue: {}, ...fieldKit.commandOnly }),
    policyTextsUpdatedAt: timestamp({ ...fieldKit.commandOnly }),
    policyTextsUpdatedBy: userRef(fieldKit.commandOnly),
    // Storefront
    heroHeadline: text(),
    heroSubhead: text(),
    showPricesPublicly: flag(true),
    servicesBlurb: longText(),
    hours: json({ defaultValue: WEEK_HOURS }),
    ...trackingFields,
  },
})

export const Location = list({
  access: configList(permissions.canManageSettings, { delete: false }),
  ui: { labelField: 'name', hideDelete: true, listView: { initialColumns: ['name', 'code', 'kind', 'city', 'isActive'] } },
  fields: {
    name: name(),
    code: text({ isIndexed: 'unique', validation: { isRequired: true, match: { regex: /^[A-Z]{2,4}$/, explanation: 'Two to four capital letters; printed on tags.' } } }),
    kind: choice(['store', 'plant', 'store_and_plant', 'drop_store'], 'store_and_plant'),
    address1: text(),
    address2: text(),
    city: text(),
    region: text(),
    postalCode: text(),
    phone: text(),
    hours: json({ defaultValue: WEEK_HOURS }),
    taxRateBps: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 5000 }, ui: { description: 'Basis points: 825 = 8.25%.' } }),
    taxName: text({ defaultValue: 'Sales tax' }),
    processingLocation: relationship({ ref: 'Location.servedLocations', ui: { description: 'The plant that cleans this store\'s work. Empty = itself.' } }),
    servedLocations: relationship({ ref: 'Location.processingLocation', many: true, ui: { itemView: { fieldMode: 'read' }, createView: { fieldMode: 'hidden' } } }),
    assemblySlotCount: count(60),
    assemblyPiecesPerSlot: integer({ defaultValue: 5, validation: { isRequired: true, min: 1 } }),
    isActive: flag(true),
    staff: relationship({ ref: 'User.locations', many: true }),
    rackLocations: relationship({ ref: 'RackLocation.location', many: true, ...fieldKit.commandOnly }),
    assemblySlots: relationship({ ref: 'AssemblySlot.location', many: true, ...fieldKit.commandOnly }),
    closedDates: relationship({ ref: 'ClosedDate.location', many: true, ...fieldKit.commandOnly }),
    ...trackingFields,
  },
})

export const ClosedDate = list({
  access: configList(permissions.canManageSettings),
  ui: { labelField: 'note', listView: { initialColumns: ['date', 'location', 'note'] } },
  fields: {
    date: calendarDay({ isIndexed: true, validation: { isRequired: true } }),
    location: relationship({ ref: 'Location.closedDates', ui: { description: 'Empty = every location.' } }),
    note: text(),
    ...trackingFields,
  },
})

/** Optional registry so a rack position's barcode can be scanned. Orders keep the label as text. */
export const RackLocation = list({
  db: prismaExtras('@@unique([locationId, label])'),
  access: configList(permissions.canManageSettings),
  ui: { labelField: 'label', listView: { initialColumns: ['label', 'kind', 'location'] } },
  fields: {
    location: requiredRelation('Location.rackLocations'),
    label: name(),
    kind: choice(['conveyor', 'rack', 'shelf'], 'rack'),
    ...trackingFields,
  },
})

export const AssemblySlot = list({
  db: prismaExtras('@@unique([locationId, number])'),
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: 'number', listView: { initialColumns: ['number', 'location', 'status', 'pieceCount', 'order'] } }),
  fields: {
    location: requiredRelation('Location.assemblySlots'),
    number: integer({ validation: { isRequired: true, min: 1 } }),
    order: relationship({ ref: 'Order.assemblySlots' }),
    pieceCount: count(0),
    status: choice(['empty', 'filling', 'complete'], 'empty'),
    garments: relationship({ ref: 'Garment.assemblySlot', many: true }),
    ...trackingFields,
  },
})

/** Numbering. Read and incremented only under the `dc-counter` lock. */
export const Counter = list({
  ...serverOnly,
  fields: {
    name: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    value: integer({ defaultValue: 0, validation: { isRequired: true } }),
    ...trackingFields,
  },
})
