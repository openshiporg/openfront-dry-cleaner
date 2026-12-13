import type { Ctx } from './index'
import { run } from './run'
import * as accounts from '../utils/accounts'
import * as portal from '../utils/account-portal'
import * as issues from '../utils/issues'
import * as unclaimed from '../utils/unclaimed'
import * as reports from '../utils/reports'
import * as admin from '../utils/account-admin'
import * as policies from '../utils/policies'
import * as consent from '../utils/consent'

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
    input AccountInput { id: ID, name: String, kind: String, billingEmail: String, billingAddress1: String, billingAddress2: String, billingCity: String, billingRegion: String, billingPostalCode: String, priceListId: ID, discountBps: Int, taxExempt: Boolean, taxExemptNote: String, billingCycle: String, termsDays: Int, invoiceDateBasis: String, creditLimitAmount: Int, autoChargeCard: Boolean, requireReference: Boolean, referenceLabel: String, status: String, notes: String }
    input AccountContactLoginInput { password: String! }
    input AccountContactInput { id: ID, accountId: ID, name: String, email: String, phone: String, canPlaceOrders: Boolean, canViewInvoices: Boolean, canPay: Boolean, login: AccountContactLoginInput, removeLogin: Boolean }
    input PolicyTextsInput { termsText: String, privacyPolicyText: String, claimPolicyText: String, unclaimedNoticeText: String, smsConsentText: String, autoChargeConsentText: String, termsUrl: String, privacyPolicyUrl: String }
    input OfferLineInput { garmentId: ID, description: String, replacementCostAmount: Int!, purchasedOn: String, ageMonths: Int, lifeExpectancyYears: Int, condition: String, adjustmentPct: Int, amount: Int }
  `,
  query: `
    accountSummary(accountId: ID!): CommandResult!
    listBusinessAccounts(query: String, status: String, take: Int): CommandResult!
    policyTexts: CommandResult!
    disposalRules: CommandResult!
    publicInvoice(token: String!): CommandResult!
    publicClaim(token: String!): CommandResult!
    myAccount: CommandResult!
    issueList(status: String, orderId: ID, take: Int): CommandResult!
    claimDetail(claimId: ID!): CommandResult!
    unclaimedAging(locationId: ID, minDays: Int): CommandResult!
    report(name: String!, from: String, to: String, locationId: ID): CommandResult!
  `,
  mutation: `
    saveBusinessAccount(input: AccountInput!): CommandResult!
    saveAccountContact(input: AccountContactInput!): CommandResult!
    removeAccountContact(contactId: ID!): CommandResult!
    savePolicyTexts(input: PolicyTextsInput!): CommandResult!
    resetPolicyText(key: String!): CommandResult!
    reseedPolicyTexts: CommandResult!
    confirmDisposalRules(waitingDays: Int!, noticeMethod: String!, stateOrRegionNote: String): CommandResult!
    setMySmsConsent(optIn: Boolean!): CommandResult!
    setCustomerSmsConsent(customerId: ID!, optIn: Boolean!, source: String, note: String): CommandResult!
    setAutoChargeConsent(scope: String!, textId: String): CommandResult!
    setCustomerAutoChargeConsent(customerId: ID!, scope: String!, textId: String, note: String): CommandResult!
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
    listBusinessAccounts: staff(admin.listBusinessAccounts),
    policyTexts: staff((prisma, session) => policies.policyTexts(prisma, session)),
    disposalRules: staff((prisma, session) => unclaimed.disposalRules(prisma, session)),
    publicInvoice: pub(portal.publicInvoice),
    publicClaim: pub(issues.publicClaim),
    myAccount: staff((prisma, session) => portal.myAccount(prisma, session)),
    issueList: staff(issues.issueList),
    claimDetail: staff(issues.claimDetail),
    unclaimedAging: staff(unclaimed.agingReport),
    report: staff(reports.report),
  },
  Mutation: {
    saveBusinessAccount: staff((prisma, session, a) => admin.saveBusinessAccount(prisma, session, a.input)),
    // The login is made through Keystone with elevated rights (the password is hashed there); the command checks the staff member's rights first.
    saveAccountContact: (_: unknown, args: A, ctx: Ctx) => run(() => admin.saveAccountContact(ctx.prisma, ctx.session, { ...args.input, login: args.input.removeLogin ? false : args.input.login },
      async (data) => ({ id: (await ctx.sudo().db.User.createOne({ data })).id }),
      async (email) => (await ctx.sudo().db.User.count({ where: { email: { equals: email } } })) > 0)),
    removeAccountContact: staff(admin.removeAccountContact),
    savePolicyTexts: staff((prisma, session, a) => policies.savePolicyTexts(prisma, session, a.input)),
    resetPolicyText: staff(policies.resetPolicyText),
    reseedPolicyTexts: staff((prisma, session) => policies.reseedPolicyTexts(prisma, session)),
    confirmDisposalRules: staff(unclaimed.confirmDisposalRules),
    setMySmsConsent: staff(consent.setMySmsConsent),
    setCustomerSmsConsent: staff(consent.setCustomerSmsConsent),
    setAutoChargeConsent: staff(consent.setAutoChargeConsent),
    setCustomerAutoChargeConsent: staff(consent.setCustomerAutoChargeConsent),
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
