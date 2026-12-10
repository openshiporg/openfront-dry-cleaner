import type { Ctx } from './index'
import { run } from './run'
import * as cards from '../utils/cards'
import * as credit from '../utils/credit'
import * as dayclose from '../utils/dayclose'
import * as jobs from '../utils/jobs'
import * as refunds from '../utils/refunds'
import * as settlement from '../utils/settlement'
import * as views from '../utils/views'

/** Money commands of dossier 5.9. Resolvers only pass arguments on; the work is in `utils/`. */

type A = Record<string, any>

export const moneyTypeDefs = {
  query: `
    findPayments(query: String, tab: String, locationId: ID, customerId: ID, businessDate: String, skip: Int, take: Int): CommandResult!
    paymentDetail(id: ID!): CommandResult!
    customerCredit(customerId: ID!): CommandResult!
    myCredit: CommandResult!
    dayCloseSummary(locationId: ID, businessDate: String): CommandResult!
  `,
  mutation: `
    startCounterCheckout(orderIds: [ID!]!): CommandResult!
    payByToken(token: String!, orderIds: [ID!], tipAmount: Int): CommandResult!
    confirmPaymentReturn(sessionId: String!): CommandResult!
    payMyOrders(orderIds: [ID!]!, method: String!, tipAmount: Int, cardId: ID, idempotencyKey: String): CommandResult!
    chargeCardOnFile(orderIds: [ID!]!, cardId: ID, idempotencyKey: String!): CommandResult!
    retryCardCharge(paymentId: ID!): CommandResult!
    settlePayment(paymentId: ID!): CommandResult!
    refundPayment(paymentId: ID!, amount: Int!, reason: String!, method: String, orderId: ID, idempotencyKey: String!, approvalToken: String): CommandResult!
    settleRefund(refundId: ID!): CommandResult!
    startCardSetup(customerId: ID, returnPath: String): CommandResult!
    confirmCardSetup(setupId: String!, customerId: ID): CommandResult!
    removeSavedCard(cardId: ID!, customerId: ID!): CommandResult!
    removeMyCard(cardId: ID!): CommandResult!
    adjustCredit(customerId: ID!, amount: Int!, kind: String, reason: String!, idempotencyKey: String!, approvalToken: String): CommandResult!
    sellCredit(customerId: ID!, amount: Int!, tender: String!, reference: String, idempotencyKey: String!): CommandResult!
    buyCredit(amount: Int!): CommandResult!
    closeDay(locationId: ID, businessDate: String, countedCashAmount: Int!, note: String): CommandResult!
    reopenDay(dayCloseId: ID!, reason: String!, approvalToken: String): CommandResult!
    recordDrawerPayout(locationId: ID, amount: Int!, reason: String!, idempotencyKey: String!, approvalToken: String): CommandResult!
    runJobs(names: [String!]): CommandResult!
  `,
}

const q = <I>(fn: (prisma: Ctx['prisma'], session: Ctx['session'], input: I) => Promise<unknown>, pick: (args: A) => I = (args) => args as I) =>
  (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, ctx.session, pick(args)))
/** No session needed: the token or the processor's session id is the key. */
const open = <I>(fn: (prisma: Ctx['prisma'], input: I) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, args as I))

export const moneyResolvers = {
  Query: {
    findPayments: q(views.findPayments),
    paymentDetail: q(views.paymentDetail),
    customerCredit: q(credit.customerCredit),
    myCredit: (_: unknown, __: A, ctx: Ctx) => run(() => credit.myCredit(ctx.prisma, ctx.session)),
    dayCloseSummary: q(dayclose.dayCloseSummary),
  },
  Mutation: {
    startCounterCheckout: q(settlement.startCounterCheckout),
    payByToken: open(settlement.payByToken),
    confirmPaymentReturn: open(settlement.confirmPaymentReturn),
    payMyOrders: q(settlement.payMyOrders),
    chargeCardOnFile: q(settlement.chargeCardOnFile),
    retryCardCharge: q(settlement.retryCardCharge),
    settlePayment: q(settlement.settlePayment),
    refundPayment: q(refunds.refundPayment),
    settleRefund: q(refunds.settleRefund),
    startCardSetup: q(cards.startCardSetup),
    confirmCardSetup: q(cards.confirmCardSetup),
    removeSavedCard: q(cards.removeCard),
    // A customer can only ever name their own card: the customer comes from the login.
    removeMyCard: q(cards.removeCard, (args) => ({ cardId: args.cardId })),
    adjustCredit: q(credit.adjustCredit),
    sellCredit: q(credit.sellCredit),
    buyCredit: q(settlement.buyCredit),
    closeDay: q(dayclose.closeDay),
    reopenDay: q(dayclose.reopenDay),
    recordDrawerPayout: q(dayclose.recordDrawerPayout),
    runJobs: q(jobs.runJobs),
  },
}
