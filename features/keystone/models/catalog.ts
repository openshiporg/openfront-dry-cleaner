import { list } from '@keystone-6/core'
import { integer, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { amount, choice, configList, count, fieldKit, flag, longText, name, prismaExtras, requiredRelation } from './fields'

const catalog = configList(permissions.canManageCatalog)

export const SECTION_KINDS = ['dry_clean', 'laundry', 'wash_fold', 'press_only', 'household', 'alteration', 'specialty', 'retail'] as const
export const NOTE_GROUPS = ['color', 'stain', 'damage', 'pattern', 'material', 'brand'] as const
export const PREFERENCE_GROUPS = ['starch', 'shirt_finish', 'crease', 'detergent', 'scent', 'softener', 'wash_temp', 'dry_heat'] as const

export const ServiceSection = list({
  access: catalog,
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'kind', 'sortOrder', 'taxable', 'isActive'] } },
  fields: {
    name: name(),
    slug: text({ isIndexed: 'unique', validation: { isRequired: true, match: { regex: /^[a-z0-9-]+$/, explanation: 'Lower-case letters, digits and dashes.' } } }),
    kind: choice(SECTION_KINDS, 'dry_clean'),
    color: text(),
    sortOrder: integer({ defaultValue: 0, validation: { isRequired: true } }),
    taxable: flag(true),
    isActive: flag(true),
    showOnStorefront: flag(true),
    products: relationship({ ref: 'Product.section', many: true }),
    upcharges: relationship({ ref: 'Upcharge.sections', many: true }),
    ...trackingFields,
  },
})

export const Product = list({
  db: prismaExtras('@@index([sectionId, sortOrder])'),
  access: catalog,
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'section', 'pricingKind', 'piecesPerUnit', 'isActive'] } },
  fields: {
    name: name(),
    section: requiredRelation('ServiceSection.products'),
    pricingKind: choice(['piece', 'weight', 'quoted'], 'piece'),
    piecesPerUnit: integer({ defaultValue: 1, validation: { isRequired: true, min: 1, max: 20 }, ui: { description: '2 for a two-piece suit.' } }),
    minimumWeightGrams: count(0, { ui: { description: 'Weight products: the least weight charged, in grams.' } }),
    taxable: choice(['inherit', 'yes', 'no'], 'inherit'),
    requiresReleaseForm: relationship({ ref: 'ReleaseForm.products' }),
    turnaroundDaysOverride: integer({ validation: { min: 0 } }),
    isOutsourcedByDefault: flag(false),
    defaultVendor: relationship({ ref: 'OutsourceVendor.products' }),
    lifeExpectancyYears: integer({ validation: { min: 1 }, ui: { description: 'A starting point for claim valuations.' } }),
    sortOrder: integer({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag(true),
    showOnStorefront: flag(true),
    icon: text(),
    entries: relationship({ ref: 'PriceListEntry.product', many: true }),
    upcharges: relationship({ ref: 'Upcharge.products', many: true }),
    ...trackingFields,
  },
})

export const PriceList = list({
  access: catalog,
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'isDefaultCounter', 'isDefaultDelivery', 'isActive'] } },
  hooks: {
    // Exactly one default of each kind: choosing a new one clears the old one.
    afterOperation: async ({ operation, item, context }) => {
      if (operation === 'delete' || !item) return
      const row = item as unknown as { id: string; isDefaultCounter: boolean; isDefaultDelivery: boolean }
      // Direct Prisma: this is the same write the hook is already inside, on other rows of the same list.
      if (row.isDefaultCounter) await context.prisma.priceList.updateMany({ where: { id: { not: row.id }, isDefaultCounter: true }, data: { isDefaultCounter: false } })
      if (row.isDefaultDelivery) await context.prisma.priceList.updateMany({ where: { id: { not: row.id }, isDefaultDelivery: true }, data: { isDefaultDelivery: false } })
    },
    validate: {
      delete: async ({ item, addValidationError }) => {
        const row = item as unknown as { isDefaultCounter: boolean; isDefaultDelivery: boolean }
        if (row.isDefaultCounter || row.isDefaultDelivery) addValidationError('Choose another default price list before deleting this one.')
      },
      update: async ({ item, resolvedData, addValidationError }) => {
        const row = item as unknown as { isDefaultCounter: boolean; isDefaultDelivery: boolean }
        if ((row.isDefaultCounter && resolvedData.isDefaultCounter === false) || (row.isDefaultDelivery && resolvedData.isDefaultDelivery === false)) addValidationError('There must always be a default price list. Mark another list as the default instead.')
        if ((row.isDefaultCounter || row.isDefaultDelivery) && resolvedData.isActive === false) addValidationError('A default price list cannot be switched off.')
      },
    },
  },
  fields: {
    name: name(),
    isDefaultCounter: flag(false),
    isDefaultDelivery: flag(false),
    isActive: flag(true),
    entries: relationship({ ref: 'PriceListEntry.priceList', many: true }),
    ...trackingFields,
  },
})

