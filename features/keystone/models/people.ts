import { list } from '@keystone-6/core'
import { integer, json, relationship, text, timestamp } from '@keystone-6/core/fields'

import { randomBytes } from 'node:crypto'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { amount, choice, commandList, commandUi, count, fieldKit, flag, longText, name, no, requiredRelation, userRef } from './fields'

export const newPublicToken = () => randomBytes(24).toString('base64url')

/** Digits with a leading +. A ten-digit number is taken as North American. */
export function normalisePhone(value: unknown, countryCode = 'US') {
  const raw = String(value ?? '').trim()
  if (!raw) return ''
  const digits = raw.replace(/\D/g, '')
  if (!digits) return ''
  if (raw.startsWith('+')) return `+${digits}`
  if (digits.length === 10 && (countryCode === 'US' || countryCode === 'CA')) return `+1${digits}`
  if (digits.length === 11 && digits.startsWith('1') && (countryCode === 'US' || countryCode === 'CA')) return `+${digits}`
  return `+${digits}`
}

const many = (ref: string) => relationship({ ref, many: true, ...fieldKit.commandOnly })

/**
 * Dossier 5.5 (D5). A customer is a phone number first; a `User` is linked only
 * when the person claims an online account. Staff edit the contact fields here;
 * balances, counts and tokens are written by commands.
 */
export const Customer = list({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canEditCustomers, update: permissions.canEditCustomers, delete: no } },
  hooks: {
    // The dashboard's customer form saves through generic CRUD, so the derived fields are kept here.
    resolveInput: ({ operation, resolvedData, item }) => {
      const data: Record<string, unknown> = { ...resolvedData }
      // Text consent switched on in the dashboard form is staff entry; the time is kept.
      if (data.smsOptIn === true && !(item as { smsOptIn?: boolean } | undefined)?.smsOptIn) { data.smsConsentAt = new Date(); data.smsConsentSource = 'staff_entry'; data.smsOptOutAt = null }
      if (data.smsOptIn === false && (item as { smsOptIn?: boolean } | undefined)?.smsOptIn) data.smsOptOutAt = new Date()
      if (typeof data.phone === 'string') {
        data.phone = normalisePhone(data.phone)
        data.phoneLast4 = (data.phone as string).replace(/\D/g, '').slice(-4)
      }
      if (typeof data.email === 'string') data.email = data.email.trim().toLowerCase()
      if (operation === 'create' && !data.publicToken) data.publicToken = newPublicToken()
      return data
    },
  },
  ui: { labelField: 'lastName', hideDelete: true, listView: { initialColumns: ['firstName', 'lastName', 'phone', 'email', 'orderCount', 'creditBalanceAmount'] } },
  fields: {
    firstName: name(),
    lastName: text(),
    phone: text({ isIndexed: true, ui: { description: 'Stored in E.164 form, e.g. +12125550123.' } }),
    email: text({ isIndexed: true }),
    phoneLast4: text({ isIndexed: true, ...fieldKit.commandOnly }),
    user: relationship({ ref: 'User.customer', ...fieldKit.commandOnly }),
    homeLocation: relationship({ ref: 'Location' }),
    priceList: relationship({ ref: 'PriceList' }),
    standingDiscountBps: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 10000 }, access: { create: permissions.canApproveMoney, update: permissions.canApproveMoney } }),
    taxExempt: flag(false, { access: { create: permissions.canApproveMoney, update: permissions.canApproveMoney } }),
    taxExemptNote: text(),
    preferences: json({ defaultValue: {} }),
    notes: longText(),
    alertNote: text({ ui: { description: 'Shown at the counter whenever this customer is opened.' } }),
    businessAccount: relationship({ ref: 'BusinessAccount.customers' }),
    route: relationship({ ref: 'Route.customers' }),
    addresses: relationship({ ref: 'CustomerAddress.customer', many: true }),
    // Texts are opt-in. Where and when the customer agreed, and the words they saw, are kept with the choice.
    smsOptIn: flag(false),
    smsConsentAt: timestamp(fieldKit.commandOnly),
    smsConsentSource: choice(['none', 'pickup_form', 'account', 'counter', 'staff_entry'], 'none', fieldKit.commandOnly),
    smsConsentText: longText(fieldKit.commandOnly),
    smsOptOutAt: timestamp(fieldKit.commandOnly),
    // Saving a card is not consent to charge it. This is: given by the customer (or by staff with the customer present, with a note).
    autoChargeScope: choice(['none', 'delivery_only', 'always'], 'none', fieldKit.commandOnly),
    autoChargeConsentAt: timestamp(fieldKit.commandOnly),
    autoChargeConsentText: longText(fieldKit.commandOnly),
    autoChargeConsentSource: choice(['none', 'account', 'staff'], 'none', fieldKit.commandOnly),
    autoChargeConsentNote: text(fieldKit.commandOnly),
    autoChargeConsentBy: userRef(fieldKit.commandOnly),
    emailOptIn: flag(true),
    marketingOptIn: flag(false),
    creditBalanceAmount: amount(fieldKit.commandOnly),
    orderCount: count(0, fieldKit.commandOnly),
    lifetimeSpendAmount: amount(fieldKit.commandOnly),
    lastOrderAt: timestamp(fieldKit.commandOnly),
    stripeCustomerId: text(fieldKit.secret),
    publicToken: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    mergedInto: relationship({ ref: 'Customer', ...fieldKit.commandOnly }),
    isActive: flag(true),
    orders: many('Order.customer'),
    savedCards: many('SavedCard.customer'),
    creditEntries: many('CreditEntry.customer'),
    recurringPickups: many('RecurringPickup.customer'),
    ...trackingFields,
  },
})

