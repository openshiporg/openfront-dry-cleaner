import { list } from '@keystone-6/core'
import { calendarDay, integer, json, relationship, text, timestamp } from '@keystone-6/core/fields'

import { permissions } from '../access'
import { trackingFields } from './trackingFields'
import { at, choice, commandList, commandUi, configList, count, fieldKit, flag, longText, name, prismaExtras, requiredRelation, userRef } from './fields'

const hhmm = { regex: /^([01]\d|2[0-3]):[0-5]\d$/, explanation: 'Use 24-hour time, e.g. 09:00.' }
export const normalisePostalCode = (value: unknown) => String(value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')

type RouteRow = { id: string; isActive: boolean; postalCodes: unknown }

/** Dossier 5.7 (D8). A route serves a list of postal codes; a code belongs to one active route only. */
export const Route = list({
  access: configList(permissions.canManageDelivery),
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'isActive', 'defaultDriver', 'location'] } },
  hooks: {
    resolveInput: ({ resolvedData }) => {
      if (!Array.isArray(resolvedData.postalCodes)) return resolvedData
      return { ...resolvedData, postalCodes: [...new Set((resolvedData.postalCodes as unknown[]).map(normalisePostalCode).filter(Boolean))] }
    },
    validate: async ({ operation, item, resolvedData, context, addValidationError }) => {
      if (operation === 'delete') return
      const current = item as unknown as RouteRow | undefined
      const codes = (resolvedData.postalCodes ?? current?.postalCodes ?? []) as unknown
      if (!Array.isArray(codes)) return addValidationError('Postal codes must be a list.')
      const active = resolvedData.isActive ?? current?.isActive ?? true
      if (!active || !codes.length) return
      // Sudo: the uniqueness rule covers every route, whoever is saving this one.
      const others = (await context.sudo().db.Route.findMany({ where: { isActive: { equals: true } } })) as unknown as RouteRow[]
      for (const other of others) {
        if (other.id === current?.id) continue
        const clash = (Array.isArray(other.postalCodes) ? other.postalCodes : []).find((code) => codes.includes(code))
        if (clash) return addValidationError(`Postal code ${clash} is already on another active route.`)
      }
    },
  },
  fields: {
    name: name(),
    isActive: flag(true),
    postalCodes: json({ defaultValue: [] }),
    priceList: relationship({ ref: 'PriceList' }),
    deliveryFeeAmount: integer({ validation: { min: 0 }, ui: { description: 'Empty = the store setting.' } }),
    minimumAmount: integer({ validation: { min: 0 }, ui: { description: 'Empty = the store setting.' } }),
    defaultDriver: userRef(),
    location: relationship({ ref: 'Location', ui: { description: 'Where this route\'s bags arrive.' } }),
    slots: relationship({ ref: 'RouteSlot.route', many: true }),
    customers: relationship({ ref: 'Customer.route', many: true, ...fieldKit.commandOnly }),
    lockerSites: relationship({ ref: 'LockerSite.route', many: true, ...fieldKit.commandOnly }),
    ...trackingFields,
  },
})

export const RouteSlot = list({
  db: prismaExtras('@@index([routeId, weekday])'),
  access: configList(permissions.canManageDelivery),
  ui: { labelField: 'startTime', listView: { initialColumns: ['route', 'weekday', 'startTime', 'endTime', 'maxBookings', 'availableFor', 'isActive'] } },
  hooks: {
    validate: ({ operation, item, resolvedData, addValidationError }) => {
      if (operation === 'delete') return
      const row = item as unknown as { startTime?: string; endTime?: string } | undefined
      const start = (resolvedData.startTime ?? row?.startTime) as string | undefined
      const end = (resolvedData.endTime ?? row?.endTime) as string | undefined
      if (start && end && start >= end) addValidationError('The slot must end after it starts.')
    },
  },
  fields: {
    route: requiredRelation('Route.slots'),
    weekday: integer({ validation: { isRequired: true, min: 0, max: 6 }, ui: { description: '0 = Sunday … 6 = Saturday.' } }),
    startTime: text({ validation: { isRequired: true, match: hhmm } }),
    endTime: text({ validation: { isRequired: true, match: hhmm } }),
    maxBookings: integer({ defaultValue: 10, validation: { isRequired: true, min: 1 } }),
    availableFor: choice(['both', 'pickup', 'delivery'], 'both'),
    isActive: flag(true),
    ...trackingFields,
  },
})

