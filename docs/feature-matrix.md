# Feature matrix (backend)

What the backend does today, by dossier section. "Tested" means a test in `tests/dry-cleaner/` runs the command against Postgres.

| Area | Dossier | Commands / routes | State |
|---|---|---|---|
| Data model, access rules | 5.1 to 5.8 | 61 lists, role flags, location filter | Built. Generic writes to state and money lists refused (tested) |
| First-run setup | P22 | `setupStatus`, `starterCatalog`, `runOnboarding` | Built, tested |
| Customers | 5.5 | `findCustomers`, `saveCustomer`, `customerDetail`, `mergeCustomers` | Built. `saveCustomer` tested; merge not yet tested |
| Pricing | 4.1 to 4.4 | `priceQuote`, `posCatalog` | Built, tested (11 unit tests, quote equals order) |
| Counter order | 3.1 | `createCounterOrder`, `detailOrder`, `amendOrder`, `setOrderHold`, `cancelOrder`, `reassignOrderCustomer` | Built. Create, quick drop, detail, amend, cancel tested; hold and reassign not yet tested |
| Ready and pickup | 3.1 | `startProcessing`, `markReady`, `setRack`, `releaseOrder`, `reopenOrder`, `readyOrdersForCustomer` | Built, tested (order-tracking mode) |
| Counter payments | 3.5 | `recordPayment` (cash, check, external card, bank transfer, account credit) | Built, tested (replay, concurrency, part payment) |
| Manager approval | 3 | `approveWithPin`, `setMyPin`, `setStaffPin` | Built, tested for price override and release |
| Lists and detail | P3, P4 | `findOrders`, `orderDetail`, `reprint` | Built, tested |
| Printing | 7.2 | `GET /api/print/ticket/<id>`, `/tags/<id>`, `/receipt/<paymentId>` | Built. Ticket tested; tags and receipt not yet tested |
| Files | 5.9 | `GET /api/files/order-photo/<id>` | Route built; no upload command yet |
| Messages | 6.3 | SMTP and Twilio adapters, `NotificationLog`, templates | Send path built; `order_received`, `total_confirmed`, `ready` and `receipt` are wired. No live send done yet |
| Garment tracking, plant | 3.2 | scan, assembly, transfers, outsourcing, alterations | Not built |
| Delivery, lockers | 3.3 | routes, stops, runs, recurring pickups | Not built |
| Cards, pay link, refunds | 3.5 | See "Money (milestone 3)" below | Built, tested with Stripe answered at the HTTP boundary. Not yet run against Stripe itself (no test key in `.env`) |
| Credit, promo codes | 4.2 | `customerCredit`, `myCredit`, `adjustCredit`, `sellCredit`, `buyCredit`; `promoCode` on the order input | Built, tested |
| Business accounts, invoices | 3.4 | | Not built |
| Issues, redo, claims | 3.6 | | Not built |
| Day close, payouts | 4.5 | `dayCloseSummary`, `closeDay`, `reopenDay`, `recordDrawerPayout` | Built, tested |
| Jobs | 5.9 | `runJobs`, `POST /api/jobs/run` (jobs `settle_payments`, `retry_charges`) | Built, tested. Reminder, unclaimed and recurring-pickup jobs come with their milestones |
| Unclaimed, reports | 4.5 | | Not built |
| Customer and public commands | 5.9 | `my*`, `public*`, `trackOrder` | Not built |

## Dossier 5.10 invariants

| Invariant | State | Test |
| --- | --- | --- |
| 1 Ticket numbers unique and gapless under 20 parallel drop-offs | tested | `invariants.test.ts` |
| 2 Totals equal a separate calculation | tested (200 random orders without a database, 6 saved orders) | `pricing.test.ts`, `invariants.test.ts` |
| 3 Paid, balance and payment status follow the allocations | tested | `invariants.test.ts` |
| 7 Ready and release gates, manager approval | tested (garment stages set directly; no scan command yet) | `invariants.test.ts` |
| 9 A customer login reads no generic list and runs no staff command | tested | `invariants.test.ts` |
| 11 Every status change writes one event with an actor | tested | `invariants.test.ts` |
| 12 The counter loop works with no card, email or text provider | tested | `invariants.test.ts` |
| 4 Double submit with the same key has one effect | tested for `recordPayment`, `chargeCardOnFile`, `settlePayment`, `refundPayment`, `sellCredit`, `adjustCredit`, `recordDrawerPayout`; `settleClaim` and `issueInvoice` are not built | `counter-loop.test.ts`, `money.test.ts` |
| 6 Credit balance = sum of entries, never negative under parallel spends | tested | `money.test.ts` |
| 10 A processor timeout leaves the payment `unknown`; read-back resolves it; no second charge | tested (Stripe answered at the HTTP boundary) | `money.test.ts` |
| 5, 8 | not built | later milestones |

