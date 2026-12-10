import { list } from '@keystone-6/core'
import { json, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { at, choice, commandList, commandUi, configList, fieldKit, flag, longText, serverOnly, userRef } from './fields'
import { integer } from '@keystone-6/core/fields'

/** Donor: Restaurant `IdempotencyKey`. One row per keyed command call; a replay returns the stored result. */
export const IdempotencyKey = list({
  ...serverOnly,
  fields: {
    key: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    scope: text({ validation: { isRequired: true } }),
    requestHash: text(),
    result: json(),
    status: choice(['started', 'done'], 'started'),
    ...trackingFields,
  },
})

/** Donor: Restaurant `ManagerApproval`. Who approved which money action, for whom, and why. */
export const ManagerApproval = list({
  access: commandList(permissions.canApproveMoney),
  ui: commandUi({ labelField: 'action', listView: { initialColumns: ['action', 'subjectKind', 'requestedBy', 'approvedBy', 'amount', 'at'] } }),
  fields: {
    action: text({ validation: { isRequired: true }, isIndexed: true }),
    subjectKind: text(),
    subjectId: text({ isIndexed: true }),
    requestedBy: userRef(),
    approvedBy: userRef(),
    reason: longText(),
    amount: integer(),
    status: choice(['approved', 'consumed', 'expired'], 'approved'),
    tokenHash: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    expiresAt: timestamp(),
    consumedAt: timestamp(),
    at: at(),
    ...trackingFields,
  },
})

/** Donor: Restaurant `AuditEvent`. Settings, price, role and customer-merge changes. */
export const AuditEvent = list({
  access: commandList(permissions.canManageSettings),
  ui: commandUi({ labelField: 'action', listView: { initialColumns: ['action', 'subjectKind', 'subjectId', 'actor', 'at'] } }),
  fields: {
    actor: userRef(),
    action: text({ validation: { isRequired: true }, isIndexed: true }),
    subjectKind: text({ isIndexed: true }),
    subjectId: text(),
    before: json(),
    after: json(),
    at: at(),
    ...trackingFields,
  },
})

/** Donor: Tutor `NotificationLog`. One message per event per channel; `unknown` is never resent blindly. */
export const NotificationLog = list({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: 'kind', listView: { initialColumns: ['kind', 'channel', 'to', 'status', 'createdAt'] } }),
  fields: {
    kind: text({ validation: { isRequired: true }, isIndexed: true }),
    channel: choice(['email', 'sms'], 'email'),
    to: text(),
    subject: text(),
    body: longText(),
    link: text(),
    status: choice(['sent', 'failed', 'skipped', 'unknown'], 'skipped', { isIndexed: true }),
    error: text(),
    customer: relationship({ ref: 'Customer' }),
    order: relationship({ ref: 'Order' }),
    stop: relationship({ ref: 'DeliveryStop' }),
    invoice: relationship({ ref: 'Invoice' }),
    claim: relationship({ ref: 'Claim' }),
    deliveryKey: text({ isIndexed: 'unique', validation: { isRequired: true }, ...fieldKit.secret }),
    ...trackingFields,
  },
})

export const MessageTemplate = list({
  access: configList(permissions.canManageSettings, { delete: false }),
  ui: { labelField: 'kind', hideDelete: true, listView: { initialColumns: ['kind', 'isEnabled', 'emailSubject'] } },
  fields: {
    kind: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    smsText: longText(),
    emailSubject: text(),
    emailBody: longText(),
    isEnabled: flag(true),
    ...trackingFields,
  },
})

/** Stops two job runs overlapping. */
export const JobRun = list({
  access: commandList(permissions.canManageSettings),
  ui: commandUi({ labelField: 'name', listView: { initialColumns: ['name', 'startedAt', 'finishedAt'] } }),
  fields: {
    name: text({ validation: { isRequired: true }, isIndexed: 'unique' }),
    startedAt: timestamp(),
    finishedAt: timestamp(),
    result: json(),
    leaseUntil: timestamp(),
    ...trackingFields,
  },
})
