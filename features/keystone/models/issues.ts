import { list } from '@keystone-6/core'
import { calendarDay, integer, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { amount, choice, commandList, commandUi, fieldKit, flag, longText, requiredRelation, userRef } from './fields'

export const ISSUE_KINDS = ['missing_piece', 'damage', 'stain_remains', 'press_quality', 'wrong_item_returned', 'late', 'billing', 'other'] as const
export const CLAIM_STATES = ['open', 'investigating', 'offered', 'accepted', 'settled', 'denied', 'rejected_by_customer', 'closed', 'withdrawn'] as const

/** Dossier 3.6 / 5.8. An issue may spawn a redo order, a claim, both or neither. */
export const OrderIssue = list({
  access: commandList(permissions.canSeeIssues),
  ui: commandUi({ labelField: 'kind', listView: { initialColumns: ['order', 'kind', 'status', 'reportedBy', 'createdAt'] } }),
  fields: {
    order: requiredRelation('Order.issues'),
    garments: relationship({ ref: 'Garment.issues', many: true }),
    kind: choice(ISSUE_KINDS, 'other'),
    description: longText(),
    stageWhenReported: text(),
    status: choice(['open', 'resolved'], 'open', { isIndexed: true }),
    resolution: longText(),
    reportedBy: userRef(),
    reportedByCustomer: flag(false),
    resolvedBy: userRef(),
    resolvedAt: timestamp(),
    redoOrder: relationship({ ref: 'Order' }),
    claim: relationship({ ref: 'Claim.issue' }),
    photos: relationship({ ref: 'OrderPhoto.issue', many: true }),
    ...trackingFields,
  },
})

export const Claim = list({
  access: commandList(permissions.canManageIssues),
  ui: commandUi({ labelField: 'number', listView: { initialColumns: ['number', 'customer', 'kind', 'status', 'offeredAmount', 'settledAmount'] } }),
  fields: {
    number: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    customer: requiredRelation('Customer'),
    order: requiredRelation('Order.claims'),
    issue: relationship({ ref: 'OrderIssue.claim' }),
    kind: choice(['damaged', 'lost'], 'damaged'),
    status: choice(CLAIM_STATES, 'open', { isIndexed: true }),
    customerStatement: longText(),
    investigationNotes: longText(),
    responsibility: choice(['undetermined', 'cleaner', 'manufacturer', 'customer', 'pre_existing'], 'undetermined'),
    lines: relationship({ ref: 'ClaimLine.claim', many: true }),
    offeredAmount: amount(),
    settledAmount: amount(),
    method: choice(['account_credit', 'refund_to_payment', 'cash', 'check'], 'account_credit'),
    waiveOrderCharges: flag(false),
    denialReason: longText(),
    offeredAt: timestamp(),
    acceptedAt: timestamp(),
    acceptedVia: choice(['none', 'link', 'in_person', 'phone'], 'none'),
    settledAt: timestamp(),
    handledBy: userRef(),
    openedBy: userRef(),
    openedByCustomer: flag(false),
    publicToken: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    photos: relationship({ ref: 'OrderPhoto.claim', many: true }),
    refunds: relationship({ ref: 'Refund.claim', many: true }),
    ...trackingFields,
  },
})

export const ClaimLine = list({
  access: commandList(permissions.canManageIssues),
  ui: commandUi({ labelField: 'description', listView: { initialColumns: ['claim', 'description', 'replacementCostAmount', 'straightLinePct', 'amount'] } }),
  fields: {
    claim: requiredRelation('Claim.lines'),
    garment: relationship({ ref: 'Garment.claimLines' }),
    description: text(),
    replacementCostAmount: amount({ validation: { isRequired: true, min: 0 } }),
    purchasedOn: calendarDay(),
    ageMonths: integer({ validation: { min: 0 } }),
    lifeExpectancyYears: integer({ validation: { min: 1 } }),
    condition: choice(['excellent', 'average', 'poor'], 'average'),
    straightLinePct: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 }, ui: { description: 'Calculated starting point; the manager decides the final amount.' } }),
    adjustmentPct: integer({ defaultValue: 0, validation: { isRequired: true, min: 0, max: 100 } }),
    amount: amount({ validation: { isRequired: true, min: 0 } }),
    ...trackingFields,
  },
})