## Money (milestone 3)

Every operation returns `CommandResult { success, error, data }`; the shapes below are `data`. Amounts are integers in minor units. No M2 operation was renamed or reshaped. `setupStatus.cardPayments` (and `runOnboarding.cardPayments`) is `true` when card buttons should be shown.

Shared shapes:

- `PaymentSummary` = `{ paymentId, number, status, tender, purpose, amount, tipAmount, failureMessage, nextRetryAt, orders: [{ orderId, ticketNumber, paidAmount, balanceAmount, paymentStatus }] }`. `status` is one of `pending, succeeded, failed, unknown, cancelled, partially_refunded, refunded`.
- `PayPage` = `{ paymentId, number, amount, url }`. Send the browser to `url` (Stripe's page). Stripe returns it to the page named below with `?paid=<sessionId>`; that page calls `confirmPaymentReturn(sessionId)`.
- `RefundResult` = `{ refundId, status, amount, method, reason, failureMessage, paymentId, paymentNumber, paymentStatus, refundableAmount, orders: [{ orderId, amount }], replayed }`. `status`: `pending, succeeded, failed, unknown`.
- A refusal that needs a manager reads "A manager must approve this (...)": call `approveWithPin(pin, action, subjectId)` and repeat the command with `approvalToken`. Actions used here: `refund` (subject = payment id), `credit_adjust` (customer id), `drawer_payout`, `reopen_day` (day close id).

| Row | Operation | Who | Input | Returns |
|---|---|---|---|---|
| P6, P4 | `startCounterCheckout` (mutation) | staff, `canTakePayments` | `orderIds: [ID!]!` | `PayPage`; returns to `/track/<token>?paid=…`. Show `url` as a QR code or send it. Asking again for the same orders returns the same page |
| S5, S6 | `payByToken` (mutation) | public | `token: String!` (an order's tracking token), `orderIds: [ID!]` (same customer's other orders; default the token's order), `tipAmount: Int` | `PayPage`; returns to `/track/<token>?paid=…` |
| S5, S6 | `confirmPaymentReturn` (mutation) | public | `sessionId: String!` | `{ status, amount, number, purpose, tickets: [String], balanceAmount }` |
| S6 | `payMyOrders` (mutation) | signed-in customer | `orderIds: [ID!]!`, `method: String!` (`card_on_file`, `card_online`, `account_credit`), `tipAmount: Int`, `cardId: ID`, `idempotencyKey: String` (required unless `card_online`) | `card_online`: `PayPage` (returns to `/account/orders?paid=…`); otherwise `PaymentSummary` |
| P6, P4 | `chargeCardOnFile` (mutation) | staff, `canTakePayments` | `orderIds: [ID!]!`, `cardId: ID` (default the customer's default card), `idempotencyKey: String!` | `PaymentSummary`. `failed` = declined (customer is sent a pay link, retried on the retry days); `unknown` = no answer yet, use `settlePayment` |
| P4, P1 | `retryCardCharge` (mutation) | staff, `canTakePayments` | `paymentId: ID!` | `PaymentSummary` |
| P4, P1 | `settlePayment` (mutation) | staff, `canTakePayments` | `paymentId: ID!` | `PaymentSummary`. Reads the payment back from Stripe; never charges |
| P4 | `refundPayment` (mutation) | staff, `canTakePayments`; manager or `approvalToken` (`refund`) | `paymentId: ID!`, `amount: Int!`, `reason: String!`, `method: String` (`provider` for card payments; `cash`, `check`, `card_external`, `bank_transfer` as the payment was taken, or `cash`; `credit`), `orderId: ID` (which order of a multi-order payment), `idempotencyKey: String!`, `approvalToken: String` | `RefundResult` |
| P4 | `settleRefund` (mutation) | staff, `canTakePayments` | `refundId: ID!` | `RefundResult` |
| P4, P19 | `findPayments` (query) | staff, `canTakePayments` or `canViewReports` | `query, tab` (`all, needs_attention, succeeded, refunded, pending, failed`), `locationId, customerId, businessDate` (`YYYY-MM-DD`), `skip, take` | `{ payments: [{ id, number, tender, purpose, status, amount, tipAmount, refundedAmount, bonusAmount, roundingAmount, currencyCode, reference, failureCode, failureMessage, attempt, nextRetryAt, capturedAt, businessDate, createdAt, customer, takenBy, location, savedCard, allocations: [{ amount, refundedAmount, order: { id, ticketNumber } }] }], total, skip, take }` |
| P4 | `paymentDetail` (query) | same | `id: ID!` | `{ payment (as above plus refunds: [{ id, amount, reason, method, status, failureMessage, allocations, createdAt, requestedBy, approvedBy }]), refundableAmount, refundMethods: [String], actions: { settle, retry, refund }, needsManager: { refund }, links: { receipt } }` |
| P7, S11 | `startCardSetup` (mutation) | staff (`canTakePayments` or `canManageCustomers`) with `customerId`; or a signed-in customer for themselves | `customerId: ID`, `returnPath: String` (default `/dashboard/platform/customers/<id>` for staff, `/account/cards` for a customer) | `{ url, setupId, consentText }`. Show `consentText` before sending the browser to `url`. Stripe returns to `<returnPath>?card_setup=<setupId>` |
| P7, S11 | `confirmCardSetup` (mutation) | same | `setupId: String!`, `customerId: ID` | `{ cardId, brand, last4, expMonth, expYear, isDefault, customerId }` |
| P7 | `removeSavedCard` (mutation) | staff | `cardId: ID!`, `customerId: ID!` | `{ cardId, removed: true }` |
| S11 | `removeMyCard` (mutation) | signed-in customer | `cardId: ID!` | `{ cardId, removed: true }` |
| P7 | `customerCredit` (query) | staff | `customerId: ID!` | `{ balanceAmount, entries: [{ id, amount, kind, note, balanceAfterAmount, createdAt, order, payment }], currencyCode, bonusPct }` |
| S12 | `myCredit` (query) | signed-in customer | none | same as `customerCredit` |
| P7 | `adjustCredit` (mutation) | staff; manager or `approvalToken` (`credit_adjust`) | `customerId: ID!`, `amount: Int!` (signed), `kind: String` (`goodwill, referral, adjustment`), `reason: String!`, `idempotencyKey: String!`, `approvalToken: String` | `{ entryId, amount, balanceAmount, replayed }` |
| P7 | `sellCredit` (mutation) | staff, `canTakePayments` | `customerId: ID!`, `amount: Int!`, `tender: String!` (`cash, check, card_external, bank_transfer, card_online`), `reference: String`, `idempotencyKey: String!` | `{ paymentId, number, amount, url, status, tender, bonusAmount, balanceAmount, replayed }`. `card_online`: `url` is set, `status` is `pending`, credit is added when Stripe confirms |
| S12 | `buyCredit` (mutation) | signed-in customer | `amount: Int!` | `PayPage`; returns to `/account/credit?paid=…` |
| P19 | `dayCloseSummary` (query) | staff, `canCloseDay` or `canViewReports` | `locationId: ID`, `businessDate: String` (default today) | `{ locationId, locationName, businessDate, currencyCode, status (open, closed, reopened), expected: { byTender: { <tender>: { count, amount, tipAmount } }, refundsByMethod: { <method>: { count, amount } }, payoutsAmount, payoutCount, cashInAmount, cashRefundedAmount, expectedCashAmount, takingsAmount, refundedAmount, creditSoldAmount, undecidedCardCharges }, close: { id, countedCashAmount, overShortAmount, payoutsAmount, note, closedBy, closedAt, reopenedBy, reopenedAt, reopenReason } or null, payouts: [{ id, amount, reason, at, by }] }` |
| P19 | `closeDay` (mutation) | staff, `canCloseDay` | `locationId: ID`, `businessDate: String`, `countedCashAmount: Int!`, `note: String` | `{ dayCloseId, businessDate, status, expectedCashAmount, countedCashAmount, overShortAmount, expected }` |
| P19 | `reopenDay` (mutation) | staff, `canCloseDay`; manager or `approvalToken` (`reopen_day`) | `dayCloseId: ID!`, `reason: String!`, `approvalToken: String` | `{ dayCloseId, businessDate, status }` |
| P19 | `recordDrawerPayout` (mutation) | staff; manager or `approvalToken` (`drawer_payout`) | `locationId: ID`, `amount: Int!`, `reason: String!`, `idempotencyKey: String!`, `approvalToken: String` | `{ payoutId, amount, businessDate, replayed }` |
| P21 | `runJobs` (mutation) | owner (`canManageSettings`) | `names: [String!]` (default all: `settle_payments`, `retry_charges`) | `{ jobs: [{ name, ran, result, error }] }` |

Promo codes (P2, P21): `PromoCode` is a settings list with generic CRUD (`createPromoCode` and so on, `canManageCatalog`); a code is used by passing `promoCode` in `priceQuote` / `createCounterOrder` / `amendOrder` input, and shows as an adjustment of kind `promo`.

Routes: `POST /api/payment-webhooks/stripe` (raw body, `stripe-signature`; `pp_stripe` works too), `POST /api/jobs/run` (bearer `JOBS_SECRET`, or an owner's session cookie).

Names beyond the dossier 5.9 list (none collides with a Keystone-generated name): `retryCardCharge`, `settleRefund`, `findPayments`, `paymentDetail`, `customerCredit`, `removeSavedCard` (the staff form of `removeMyCard`).
