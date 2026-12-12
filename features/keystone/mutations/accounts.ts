import type { Ctx } from './index'
import { run } from './run'
import * as accounts from '../utils/accounts'
import * as portal from '../utils/account-portal'
import * as issues from '../utils/issues'
import * as unclaimed from '../utils/unclaimed'
import * as reports from '../utils/reports'

/**
 * Accounts, invoices, issues, claims, unclaimed orders and reports (dossier 5.9, P16 to P20, S13, S14).
 * Resolvers only pass arguments on; the work is in `utils/`.
 * Names that Keystone would generate for lists (`createClaim`, `updateInvoice`, …) are not used; staff-only
 * commands that act on a list's rows are named by the action (`openClaim`, `issueInvoice`, `settleClaim`).
 */

type A = Record<string, any>
const pub = (fn: (prisma: Ctx['prisma'], input: any) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, args))
const staff = (fn: (prisma: Ctx['prisma'], session: Ctx['session'], input: any) => Promise<unknown>) => (_: unknown, args: A, ctx: Ctx) => run(() => fn(ctx.prisma, ctx.session, args))

export const accountsTypeDefs = {
  inputs: `
    input OfferLineInput { garmentId: ID, description: String, replacementCostAmount: Int!, purchasedOn: String, ageMonths: Int, lifeExpectancyYears: Int, condition: String, adjustmentPct: Int, amount: Int }
  `,
  query: `
    accountSummary(accountId: ID!): CommandResult!
    publicInvoice(token: String!): CommandResult!
    publicClaim(token: String!): CommandResult!
    myAccount: CommandResult!
    issueList(status: String, orderId: ID, take: Int): CommandResult!
    claimDetail(claimId: ID!): CommandResult!
    unclaimedAging(locationId: ID, minDays: Int): CommandResult!
    report(name: String!, from: String, to: String, locationId: ID): CommandResult!
  `,
  mutation: `
    buildInvoice(accountId: ID!, through: String, orderIds: [ID!], poNumber: String, note: String): CommandResult!
    issueInvoice(invoiceId: ID!, send: Boolean): CommandResult!
    sendInvoice(invoiceId: ID!): CommandResult!
    voidInvoice(invoiceId: ID!, reason: String!, approvalToken: String): CommandResult!
    recordInvoicePayment(invoiceId: ID!, tender: String!, amount: Int, reference: String, idempotencyKey: String!): CommandResult!
    runStatements(accountIds: [ID!]): CommandResult!
    payInvoiceByToken(token: String!): CommandResult!
    placeAccountOrder(input: MyPickupInput!, accountReference: String, idempotencyKey: String!): CommandResult!
    payMyInvoice(invoiceId: ID!): CommandResult!
    reportProblem(orderId: ID!, kind: String, text: String, garmentIds: [ID!], wantsClaim: Boolean): CommandResult!
    reportIssue(orderId: ID!, kind: String!, description: String, garmentIds: [ID!], openClaim: Boolean): CommandResult!
    resolveIssue(issueId: ID!, resolution: String!): CommandResult!
    createRedoOrder(orderId: ID!, garmentIds: [ID!]!, reason: String!, issueId: ID, idempotencyKey: String!): CommandResult!
    openClaim(orderId: ID!, kind: String!, statement: String, garmentIds: [ID!], issueId: ID): CommandResult!
    investigateClaim(claimId: ID!, notes: String, responsibility: String): CommandResult!
    offerClaimSettlement(claimId: ID!, lines: [OfferLineInput!]!, method: String, waiveOrderCharges: Boolean): CommandResult!
    acceptClaimOffer(token: String!): CommandResult!
    rejectClaimOffer(token: String!): CommandResult!
    recordClaimAcceptance(claimId: ID!, via: String!, note: String): CommandResult!
    denyClaim(claimId: ID!, reason: String!): CommandResult!
    withdrawClaim(claimId: ID!, reason: String): CommandResult!
    settleClaim(claimId: ID!, paymentId: ID, reference: String, approvalToken: String): CommandResult!
    sendUnclaimedNotice(orderIds: [ID!]!): CommandResult!
    disposeUnclaimedOrder(orderId: ID!, disposition: String!, note: String, approvalToken: String): CommandResult!
  `,
}

export const accountsResolvers = {
  Query: {
    accountSummary: staff(accounts.accountSummary),
    publicInvoice: pub(portal.publicInvoice),
    publicClaim: pub(issues.publicClaim),
    myAccount: staff((prisma, session) => portal.myAccount(prisma, session)),
    issueList: staff(issues.issueList),
    claimDetail: staff(issues.claimDetail),
    unclaimedAging: staff(unclaimed.agingReport),
    report: staff(reports.report),
  },
  Mutation: {
    buildInvoice: staff(accounts.buildInvoice),
    issueInvoice: staff(accounts.issueInvoice),
    sendInvoice: staff(accounts.sendInvoice),
    voidInvoice: staff(accounts.voidInvoice),
    recordInvoicePayment: staff(accounts.recordInvoicePayment),
    runStatements: staff(accounts.runStatements),
    payInvoiceByToken: pub(portal.payInvoiceByToken),
    placeAccountOrder: staff((prisma, session, a) => portal.placeAccountOrder(prisma, session, { ...a.input, accountReference: a.accountReference, idempotencyKey: a.idempotencyKey })),
    payMyInvoice: staff(portal.payMyInvoice),
    reportProblem: staff(issues.reportProblem),
    reportIssue: staff(issues.reportIssue),
    resolveIssue: staff(issues.resolveIssue),
    createRedoOrder: staff(issues.createRedoOrder),
    openClaim: staff(issues.openClaim),
    investigateClaim: staff(issues.investigateClaim),
    offerClaimSettlement: staff(issues.offerClaimSettlement),
    acceptClaimOffer: pub(issues.acceptClaimOffer),
    rejectClaimOffer: pub(issues.rejectClaimOffer),
    recordClaimAcceptance: staff(issues.recordClaimAcceptance),
    denyClaim: staff(issues.denyClaim),
    withdrawClaim: staff(issues.withdrawClaim),
    settleClaim: staff(issues.settleClaim),
    sendUnclaimedNotice: staff(unclaimed.sendUnclaimedNotice),
    disposeUnclaimedOrder: staff(unclaimed.disposeUnclaimedOrder),
  },
}