export const PriceListEntry = list({
  db: prismaExtras('@@unique([priceListId, productId])'),
  access: catalog,
  ui: { labelField: 'price', listView: { initialColumns: ['product', 'priceList', 'price', 'expressPrice'] } },
  fields: {
    priceList: requiredRelation('PriceList.entries'),
    product: requiredRelation('Product.entries'),
    price: amount({ validation: { isRequired: true, min: 0 }, ui: { description: 'Minor units. Per piece, or per weight unit for weight products.' } }),
    expressPrice: integer({ validation: { min: 0 } }),
    ...trackingFields,
  },
})

export const Upcharge = list({
  access: catalog,
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'kind', 'amount', 'percentBps', 'isActive'] } },
  fields: {
    name: name(),
    kind: choice(['amount', 'percent'], 'amount'),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    percentBps: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100000 } }),
    sections: relationship({ ref: 'ServiceSection.upcharges', many: true, ui: { description: 'Empty = every section.' } }),
    products: relationship({ ref: 'Product.upcharges', many: true, ui: { description: 'Empty = every product in the sections.' } }),
    taxable: flag(true),
    sortOrder: integer({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag(true),
    ...trackingFields,
  },
})

export const ItemNoteOption = list({
  access: catalog,
  ui: { labelField: 'label', listView: { initialColumns: ['group', 'label', 'sortOrder', 'isActive'] } },
  fields: {
    group: choice(NOTE_GROUPS, 'color'),
    label: name(),
    sortOrder: integer({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag(true),
    ...trackingFields,
  },
})

export const PreferenceOption = list({
  access: catalog,
  ui: { labelField: 'label', listView: { initialColumns: ['group', 'label', 'isDefault', 'sortOrder'] } },
  fields: {
    group: choice(PREFERENCE_GROUPS, 'starch'),
    label: name(),
    isDefault: flag(false),
    sortOrder: integer({ defaultValue: 0, validation: { isRequired: true } }),
    isActive: flag(true),
    ...trackingFields,
  },
})

export const ReleaseForm = list({
  access: catalog,
  ui: { labelField: 'title' },
  fields: {
    title: name(),
    text: longText({ validation: { isRequired: true } }),
    requiresSignature: flag(false),
    products: relationship({ ref: 'Product.requiresReleaseForm', many: true }),
    ...trackingFields,
  },
})

export const PromoCode = list({
  access: catalog,
  ui: { labelField: 'code', listView: { initialColumns: ['code', 'kind', 'percentBps', 'amount', 'usedCount', 'isActive'] } },
  hooks: {
    resolveInput: ({ resolvedData }) => (typeof resolvedData.code === 'string' ? { ...resolvedData, code: resolvedData.code.trim().toUpperCase() } : resolvedData),
  },
  fields: {
    code: text({ isIndexed: 'unique', validation: { isRequired: true, match: { regex: /^[A-Za-z0-9-]{2,32}$/, explanation: 'Letters, digits and dashes, 2 to 32 characters.' } } }),
    kind: choice(['percent', 'amount'], 'percent'),
    percentBps: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 10000 } }),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    minimumSubtotalAmount: amount({ validation: { isRequired: true, min: 0 } }),
    startsAt: timestamp(),
    endsAt: timestamp(),
    maxUses: integer({ validation: { min: 1 } }),
    usedCount: count(0, fieldKit.commandOnly),
    firstOrderOnly: flag(false),
    oncePerCustomer: flag(true),
    isActive: flag(true),
    ...trackingFields,
  },
})
