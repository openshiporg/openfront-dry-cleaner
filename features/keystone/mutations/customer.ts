import type { Ctx } from './index'
import { run } from './run'
import * as portal from '../utils/customer-portal'
import * as delivery from '../utils/delivery'

/** Public and signed-in customer commands (dossier 5.9, storefront rows S1 to S15). Resolvers only pass arguments on; the work is in `utils/`. */

type A = Record<string, any>
const pub = (fn: (prisma: Ctx['prisma'], input: any) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, args))
const me = (fn: (prisma: Ctx['prisma'], session: Ctx['session'], input: any) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, ctx.session, args))

export const customerTypeDefs = {
  inputs: `
    input GuestPickupInput { smsConsent: Boolean, firstName: String, lastName: String, phone: String, email: String, address: AddressInput!, slotId: ID!, date: String!, deliverySlotId: ID, deliveryDate: String, servicesRequested: [String!], bagCount: Int, isExpress: Boolean, customerNote: String, instructions: String, idempotencyKey: String! }
    input MyPickupInput { addressId: ID, address: AddressInput, slotId: ID!, date: String!, deliverySlotId: ID, deliveryDate: String, servicesRequested: [String!], bagCount: Int, isExpress: Boolean, customerNote: String, instructions: String, idempotencyKey: String! }
    input MyRecurringInput { addressId: ID, slotId: ID, frequency: String, startDate: String, autoDeliverySlotId: ID, servicesRequested: [String!], bagCount: Int, note: String }
  `,
  query: `
    publicStore: CommandResult!
    publicPriceList: CommandResult!
    publicLockerSites: CommandResult!
    trackOrder(token: String, ticketNumber: String, phoneLast4: String): CommandResult!
    myProfile: CommandResult!
    myAddresses: CommandResult!
    myPreferences: CommandResult!
    myOrders(filter: String, skip: Int, take: Int): CommandResult!
    myOrder(id: ID!): CommandResult!
    myRecurringPickup: CommandResult!
  `,
  mutation: `
    startGuestPickup(input: GuestPickupInput!): CommandResult!
    skipRecurringPickup(token: String!, date: String!): CommandResult!
    claimCustomerAccount(token: String!, password: String!, email: String): CommandResult!
    updateMyProfile(firstName: String, lastName: String, phone: String, email: String, smsOptIn: Boolean, emailOptIn: Boolean, marketingOptIn: Boolean): CommandResult!
    saveMyAddress(input: AddressInput!): CommandResult!
    removeMyAddress(addressId: ID!): CommandResult!
    saveMyPreferences(preferences: JSON!): CommandResult!
    requestPickup(input: MyPickupInput!): CommandResult!
    placeLockerOrder(lockerSiteId: ID!, lockerNumber: String, servicesRequested: [String!], bagCount: Int, isExpress: Boolean, customerNote: String, idempotencyKey: String!): CommandResult!
    scheduleMyDelivery(orderId: ID!, slotId: ID!, date: String!, addressId: ID): CommandResult!
    rescheduleMyStop(stopId: ID!, slotId: ID!, date: String!): CommandResult!
    cancelMyOrder(orderId: ID!, reason: String): CommandResult!
    repeatMyOrder(orderId: ID, slotId: ID, date: String, idempotencyKey: String!): CommandResult!
    saveMyRecurringPickup(input: MyRecurringInput!): CommandResult!
    pauseMyRecurringPickup(paused: Boolean): CommandResult!
    skipMyRecurringPickup(date: String!): CommandResult!
  `,
}

export const customerResolvers = {
  Query: {
    publicStore: pub((prisma) => portal.publicStore(prisma)),
    publicPriceList: pub((prisma) => portal.publicPriceList(prisma)),
    publicLockerSites: pub((prisma) => portal.publicLockerSites(prisma)),
    trackOrder: pub(portal.trackOrder),
    myProfile: me((prisma, session) => portal.myProfile(prisma, session)),
    myAddresses: me((prisma, session) => portal.myAddresses(prisma, session)),
    myPreferences: me((prisma, session) => portal.myPreferences(prisma, session)),
    myOrders: me(portal.myOrders),
    myOrder: me(portal.myOrder),
    myRecurringPickup: me((prisma, session) => portal.myRecurringPickup(prisma, session)),
  },
  Mutation: {
    startGuestPickup: (_: unknown, args: A, ctx: Ctx) => run(() => portal.startGuestPickup(ctx.prisma, args.input)),
    skipRecurringPickup: pub(portal.skipRecurringPickup),
    // The login is made through Keystone with elevated rights: a signed-out visitor cannot create users, and the password field hashes the password. The token proved which customer it is for.
    claimCustomerAccount: (_: unknown, args: A, ctx: Ctx) => run(() => portal.claimCustomerAccount(ctx.prisma, args as never,
      async (data) => ({ id: (await ctx.sudo().db.User.createOne({ data })).id }),
      async (email) => (await ctx.sudo().db.User.count({ where: { email: { equals: email } } })) > 0)),
    updateMyProfile: me(portal.updateMyProfile),
    saveMyAddress: (_: unknown, args: A, ctx: Ctx) => run(() => portal.saveMyAddress(ctx.prisma, ctx.session, args.input)),
    removeMyAddress: me(portal.removeMyAddress),
    saveMyPreferences: me(portal.saveMyPreferences),
    requestPickup: (_: unknown, args: A, ctx: Ctx) => run(() => portal.requestPickup(ctx.prisma, ctx.session, args.input)),
    placeLockerOrder: me(portal.placeLockerOrder),
    scheduleMyDelivery: me(portal.scheduleMyDelivery),
    rescheduleMyStop: me(portal.rescheduleMyStop),
    cancelMyOrder: me(portal.cancelMyOrder),
    repeatMyOrder: me(portal.repeatMyOrder),
    saveMyRecurringPickup: (_: unknown, args: A, ctx: Ctx) => run(() => portal.saveMyRecurringPickup(ctx.prisma, ctx.session, args.input)),
    pauseMyRecurringPickup: me(portal.pauseMyRecurringPickup),
    skipMyRecurringPickup: me(portal.skipMyRecurringPickup),
  },
}
// availableSlots is public and lives with delivery; it is wired here so the storefront finds every customer command in one place.
export const slotsTypeDefs = { query: `availableSlots(postalCode: String, routeId: ID, kind: String, fromDate: String, days: Int, pickupSlotId: ID, pickupDate: String, orderId: ID, token: String): CommandResult!
    checkServiceArea(postalCode: String!): CommandResult!` }
export const slotsResolvers = { Query: {
  availableSlots: (_: unknown, args: A, ctx: Ctx) => run(() => delivery.availableSlots(ctx.prisma, ctx.session, args)),
  checkServiceArea: pub(delivery.checkServiceArea),
} }
