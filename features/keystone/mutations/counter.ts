import type { Ctx } from './index'
import { run } from './run'
import * as approvals from '../utils/approvals'
import * as customers from '../utils/customers'
import * as orders from '../utils/orders'
import * as payments from '../utils/payments'
import * as setup from '../utils/setup'
import * as storeImages from '../utils/store-images'
import * as views from '../utils/views'
import * as workflow from '../utils/workflow'

/** Counter and setup commands of dossier 5.9. Resolvers only pass arguments on; the work is in `utils/`. */

type A = Record<string, any>

export const counterTypeDefs = {
  inputs: `
    input AddressInput { id: ID, label: String, address1: String, address2: String, city: String, region: String, postalCode: String, instructions: String, leaveAtDoorOk: Boolean, isDefault: Boolean }
    input CustomerInput { id: ID, firstName: String, lastName: String, phone: String, email: String, notes: String, alertNote: String, preferences: JSON, smsOptIn: Boolean, emailOptIn: Boolean, marketingOptIn: Boolean, priceListId: ID, standingDiscountBps: Int, taxExempt: Boolean, taxExemptNote: String, businessAccountId: ID, homeLocationId: ID, address: AddressInput }
    input PieceInput { description: String, color: String, brand: String, material: String, pattern: String, conditionNotes: JSON, conditionText: String, labelCode: String }
    input TaskInput { name: String, detail: String, priceAmount: Int, dueAt: String, assignedToId: ID, vendorId: ID }
    input OrderLineInput { productId: ID, name: String, kind: String, quantity: Int, weightGrams: Int, unitPrice: Int, overrideReason: String, discountAmount: Int, upchargeIds: [ID!], taxable: Boolean, notes: String, itemNotes: JSON, pieces: [PieceInput!], tasks: [TaskInput!], releaseAcceptedBy: String, dueAt: String }
    input DiscountInput { percentBps: Int, amount: Int, label: String }
    input OrderDraftInput { customerId: ID, locationId: ID, lines: [OrderLineInput!], isQuickDrop: Boolean, bagsIn: Int, isExpress: Boolean, priceListId: ID, promoCode: String, promisedAt: String, customerNote: String, staffNote: String, accountReference: String, billToAccount: Boolean, discount: DiscountInput, approvalToken: String, idempotencyKey: String }
    input LineChangeInput { id: ID!, reweighGrams: Int, discountAmount: Int, unitPrice: Int, overrideReason: String, notes: String, releaseAcceptedBy: String }
    input AmendOrderInput { orderId: ID!, addLines: [OrderLineInput!], removeLineIds: [ID!], updateLines: [LineChangeInput!], promoCode: String, discount: DiscountInput, clearDiscount: Boolean, promisedAt: String, customerNote: String, staffNote: String, bagsIn: Int, reason: String, approvalToken: String }
    input TakePaymentInput { tender: String!, amount: Int, tenderedAmount: Int, reference: String, idempotencyKey: String! }
    input OnboardingBusinessInput { name: String!, phone: String, email: String, website: String, timezone: String, currencyCode: String, countryCode: String, locale: String, weightUnit: String }
    input OnboardingLocationInput { name: String, code: String, address1: String, address2: String, city: String, region: String, postalCode: String, phone: String }
    input OnboardingProductInput { name: String!, price: Int, expressPrice: Int }
    input OnboardingSectionInput { kind: String!, name: String, products: [OnboardingProductInput!]! }
    input OnboardingTaxInput { rateBps: Int, name: String, pricesIncludeTax: Boolean }
    input OnboardingTurnaroundInput { standardDays: Int, cutoffTime: String, expressHours: Int, closedWeekdays: [Int!], trackingLevel: String }
    input OnboardingDeliveryInput { postalCodes: [String!], weekdays: [Int!], windowStart: String, windowEnd: String, maxBookings: Int, feeAmount: Int, minimumAmount: Int }
    input OnboardingInput { business: OnboardingBusinessInput!, location: OnboardingLocationInput!, services: [String!], catalog: [OnboardingSectionInput!], tax: OnboardingTaxInput, turnaround: OnboardingTurnaroundInput, delivery: OnboardingDeliveryInput }
  `,
  query: `
    setupStatus: CommandResult!
    starterCatalog(services: [String!]): CommandResult!
    posCatalog(priceListId: ID, customerId: ID): CommandResult!
    findCustomers(query: String, limit: Int): CommandResult!
    customerDetail(id: ID!): CommandResult!
    priceQuote(input: OrderDraftInput!): CommandResult!
    findOrders(query: String, tab: String, locationId: ID, customerId: ID, skip: Int, take: Int): CommandResult!
    orderDetail(id: ID, ticketNumber: String): CommandResult!
    readyOrdersForCustomer(customerId: ID!): CommandResult!
  `,
  mutation: `
    runOnboarding(input: OnboardingInput!): CommandResult!
    setStoreImage(kind: String!, image: Upload!): CommandResult!
    removeStoreImage(kind: String!): CommandResult!
    saveCustomer(input: CustomerInput!): CommandResult!
    mergeCustomers(keepId: ID!, mergeId: ID!, approvalToken: String): CommandResult!
    createCounterOrder(input: OrderDraftInput!): CommandResult!
    detailOrder(orderId: ID!, lines: [OrderLineInput!]!, promisedAt: String, staffNote: String, approvalToken: String): CommandResult!
    amendOrder(input: AmendOrderInput!): CommandResult!
    setOrderHold(orderId: ID!, onHold: Boolean!, reason: String, note: String): CommandResult!
    cancelOrder(orderId: ID!, reason: String!, goodsReturned: Boolean): CommandResult!
    reassignOrderCustomer(orderId: ID!, customerId: ID!, reason: String!, approvalToken: String): CommandResult!
    startProcessing(orderIds: [ID!]!): CommandResult!
    markReady(orderIds: [ID!]!, rackLabel: String, bagsOut: Int, hangingCount: Int, confirmedPieceCount: Int, releaseShort: Boolean, approvalToken: String): CommandResult!
    setRack(orderIds: [ID!]!, rackLabel: String!): CommandResult!
    releaseOrder(orderIds: [ID!]!, payment: TakePaymentInput, releaseUnpaid: Boolean, overrideReason: String, approvalToken: String): CommandResult!
    reopenOrder(orderId: ID!, reason: String!, approvalToken: String): CommandResult!
    reprint(orderId: ID!, what: String!): CommandResult!
    recordPayment(orderIds: [ID!]!, tender: String!, amount: Int, tenderedAmount: Int, reference: String, idempotencyKey: String!): CommandResult!
    approveWithPin(pin: String!, action: String!, subjectId: ID, amount: Int, reason: String): CommandResult!
    setMyPin(pin: String!): CommandResult!
    setStaffPin(userId: ID!, pin: String): CommandResult!
  `,
}

