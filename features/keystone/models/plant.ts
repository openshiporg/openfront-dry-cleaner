import { list } from '@keystone-6/core'
import { integer, json, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { amount, atMyLocations, choice, commandList, commandUi, configList, count, flag, longText, name, requiredRelation, userRef } from './fields'

/** One job on an alteration line: hem, taper, zipper. Has its own due date and worker. */
export const AlterationTask = list({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: 'name', listView: { initialColumns: ['name', 'order', 'status', 'assignedTo', 'dueAt'] } }),
  fields: {
    line: requiredRelation('OrderLine.alterationTasks'),
    order: requiredRelation('Order.alterationTasks'),
    name: name(),
    detail: longText(),
    priceAmount: amount({ validation: { isRequired: true, min: 0 } }),
    assignedTo: userRef(),
    vendor: relationship({ ref: 'OutsourceVendor.alterationTasks' }),
    status: choice(['todo', 'in_progress', 'done', 'cancelled'], 'todo', { isIndexed: true }),
    dueAt: timestamp({ isIndexed: true }),
    doneAt: timestamp(),
    doneBy: userRef(),
    ...trackingFields,
  },
})

/** Work moving between a store and the plant. Not a customer stop. */
export const TransferBatch = list({
  access: commandList(permissions.canAccessDashboard, atMyLocations('fromLocation', 'toLocation')),
  ui: commandUi({ labelField: 'number', listView: { initialColumns: ['number', 'fromLocation', 'toLocation', 'status', 'bagCountOut', 'pieceCountOut'] } }),
  fields: {
    number: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    fromLocation: requiredRelation('Location'),
    toLocation: requiredRelation('Location'),
    direction: choice(['to_plant', 'to_store'], 'to_plant'),
    status: choice(['open', 'in_transit', 'received'], 'open', { isIndexed: true }),
    orders: relationship({ ref: 'Order.transfers', many: true }),
    bagCountOut: count(0),
    pieceCountOut: count(0),
    bagCountIn: count(0),
    pieceCountIn: count(0),
    discrepancyNote: longText(),
    discrepancies: json({ defaultValue: [] }),
    driver: userRef(),
    createdBy: userRef(),
    departedAt: timestamp(),
    receivedAt: timestamp(),
    receivedBy: userRef(),
    ...trackingFields,
  },
})

export const OutsourceVendor = list({
  access: configList(permissions.canEditPlant),
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'services', 'typicalDays', 'isActive'] } },
  fields: {
    name: name(),
    phone: text(),
    email: text(),
    services: text(),
    typicalDays: count(7),
    isActive: flag(true),
    products: relationship({ ref: 'Product.defaultVendor', many: true, ui: { itemView: { fieldMode: 'read' }, createView: { fieldMode: 'hidden' } } }),
    jobs: relationship({ ref: 'OutsourceJob.vendor', many: true, ui: { itemView: { fieldMode: 'read' }, createView: { fieldMode: 'hidden' } } }),
    alterationTasks: relationship({ ref: 'AlterationTask.vendor', many: true, ui: { itemView: { fieldMode: 'read' }, createView: { fieldMode: 'hidden' } } }),
    ...trackingFields,
  },
})

/** Pieces out of the building: with whom, since when, due back when. */
export const OutsourceJob = list({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ labelField: 'vendorReference', listView: { initialColumns: ['vendor', 'status', 'sentAt', 'dueBackAt', 'returnedAt'] } }),
  fields: {
    vendor: requiredRelation('OutsourceVendor.jobs'),
    garments: relationship({ ref: 'Garment.outsourceJob', many: true }),
    sentAt: timestamp(),
    dueBackAt: timestamp({ isIndexed: true }),
    returnedAt: timestamp(),
    costAmount: amount({ validation: { isRequired: true, min: 0 } }),
    vendorReference: text(),
    status: choice(['out', 'returned', 'cancelled'], 'out', { isIndexed: true }),
    note: longText(),
    sentBy: userRef(),
    receivedBy: userRef(),
    ...trackingFields,
  },
})

/** A permanent label on a returning garment. Modelled now; its screens come with the heat-seal registry. */
export const GarmentLabel = list({
  access: commandList(permissions.canAccessDashboard),
  ui: commandUi({ isHidden: true, labelField: 'code' }),
  fields: {
    code: text({ isIndexed: 'unique', validation: { isRequired: true } }),
    customer: relationship({ ref: 'Customer' }),
    product: relationship({ ref: 'Product' }),
    brand: text(),
    color: text(),
    upcharges: json({ defaultValue: [] }),
    lastOrder: relationship({ ref: 'Order' }),
    ...trackingFields,
  },
})
