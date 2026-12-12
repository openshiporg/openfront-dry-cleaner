import type { Ctx } from './index'
import { run } from './run'
import * as delivery from '../utils/delivery'

/** Delivery desk and driver commands of dossier 5.9. Resolvers only pass arguments on; the work is in `utils/`. */

type A = Record<string, any>
const q = (fn: (prisma: Ctx['prisma'], session: Ctx['session'], input: any) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, ctx.session, args))

export const deliveryTypeDefs = {
  inputs: `
    input PickupForCustomerInput { customerId: ID!, addressId: ID, address: AddressInput, slotId: ID, date: String, lockerSiteId: ID, lockerNumber: String, deliverySlotId: ID, deliveryDate: String, servicesRequested: [String!], bagCount: Int, isExpress: Boolean, customerNote: String, instructions: String, idempotencyKey: String! }
    input RecurringPickupInput { customerId: ID, addressId: ID, slotId: ID, frequency: String, startDate: String, autoDeliverySlotId: ID, servicesRequested: [String!], bagCount: Int, note: String, status: String }
    input CompleteStopInput { stopId: ID!, bagCount: Int, pieceCount: Int, note: String, leftAt: String, lockerNumber: String, lockerCode: String, payment: TakePaymentInput, chargeCard: Boolean, idempotencyKey: String }
  `,
  query: `
    deliveryBoard(date: String, routeId: ID): CommandResult!
    myRun(date: String): CommandResult!
    recurringSchedules(status: String, take: Int): CommandResult!
  `,
  mutation: `
    createPickupForCustomer(input: PickupForCustomerInput!): CommandResult!
    scheduleDelivery(orderId: ID!, slotId: ID, date: String, addressId: ID, lockerSiteId: ID): CommandResult!
    assignStops(stopIds: [ID!]!, runId: ID, routeId: ID, date: String, driverId: ID): CommandResult!
    unassignStops(stopIds: [ID!]!): CommandResult!
    reorderRun(runId: ID!, stopIds: [ID!]!): CommandResult!
    startRun(runId: ID!): CommandResult!
    startStop(stopId: ID!, notify: Boolean): CommandResult!
    completeStop(input: CompleteStopInput!): CommandResult!
    failStop(stopId: ID!, reason: String!, note: String): CommandResult!
    rescheduleStop(stopId: ID!, slotId: ID!, date: String!): CommandResult!
    cancelStop(stopId: ID!, reason: String): CommandResult!
    receiveAtLocation(orderIds: [ID!]!, locationId: ID): CommandResult!
    saveRecurringPickup(input: RecurringPickupInput!): CommandResult!
  `,
}

export const deliveryResolvers = {
  Query: {
    deliveryBoard: q(delivery.deliveryBoard),
    myRun: q(delivery.myRun),
    recurringSchedules: q(delivery.recurringPickups),
  },
  Mutation: {
    createPickupForCustomer: (_: unknown, args: A, ctx: Ctx) => run(() => delivery.createPickupForCustomer(ctx.prisma, ctx.session, args.input)),
    scheduleDelivery: q(delivery.scheduleDelivery),
    assignStops: q(delivery.assignStops),
    unassignStops: q(delivery.unassignStops),
    reorderRun: q(delivery.reorderRun),
    startRun: q(delivery.startRun),
    startStop: q(delivery.startStop),
    completeStop: (_: unknown, args: A, ctx: Ctx) => run(() => delivery.completeStop(ctx.prisma, ctx.session, args.input)),
    failStop: q(delivery.failStop),
    rescheduleStop: q(delivery.rescheduleStop),
    cancelStop: q(delivery.cancelStop),
    receiveAtLocation: q(delivery.receiveAtLocation),
    saveRecurringPickup: (_: unknown, args: A, ctx: Ctx) => run(() => delivery.saveRecurringPickup(ctx.prisma, ctx.session, args.input)),
  },
}