/** A customer pickup or delivery. Commands only; the slot's capacity is taken under a lock. */
export const DeliveryStop = list({
  db: prismaExtras('@@index([date, routeId, status])', '@@index([runId, sequence])', '@@index([slotId, date])'),
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: 'address1', listView: { initialColumns: ['kind', 'date', 'windowStart', 'customer', 'status', 'driver'] } }),
  fields: {
    kind: choice(['pickup', 'delivery'], 'pickup'),
    source: choice(['address', 'locker'], 'address'),
    order: requiredRelation('Order.stops'),
    customer: relationship({ ref: 'Customer' }),
    route: relationship({ ref: 'Route' }),
    slot: relationship({ ref: 'RouteSlot' }),
    date: calendarDay({ validation: { isRequired: true } }),
    windowStart: text(),
    windowEnd: text(),
    contactName: text(),
    contactPhone: text(),
    address1: text(),
    address2: text(),
    city: text(),
    region: text(),
    postalCode: text(),
    instructions: longText(),
    leaveAtDoorOk: flag(false),
    lockerSite: relationship({ ref: 'LockerSite.stops' }),
    lockerNumber: text(),
    status: choice(['scheduled', 'assigned', 'en_route', 'arrived', 'completed', 'failed', 'cancelled'], 'scheduled', { isIndexed: true }),
    run: relationship({ ref: 'RouteRun.stops' }),
    sequence: integer({ defaultValue: 0, validation: { isRequired: true } }),
    driver: userRef(),
    bagCount: count(0),
    pieceCount: count(0),
    proofNote: longText(),
    leftAt: choice(['none', 'handed', 'door', 'concierge', 'locker'], 'none'),
    failReason: choice(['none', 'not_home', 'nothing_out', 'no_access', 'refused', 'other'], 'none'),
    failNote: text(),
    rescheduledFrom: relationship({ ref: 'DeliveryStop.rescheduledTo' }),
    rescheduledTo: relationship({ ref: 'DeliveryStop.rescheduledFrom', many: true }),
    recurring: relationship({ ref: 'RecurringPickup.stops' }),
    arrivedAt: timestamp(),
    completedAt: timestamp(),
    photos: relationship({ ref: 'OrderPhoto.stop', many: true }),
    events: relationship({ ref: 'StopEvent.stop', many: true }),
    ...trackingFields,
  },
})

export const StopEvent = list({
  db: prismaExtras('@@index([stopId, at])'),
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: 'toStatus' }),
  fields: {
    stop: requiredRelation('DeliveryStop.events'),
    fromStatus: text(),
    toStatus: text({ validation: { isRequired: true } }),
    actor: userRef(),
    actorKind: choice(['staff', 'customer', 'driver', 'system'], 'staff'),
    note: text(),
    at: at({ isIndexed: false }),
    ...trackingFields,
  },
})

/** One driver's work on one route on one day. */
export const RouteRun = list({
  db: prismaExtras('@@unique([routeId, date, driverId])'),
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: 'date', listView: { initialColumns: ['route', 'date', 'driver', 'status'] } }),
  fields: {
    route: requiredRelation('Route'),
    date: calendarDay({ validation: { isRequired: true }, isIndexed: true }),
    driver: requiredRelation('User'),
    status: choice(['planned', 'started', 'finished'], 'planned'),
    startedAt: timestamp(),
    finishedAt: timestamp(),
    stops: relationship({ ref: 'DeliveryStop.run', many: true }),
    ...trackingFields,
  },
})

export const RecurringPickup = list({
  access: commandList(permissions.canSeeDelivery),
  ui: commandUi({ labelField: 'frequency', listView: { initialColumns: ['customer', 'frequency', 'nextDate', 'status'] } }),
  fields: {
    customer: requiredRelation('Customer.recurringPickups'),
    address: relationship({ ref: 'CustomerAddress' }),
    route: relationship({ ref: 'Route' }),
    slot: relationship({ ref: 'RouteSlot' }),
    frequency: choice(['weekly', 'biweekly', 'every_4_weeks'], 'weekly'),
    nextDate: calendarDay({ isIndexed: true }),
    autoDeliverySlot: relationship({ ref: 'RouteSlot' }),
    servicesRequested: json({ defaultValue: [] }),
    bagCount: integer({ defaultValue: 1, validation: { isRequired: true, min: 1 } }),
    note: text(),
    status: choice(['active', 'paused', 'ended'], 'active', { isIndexed: true }),
    skipDates: json({ defaultValue: [] }),
    lastGeneratedFor: calendarDay(),
    lastReminderFor: calendarDay(),
    publicToken: text({ isIndexed: 'unique', db: { isNullable: true }, ...fieldKit.secret }),
    stops: relationship({ ref: 'DeliveryStop.recurring', many: true }),
    ...trackingFields,
  },
})

/** Lockers in a lobby, or a drop location without numbered doors (D16). */
export const LockerSite = list({
  access: configList(permissions.canManageDelivery),
  ui: { labelField: 'name', listView: { initialColumns: ['name', 'kind', 'city', 'isActive'] } },
  fields: {
    name: name(),
    kind: choice(['regular', 'drop_location'], 'regular'),
    address1: text(),
    address2: text(),
    city: text(),
    region: text(),
    postalCode: text(),
    lockerMin: integer({ defaultValue: 1, validation: { isRequired: true, min: 0 } }),
    lockerMax: integer({ defaultValue: 20, validation: { isRequired: true, min: 0 } }),
    route: relationship({ ref: 'Route.lockerSites' }),
    location: relationship({ ref: 'Location', ui: { description: 'The store that services this site.' } }),
    instructions: longText(),
    deliveryFeeAmount: integer({ validation: { min: 0 } }),
    isActive: flag(true),
    orders: relationship({ ref: 'Order.lockerSite', many: true, ...fieldKit.commandOnly }),
    stops: relationship({ ref: 'DeliveryStop.lockerSite', many: true, ...fieldKit.commandOnly }),
    ...trackingFields,
  },
})