export const CustomerAddress = list({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canEditCustomers, update: permissions.canEditCustomers, delete: permissions.canEditCustomers } },
  ui: { labelField: 'address1', listView: { initialColumns: ['customer', 'label', 'address1', 'city', 'postalCode', 'isDefault'] } },
  fields: {
    customer: requiredRelation('Customer.addresses'),
    label: text(),
    address1: name(),
    address2: text(),
    city: text(),
    region: text(),
    postalCode: text({ isIndexed: true }),
    instructions: longText(),
    leaveAtDoorOk: flag(false),
    isDefault: flag(false),
    ...trackingFields,
  },
})

/** Hotels, restaurants, offices and drop stores that pay by statement (D14). */
export const BusinessAccount = list({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canManageAccounts, update: permissions.canManageAccounts, delete: no } },
  hooks: {
    resolveInput: async ({ operation, resolvedData, context }) => {
      if (operation !== 'create' || resolvedData.accountNumber) return resolvedData
      // Direct Prisma: an atomic increment of the server-only Counter list, which has no GraphQL access.
      const counter = await context.prisma.counter.upsert({ where: { name: 'account' }, create: { name: 'account', value: 1001 }, update: { value: { increment: 1 } } })
      return { ...resolvedData, accountNumber: `A${counter.value}` }
    },
  },
  ui: { labelField: 'name', hideDelete: true, listView: { initialColumns: ['name', 'accountNumber', 'kind', 'billingCycle', 'balanceAmount', 'status'] } },
  fields: {
    name: name(),
    accountNumber: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.commandOnly }),
    kind: choice(['hotel', 'restaurant', 'office', 'drop_store', 'other'], 'other'),
    billingEmail: text(),
    billingAddress1: text(),
    billingAddress2: text(),
    billingCity: text(),
    billingRegion: text(),
    billingPostalCode: text(),
    priceList: relationship({ ref: 'PriceList' }),
    discountBps: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 10000 } }),
    taxExempt: flag(false),
    taxExemptNote: text(),
    billingCycle: choice(['per_order', 'weekly', 'biweekly', 'monthly'], 'monthly'),
    termsDays: count(15),
    invoiceDateBasis: choice(['ready', 'created', 'completed'], 'ready'),
    creditLimitAmount: amount({ validation: { isRequired: true, min: 0 }, ui: { description: '0 = no limit.' } }),
    autoChargeCard: flag(false),
    requireReference: flag(false),
    referenceLabel: text({ defaultValue: 'Room' }),
    status: choice(['active', 'on_hold', 'closed'], 'active'),
    balanceAmount: amount(fieldKit.commandOnly),
    lastStatementThrough: timestamp(fieldKit.commandOnly),
    stripeCustomerId: text(fieldKit.secret),
    customers: relationship({ ref: 'Customer.businessAccount', many: true }),
    contacts: relationship({ ref: 'AccountContact.account', many: true }),
    invoices: many('Invoice.businessAccount'),
    orders: many('Order.businessAccount'),
    savedCards: many('SavedCard.businessAccount'),
    notes: longText(),
    ...trackingFields,
  },
})

export const AccountContact = list({
  access: { operation: { query: permissions.canAccessDashboard, create: permissions.canManageAccounts, update: permissions.canManageAccounts, delete: permissions.canManageAccounts } },
  hooks: {
    resolveInput: ({ operation, resolvedData }) => {
      const data: Record<string, unknown> = { ...resolvedData }
      if (typeof data.email === 'string') data.email = data.email.trim().toLowerCase()
      if (operation === 'create' && !data.publicToken) data.publicToken = newPublicToken()
      return data
    },
  },
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'account', 'email', 'canPlaceOrders', 'canPay'] } },
  fields: {
    account: requiredRelation('BusinessAccount.contacts'),
    user: relationship({ ref: 'User.accountContacts', ...fieldKit.commandOnly }),
    name: name(),
    email: text({ isIndexed: true }),
    phone: text(),
    canPlaceOrders: flag(true),
    canViewInvoices: flag(true),
    canPay: flag(false),
    publicToken: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    ...trackingFields,
  },
})

/** A card on file. Never a card number: the provider's ids stay on the server, staff see brand and last four. */
export const SavedCard = list({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: 'last4', listView: { initialColumns: ['customer', 'businessAccount', 'brand', 'last4', 'status', 'isDefault'] } }),
  fields: {
    customer: relationship({ ref: 'Customer.savedCards' }),
    businessAccount: relationship({ ref: 'BusinessAccount.savedCards' }),
    provider: choice(['stripe'], 'stripe'),
    providerCustomerId: text(fieldKit.secret),
    providerPaymentMethodId: text({ isIndexed: true, ...fieldKit.secret }),
    brand: text(),
    last4: text(),
    expMonth: integer(),
    expYear: integer(),
    isDefault: flag(false),
    consentAt: timestamp(),
    consentText: longText(),
    status: choice(['active', 'removed', 'failed'], 'active'),
    payments: relationship({ ref: 'Payment.savedCard', many: true }),
    ...trackingFields,
  },
})