const q = <I>(fn: (prisma: Ctx['prisma'], session: Ctx['session'], input: I) => Promise<unknown>, pick: (args: A) => I = (args) => args as I) =>
  (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, ctx.session, pick(args)))
const input = (args: A) => args.input

export const counterResolvers = {
  Query: {
    setupStatus: (_: unknown, __: A, ctx: Ctx) => run(() => setup.setupStatus(ctx.prisma, ctx.session)),
    starterCatalog: q(setup.starterCatalog),
    posCatalog: q(setup.posCatalog),
    findCustomers: q(customers.findCustomers),
    customerDetail: q(customers.customerDetail),
    priceQuote: q(orders.priceQuote, input),
    findOrders: q(views.findOrders),
    orderDetail: q(views.orderDetail),
    readyOrdersForCustomer: q(views.readyOrdersForCustomer),
  },
  Mutation: {
    runOnboarding: q(setup.runOnboarding, input),
    setStoreImage: (_: unknown, args: A, ctx: Ctx) => run(() => storeImages.setStoreImage(ctx.prisma, ctx.session, args as never, ctx.sudo().images('dc_images'))),
    removeStoreImage: (_: unknown, args: A, ctx: Ctx) => run(() => storeImages.removeStoreImage(ctx.prisma, ctx.session, args as never, ctx.sudo().images('dc_images'))),
    saveCustomer: q(customers.saveCustomer, input),
    mergeCustomers: q(customers.mergeCustomers),
    createCounterOrder: q(orders.createCounterOrder, input),
    detailOrder: q(orders.detailOrder),
    amendOrder: q(orders.amendOrder, input),
    setOrderHold: q(orders.setOrderHold),
    cancelOrder: q(orders.cancelOrder),
    reassignOrderCustomer: q(orders.reassignOrderCustomer),
    startProcessing: q(workflow.startProcessing),
    markReady: q(workflow.markReady),
    setRack: q(workflow.setRack),
    releaseOrder: q(workflow.releaseOrder),
    reopenOrder: q(workflow.reopenOrder),
    reprint: q(views.reprint),
    recordPayment: q(payments.recordPayment),
    approveWithPin: q(approvals.approveWithPin),
    setMyPin: q(approvals.setMyPin),
    setStaffPin: q(approvals.setStaffPin),
  },
}
