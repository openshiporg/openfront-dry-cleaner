import { list } from '@keystone-6/core'
import { calendarDay, checkbox, integer, json, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { amount, at, atMyLocations, choice, commandList, commandUi, count, fieldKit, flag, longText, name, no, prismaExtras, requiredRelation, serverOnly, userRef } from './fields'

export const TENDERS = ['card_online', 'card_on_file', 'card_external', 'cash', 'check', 'bank_transfer', 'account_credit'] as const
export const PAYMENT_STATES = ['pending', 'succeeded', 'failed', 'unknown', 'cancelled', 'partially_refunded', 'refunded'] as const
export const INVOICE_STATES = ['draft', 'open', 'partially_paid', 'paid', 'void'] as const
export const CREDIT_KINDS = ['topup', 'bonus', 'spend', 'refund', 'claim', 'goodwill', 'referral', 'adjustment', 'subscription'] as const

const fn = (description: string) => text({ validation: { isRequired: true }, ui: { description } })

/** Dossier 5.8. Donor: Restaurant `PaymentProvider` (function-name selectors resolved by the adapter registry). */
export const PaymentProvider = list({
  access: { operation: { query: permissions.canReadMoney, create: permissions.canManageSettings, update: permissions.canManageSettings, delete: no } },
  ui: { labelField: 'name', hideDelete: true, listView: { initialColumns: ['name', 'code', 'isInstalled'] } },
  fields: {
    name: name(),
    code: text({ isIndexed: 'unique', validation: { isRequired: true, match: { regex: /^pp_[a-zA-Z0-9-_]+$/, explanation: 'A provider code starts with "pp_".' } } }),
    isInstalled: checkbox({ defaultValue: true }),
    createPaymentFunction: fn('Adapter function that starts a payment.'),
    getPaymentStatusFunction: fn('Adapter function that reads a payment back from the provider.'),
    capturePaymentFunction: fn('Adapter function that charges a saved card.'),
    refundPaymentFunction: fn('Adapter function that refunds a payment.'),
    handleWebhookFunction: fn('Adapter function that verifies and reads a provider webhook.'),
    metadata: json({ defaultValue: {} }),
    payments: relationship({ ref: 'Payment.provider', many: true, ...fieldKit.commandOnly }),
    ...trackingFields,
  },
})

export const Payment = list({
  db: prismaExtras('@@index([businessDate, locationId, tender])', '@@index([status, nextRetryAt])'),
  access: commandList(permissions.canReadMoney, atMyLocations('location')),
  ui: commandUi({ labelField: 'number', listView: { initialColumns: ['number', 'tender', 'status', 'amount', 'customer', 'businessDate'] } }),
  fields: {
    number: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    provider: relationship({ ref: 'PaymentProvider.payments' }),
    tender: choice(TENDERS, 'cash', { isIndexed: true }),
    purpose: choice(['order', 'invoice', 'credit_topup'], 'order'),
    status: choice(PAYMENT_STATES, 'pending', { isIndexed: true }),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    tipAmount: amount({ validation: { isRequired: true, min: 0 } }),
    refundedAmount: amount({ validation: { isRequired: true, min: 0 } }),
    bonusAmount: amount({ validation: { isRequired: true, min: 0 }, ui: { description: 'Credit top-ups: extra credit granted on top of the amount paid.' } }),
    roundingAmount: amount({ ui: { description: 'Cash rounding applied to this payment (signed).' } }),
    currencyCode: text({ defaultValue: 'USD', validation: { isRequired: true } }),
    customer: relationship({ ref: 'Customer' }),
    businessAccount: relationship({ ref: 'BusinessAccount' }),
    invoice: relationship({ ref: 'Invoice.payments' }),
    allocations: relationship({ ref: 'PaymentAllocation.payment', many: true }),
    refunds: relationship({ ref: 'Refund.payment', many: true }),
    providerPaymentId: text({ isIndexed: true }),
    providerSessionId: text({ isIndexed: true }),
    savedCard: relationship({ ref: 'SavedCard.payments' }),
    idempotencyKey: text({ isIndexed: 'unique', validation: { isRequired: true }, ...fieldKit.secret }),
    reference: text(),
    failureCode: text(),
    failureMessage: text(),
    attempt: count(0),
    nextRetryAt: timestamp(),
    takenBy: userRef(),
    location: relationship({ ref: 'Location' }),
    businessDate: calendarDay({ isIndexed: true }),
    capturedAt: timestamp(),
    ...trackingFields,
  },
})

export const PaymentAllocation = list({
  db: prismaExtras('@@unique([paymentId, orderId])'),
  access: commandList(permissions.canReadMoney),
  ui: commandUi({ labelField: 'amount', listView: { initialColumns: ['payment', 'order', 'amount'] } }),
  fields: {
    payment: requiredRelation('Payment.allocations'),
    order: requiredRelation('Order.allocations'),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    refundedAmount: amount({ validation: { isRequired: true, min: 0 } }),
    ...trackingFields,
  },
})

export const Refund = list({
  access: commandList(permissions.canReadMoney),
  ui: commandUi({ labelField: 'reason', listView: { initialColumns: ['payment', 'amount', 'method', 'status', 'approvedBy'] } }),
  fields: {
    payment: requiredRelation('Payment.refunds'),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    reason: text(),
    method: choice(['provider', 'cash', 'check', 'card_external', 'bank_transfer', 'credit'], 'cash'),
    status: choice(['pending', 'succeeded', 'failed', 'unknown'], 'pending', { isIndexed: true }),
    providerRefundId: text(),
    failureMessage: text(),
    idempotencyKey: text({ isIndexed: 'unique', validation: { isRequired: true }, ...fieldKit.secret }),
    allocations: json({ defaultValue: [], ui: { description: 'How the refund was taken off each order: [{orderId, amount}].' } }),
    approvedBy: userRef(),
    requestedBy: userRef(),
    claim: relationship({ ref: 'Claim.refunds' }),
    location: relationship({ ref: 'Location' }),
    businessDate: calendarDay({ isIndexed: true }),
    ...trackingFields,
  },
})

/** Prepaid credit ledger. Append-only; the balance is the sum of the entries. */
export const CreditEntry = list({
  db: prismaExtras('@@index([customerId, createdAt])'),
  access: commandList(permissions.canReadMoney),
  ui: commandUi({ labelField: 'kind', listView: { initialColumns: ['customer', 'kind', 'amount', 'balanceAfterAmount', 'createdAt'] } }),
  fields: {
    customer: requiredRelation('Customer.creditEntries'),
    amount: amount({ ui: { description: 'Signed: positive adds credit, negative spends it.' } }),
    kind: choice(CREDIT_KINDS, 'adjustment'),
    order: relationship({ ref: 'Order' }),
    payment: relationship({ ref: 'Payment' }),
    claim: relationship({ ref: 'Claim' }),
    note: text(),
    actor: userRef(),
    key: text({ isIndexed: 'unique', validation: { isRequired: true }, ...fieldKit.secret }),
    balanceAfterAmount: amount(),
    ...trackingFields,
  },
})

/** A business-account statement. Donor: openfront `Invoice` + `Account`. */
export const Invoice = list({
  db: prismaExtras('@@index([businessAccountId, status])', '@@index([status, dueDate])'),
  access: commandList(permissions.canSeeAccounts),
  ui: commandUi({ labelField: 'invoiceNumber', listView: { initialColumns: ['invoiceNumber', 'businessAccount', 'status', 'totalAmount', 'balanceAmount', 'dueDate'] } }),
  fields: {
    invoiceNumber: text({ isIndexed: 'unique', db: { isNullable: true }, ui: { description: 'Assigned when the invoice is issued.' } }),
    businessAccount: requiredRelation('BusinessAccount.invoices'),
    status: choice(INVOICE_STATES, 'draft', { isIndexed: true }),
    periodStart: calendarDay(),
    periodEnd: calendarDay(),
    issuedAt: timestamp(),
    dueDate: calendarDay(),
    orders: relationship({ ref: 'Order.invoice', many: true }),
    payments: relationship({ ref: 'Payment.invoice', many: true }),
    subtotalAmount: amount(),
    discountAmount: amount(),
    taxAmount: amount(),
    totalAmount: amount(),
    paidAmount: amount(),
    balanceAmount: amount(),
    currencyCode: text({ defaultValue: 'USD', validation: { isRequired: true } }),
    poNumber: text(),
    note: longText(),
    publicToken: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    idempotencyKey: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    sentAt: timestamp(),
    voidedAt: timestamp(),
    voidReason: text(),
    createdBy: userRef(),
    ...trackingFields,
  },
})

export const DayClose = list({
  db: prismaExtras('@@unique([locationId, businessDate])'),
  access: commandList(permissions.canReadMoney, atMyLocations('location')),
  ui: commandUi({ labelField: 'businessDate', listView: { initialColumns: ['location', 'businessDate', 'countedCashAmount', 'overShortAmount', 'closedBy'] } }),
  fields: {
    location: requiredRelation('Location'),
    businessDate: calendarDay({ validation: { isRequired: true }, isIndexed: true }),
    status: choice(['closed', 'reopened'], 'closed'),
    expected: json({ defaultValue: {} }),
    countedCashAmount: amount(),
    overShortAmount: amount(),
    payoutsAmount: amount(),
    note: longText(),
    closedBy: userRef(),
    closedAt: timestamp(),
    reopenedBy: userRef(),
    reopenedAt: timestamp(),
    reopenReason: text(),
    ...trackingFields,
  },
})

export const DrawerPayout = list({
  db: prismaExtras('@@index([locationId, businessDate])'),
  access: commandList(permissions.canReadMoney, atMyLocations('location')),
  ui: commandUi({ labelField: 'reason', listView: { initialColumns: ['location', 'businessDate', 'amount', 'reason', 'by'] } }),
  fields: {
    location: requiredRelation('Location'),
    businessDate: calendarDay({ validation: { isRequired: true } }),
    amount: amount({ validation: { isRequired: true, min: 1 } }),
    reason: text({ validation: { isRequired: true } }),
    by: userRef(),
    key: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    at: at({ isIndexed: false }),
    ...trackingFields,
  },
})

/** Donor: Grocery `PaymentWebhookEvent`. Stored after the signature is verified; replays are answered from this row. */
export const PaymentWebhookEvent = list({
  ...serverOnly,
  fields: {
    provider: text({ validation: { isRequired: true } }),
    eventId: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    type: text(),
    payload: json({ defaultValue: {} }),
    status: choice(['received', 'processed', 'ignored', 'failed'], 'received', { isIndexed: true }),
    error: text(),
    processedAt: timestamp(),
    ...trackingFields,
  },
})
