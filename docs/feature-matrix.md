# Feature matrix (backend)

What the backend does today, by dossier section. "Tested" means a test in `tests/dry-cleaner/` runs the command against Postgres.

| Area | Dossier | Commands / routes | State |
|---|---|---|---|
| Data model, access rules | 5.1 to 5.8 | 61 lists, role flags, location filter | Built. Generic writes to state and money lists refused (tested) |
| First-run setup | P22 | `setupStatus`, `starterCatalog`, `runOnboarding` | Built, tested |
| Customers | 5.5 | `findCustomers`, `saveCustomer`, `customerDetail`, `mergeCustomers` | Built, tested (merge moves orders, credit and payments to the kept customer) |
| Pricing | 4.1 to 4.4 | `priceQuote`, `posCatalog` | Built, tested (11 unit tests, quote equals order) |
| Counter order | 3.1 | `createCounterOrder`, `detailOrder`, `amendOrder`, `setOrderHold`, `cancelOrder`, `reassignOrderCustomer` | Built, tested |
| Ready and pickup | 3.1 | `startProcessing`, `markReady`, `setRack`, `releaseOrder`, `reopenOrder`, `readyOrdersForCustomer` | Built, tested in order-tracking and garment-tracking mode |
| Counter payments | 3.5 | `recordPayment` (cash, check, external card, bank transfer, account credit) | Built, tested (replay, concurrency, part payment) |
| Manager approval | 3 | `approveWithPin`, `setMyPin`, `setStaffPin` | Built, tested for price override and release |
| Lists and detail | P3, P4 | `findOrders`, `orderDetail`, `reprint` | Built, tested |
| Printing | 7.2 | `GET /api/print/ticket/<id>`, `/tags/<id>`, `/receipt/<paymentId>` | Built, tested (who may open each page) |
| Store logo and hero | S1 | `setStoreImage`, `removeStoreImage`, `GET /api/files/store-logo/logo`, `GET /api/files/store-hero/hero`, `publicStore.logoUrl` / `heroImageUrl` | Built, tested |
| Files | 5.9 | `addOrderPhoto`, `removeOrderPhoto`, `GET /api/files/order-photo/<id>` | Built, tested |
| Messages | 6.3 | SMTP and Twilio adapters, `NotificationLog`, templates | Send path built; `order_received`, `total_confirmed`, `ready` and `receipt` are wired. No live send done yet |
| Garment tracking, plant | 3.2 | See "Plant (milestone 4)" below | Built, tested. `reportIssue` (missing piece, damage) comes with issues in milestone 6; `markReady` already blocks on a missing piece |
| Delivery, lockers | 3.3 | See "Delivery (milestone 5)" below | Built, tested (invariant 5 included). Locker orders and customer-side booking come with the customer commands |
| Cards, pay link, refunds | 3.5 | See "Money (milestone 3)" below | Built, tested with Stripe answered at the HTTP boundary. Not yet run against Stripe itself (no test key in `.env`) |
| Credit, promo codes | 4.2 | `customerCredit`, `myCredit`, `adjustCredit`, `sellCredit`, `buyCredit`; `promoCode` on the order input | Built, tested |
| Business accounts, invoices | 3.4 | See "Accounts, issues, claims, unclaimed, reports" below | Built, tested (invariants 4 and 8) |
| Issues, redo, claims | 3.6 | See below | Built, tested |
| Day close, payouts | 4.5 | `dayCloseSummary`, `closeDay`, `reopenDay`, `recordDrawerPayout` | Built, tested |
| Jobs | 5.9 | `runJobs`, `POST /api/jobs/run` (jobs `settle_payments`, `retry_charges`, `recurring_pickups`) | Built, tested. Reminder and unclaimed jobs come with their milestones |
| Unclaimed, reports | 4.5 | See below | Built, tested |
| Customer and public commands | 5.9 | See "Customer and public commands" below | Built, tested (invariant 9 included). Invoice, claim and account-portal commands (S13, S14) are in the milestone 6 section |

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
| S6 | `payMyOrders` (mutation) | signed-in customer | `orderIds: [ID!]!`, `method: String!` (`card_on_file`, `card_online`, `account_credit`), `tipAmount: Int`, `cardId: ID`, `idempotencyKey: String` (required unless `card_online`) | `card_online`: `PayPage` (returns to `/account/orders?paid=…`); otherwise `PaymentSummary` plus `appliedAmount` (what this payment took; for `account_credit` the credit used) and `remainingAmount` (still owed on those orders) |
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
| P21 | `runJobs` (mutation) | owner (`canManageSettings`) | `names: [String!]` (default all: `settle_payments`, `retry_charges`, `recurring_pickups`, `account_statements`, `overdue_invoices`, `unclaimed_orders`) | `{ jobs: [{ name, ran, result, error }] }` |

Promo codes (P2, P21): `PromoCode` is a settings list with generic CRUD (`createPromoCode` and so on, `canManageCatalog`); a code is used by passing `promoCode` in `priceQuote` / `createCounterOrder` / `amendOrder` input, and shows as an adjustment of kind `promo`.

Routes: `POST /api/payment-webhooks/stripe` (raw body, `stripe-signature`; `pp_stripe` works too), `POST /api/jobs/run` (bearer `JOBS_SECRET`, or an owner's session cookie).

Names beyond the dossier 5.9 list (none collides with a Keystone-generated name): `retryCardCharge`, `settleRefund`, `findPayments`, `paymentDetail`, `customerCredit`, `removeSavedCard` (the staff form of `removeMyCard`).

## Plant (milestone 4)

Every operation returns `CommandResult { success, error, data }`; the shapes below are `data`. No M2 or M3 operation was renamed or reshaped.

**Renamed:** the dossier's `updateAlterationTask` is `setAlterationTask`, because Keystone generates `updateAlterationTask` for the list.

A piece code is the ticket number, a dash and a two-digit index (`1042-03`), which is the barcode on the tag. Every command that takes a code also accepts the piece's sewn-in label code, in any letter case.

Piece stages: `tagged, to_plant, at_plant, cleaning, pressing, inspection, assembled, racked, to_store, at_store, released`; side stages `redo` (sent back), `outsourced`, `missing`, `damaged`, `cancelled`.

| Row | Operation | Who | Input | Returns |
|---|---|---|---|---|
| P8 | `plantBoard` (query) | `canWorkPlant`, `canManageOrders` or `canViewReports` | `locationId: ID` (omit for every location the person works at) | `{ trackingLevel, locationId, stages: [{ stage, pieces, orders, lateOrders, latePieces }], scanStages, sendBackReasons, totals: { orders, pieces, lateOrders }, late, dueToday, dueTomorrow }`; the three lists hold `{ orderId, ticketNumber, status, customerName, dueAt, isExpress, onHold, needsDetail, hasOpenIssue, pieceCount, bagsIn, location, stages: { <stage>: count } }` |
| P9 | `scanGarments` (mutation) | `canWorkPlant`, `canManageOrders` or `canDrive` | `stage: String!` (one of `at_plant, cleaning, pressing, inspection, racked, at_store`), `mode: String` (`begin` default, or `complete`), `codes: [String!]!` (up to 200), `locationId: ID` | `{ stage, mode, toStage, locationId, moved, refused, results: [{ code, ok, error, warning, garmentId, orderId, ticketNumber, description, fromStage, toStage, piece }] }`. Each code is answered on its own: `success` is true even when some codes are refused; show `error` (unknown code, wrong stage, on hold) and `warning` ("Skipped from cleaning.", "Already at pressing.") per row. `complete` at `cleaning` moves to `pressing`, at `pressing` to `inspection` and records the presser. The first scan of an order moves it from `received` to `in_process` |
| P9 | `sendBackGarment` (mutation) | `canWorkPlant` or `canManageOrders` | `code: String!`, `reason: String!` (`stain_remains, press, crease, button, other`), `note: String` (required with `other`) | `{ garmentId, code, orderId, ticketNumber, fromStage, stage: "redo", redoCount, reason }`. The piece returns to the line when it is scanned at a stage again |
| P10 | `assembleGarment` (mutation) | `canWorkPlant` or `canManageOrders` | `code: String!`, `locationId: ID` | `{ garmentId, code, description, orderId, ticketNumber, slotId, slotNumber, slotLabel, slots: [{ slotId, number, pieceCount }], assembledCount, pieceCount, waiting: [{ code, stage }], orderComplete, replayed, warning, autoReady, ready, readyError }`. Show `slotLabel` large and "`assembledCount` of `pieceCount`". `orderComplete`: "Order complete: bag and rack". `ready` is true when the store setting marked the order ready in the same step; `readyError` says why it did not |
| P10 | `assemblyBoard` (query) | same | `locationId: ID` | `{ locationId, locationName, slotCount, piecesPerSlot, inUse, waitingAtInspection, slots: [{ slotId, number, label, status, pieceCount, orderId, ticketNumber, customerName, promisedAt, isExpress, orderPieceCount, assembledCount, waiting: [{ code, stage, description }] }] }` (slots in use only) |
| P10 | `emptyAssemblySlot` (mutation) | same | `slotId: ID` or `number: Int` with `locationId: ID` | `{ slotId, number, status: "empty", piecesReturned }` |
| P12 | `transferBoard` (query) | `canWorkPlant`, `canManageOrders` or `canDrive` | `locationId: ID` | `{ locationId, locationName, destinations: [{ id, name, code, kind }], batches: [{ id, number, direction, status, bagCountOut, pieceCountOut, …, fromLocation, toLocation, driver, orders: [{ id, ticketNumber, pieceCount, bagsIn }], incoming }], recent, waitingForPlant, waitingForStore }`; the waiting lists hold `{ orderId, ticketNumber, status, pieceCount, bagsIn, promisedAt, isExpress, customerName, toLocation }` |
| P12 | `createTransfer` (mutation) | same | `orderIds: [ID!]!`, `toLocationId: ID!`, `fromLocationId: ID` | `{ transferId, number, direction, status: "open", orderCount, pieceCount, bagCount }` |
| P12 | `departTransfer` (mutation) | same | `transferId: ID!`, `pieceCount: Int`, `bagCount: Int`, `driverId: ID` | `{ transferId, number, status: "in_transit", pieceCount, bagCount }` |
| P12 | `receiveTransfer` (mutation) | same, at the receiving location | `transferId: ID!`, `pieceCount: Int!`, `bagCount: Int`, `orders: [{ orderId, pieceCount }]`, `note: String` (required when a count differs) | `{ transferId, number, status: "received", pieceCountIn, bagCountIn, discrepancies: [{ orderId?, ticketNumber?, what, expected, counted }] }` |
| P12 | `cancelTransfer` (mutation) | same, at the sending location | `transferId: ID!`, `orderIds: [ID!]` (omit to drop the whole batch) | `{ transferId, number, removed, orderCount }`; only before it leaves |
| P13 | `outsourceBoard` (query) | `canWorkPlant` or `canManageOrders` | `includeReturned: Boolean` | `{ vendors: [{ id, name, phone, email, services, typicalDays }], jobs: [{ jobId, status, vendor, sentAt, dueBackAt, returnedAt, overdue, costAmount, vendorReference, note, pieces: [{ garmentId, code, description, out, orderId, ticketNumber, promisedAt }] }] }`. Vendors themselves are kept with the generated `OutsourceVendor` list operations |
| P13 | `sendOut` (mutation) | same | `codes: [String!]!`, `vendorId: ID!`, `dueBackAt: String` (default: the vendor's usual days), `vendorReference: String`, `note: String` | `{ jobId, vendorId, vendorName, status: "out", dueBackAt, pieces: [{ garmentId, code, orderId }] }` |
| P13 | `receiveBack` (mutation) | same | `jobId: ID!`, `codes: [String!]` (omit for all), `costAmount: Int`, `note: String` | `{ jobId, status, received, stillOut }`; pieces go to `inspection` |
| P13 | `alterationQueue` (query) | same | `status: String` (`open` default, `all`, `todo`, `in_progress`, `done`, `cancelled`), `mine: Boolean`, `locationId: ID`, `take: Int` | `{ total, tasks: [{ id, name, detail, priceAmount, status, dueAt, doneAt, overdue, assignedTo, doneBy, vendor, line: { id, name, notes }, orderId, ticketNumber, orderStatus, isExpress, customerName, customerPhone }] }` |
| P13 | `setAlterationTask` (mutation) | same | `taskId: ID!`, `status: String` (`todo, in_progress, done`), `assignedToId: ID`, `vendorId: ID`, `detail: String`, `dueAt: String` | `{ taskId, status, assignedToId, vendorId, detail, dueAt, doneAt, orderId, ticketNumber, openTasksOnOrder }` |
| P2, P4 | `addOrderPhoto` (mutation) | `canManageOrders`, `canWorkPlant`, `canDrive` or `canManageIssues` | `orderId: ID!`, `kind: String` (`intake` default, `damage, pickup_proof, delivery_proof, signature, claim`), `garmentId: ID`, `issueId: ID`, `image: Upload!` (GraphQL multipart request; JPEG, PNG, WebP or HEIC, up to 10 MB) | `{ photoId, orderId, kind, garmentId, issueId, contentType, size, url, at }`; `url` is `/api/files/order-photo/<id>` |
| P1 | `setStoreImage` (mutation) | `canManageSettings` | `kind: String!` (`logo` or `hero`), `image: Upload!` (JPEG, PNG, WebP; logo 2 MB, hero 8 MB, type read from the bytes) | `{ kind, url, contentType, size, width, height }`; replaces and deletes the old file |
| P1 | `removeStoreImage` (mutation) | `canManageSettings` | `kind: String!` | `{ kind, removed, url }`; `url` is the shipped default for the hero after removal, `null` for the logo |
| P4 | `removeOrderPhoto` (mutation) | `canManageOrders` or `canManageIssues` | `photoId: ID!` | `{ photoId, removed: true }`; proof, claim and customer photos are kept |

## Delivery (milestone 5)

Every operation returns `CommandResult { success, error, data }`; shapes below are `data`. No earlier operation was renamed or reshaped. `addOrderPhoto` gained an optional `stopId: ID` (proof photos of a stop; kinds `pickup_proof`, `delivery_proof`, `signature`). Dates are `YYYY-MM-DD` in the store's time zone. Stop status: `scheduled, assigned, en_route, arrived, completed, failed, cancelled`; every change writes a `StopEvent`.

A **stop card** is `{ stopId, orderId, kind, source, status, date, windowStart, windowEnd, contactName, contactPhone, address1, address2, city, region, postalCode, instructions, leaveAtDoorOk, lockerSiteId, lockerNumber, routeId, slotId, runId, sequence, driverId, bagCount, pieceCount, leftAt, failReason, failNote, proofNote, rescheduledFromId, recurringId, arrivedAt, completedAt }`.

| Row | Operation | Who | Input | Returns |
|---|---|---|---|---|
| S1 | `checkServiceArea` (query) | public | `postalCode` | `{ postalCode, served, route: {routeId, name, deliveryFeeAmount, deliveryFeeFreeOverAmount, minimumAmount} \| null, currencyCode, counter: {name, address1, ..., phone, hours} \| null }` (`counter` when not served) |
| S3, P14 | `availableSlots` (query) | public | `postalCode` or `routeId`, `kind` (`pickup`/`delivery`), `fromDate`, `days`; for delivery `pickupSlotId`+`pickupDate`, or `orderId`/`token` (windows before pickup plus minimum turnaround are left out) | `{ served, route, kind, days: [{date, weekday, slots: [{slotId, startTime, endTime, left, full}]}], earliest }` |
| P14 | `deliveryBoard` (query) | `canManageDelivery`, `canManageOrders`, `canDrive` | `date`, `routeId` | `{ date, routes, drivers, runs: [{runId, route, driver, status, counts, stops}], unassigned, cancelled, counts, toUnload }`; a board stop is a stop card plus `photoCount`, `order`, `customer`, `lockerSite` |
| P15 | `myRun` (query) | `canDrive` | `date` | `{ date, driverId, currencyCode, acceptedTenders, runs, stops, next, toUnload }` |
| P14 | `recurringSchedules` (query) | delivery desk | `status`, `take` | `{ recurring: [recurring card + customer] }` |
| P14 | `createPickupForCustomer` (mutation) | delivery desk | `input: { customerId, addressId or address, slotId, date, deliverySlotId, deliveryDate, lockerSiteId, lockerNumber, servicesRequested, bagCount, isExpress, customerNote, instructions, idempotencyKey! }` | `{ orderId, ticketNumber, status, channel, publicToken, trackPath, pickup: stop card, delivery: stop card or null, replayed }` |
| P14 | `scheduleDelivery` | delivery desk | `orderId`, `slotId`, `date`, `addressId` or `lockerSiteId` | stop card |
| P14 | `assignStops` | delivery desk | `stopIds` (in order), `runId` or (`routeId`, `date`, `driverId`) | `{ runId, routeId, date, driverId, status, stopIds }` |
| P14 | `unassignStops` | delivery desk | `stopIds` | `{ stopIds }` |
| P14, P15 | `reorderRun` | desk, or the run's driver | `runId`, `stopIds` | `{ runId, stopIds }` |
| P15 | `startRun` | driver, desk | `runId` | `{ runId, status, started, notReady: [ticket] }`; deliveries go `out_for_delivery` |
| P15 | `startStop` | driver, desk | `stopId`, `notify` (default true: "driver on the way") | stop card + `orderStatus` |
| P15 | `completeStop` | driver, desk | `input: { stopId, bagCount (pickup, at least 1), pieceCount, note, leftAt (`handed, door, concierge`), lockerNumber and lockerCode (to a locker), payment (cash or check taken at the door, as `recordPayment`), chargeCard, idempotencyKey }` | `{ stop, orderId, ticketNumber, orderStatus, balanceAmount, paymentStatus, payment, replayed }`; pickup: order `picked_up`; delivery: pieces `released`, order `completed` |
| P15 | `failStop` | driver, desk | `stopId`, `reason` (`not_home, nothing_out, no_access, refused, other` needs `note`), `note` | `{ stop, orderId, orderStatus, feeAmount, replayed }`; `nothing_out` on a pickup adds `nothingOutFeeAmount` once; the customer gets a rebook link |
| P14 | `rescheduleStop` | delivery desk | `stopId`, `slotId`, `date` | `{ stop, replacedStopId }`; a failed stop stays failed, the new stop has `rescheduledFromId` |
| P14 | `cancelStop` | delivery desk | `stopId`, `reason` | `{ stopId, status, orderId, orderStatus, orderNeedsStop }`; frees the place |
| P14, P15 | `receiveAtLocation` | counter, plant, driver | `orderIds`, `locationId` | `{ locationId, orders: [{orderId, ticketNumber, status, needsDetail, bagsIn, promisedAt}] }`; `picked_up` to `received`, then `detailOrder` |
| P14 | `saveRecurringPickup` | delivery desk | `input: { customerId, addressId, slotId, frequency (`weekly, biweekly, every_4_weeks`), startDate, autoDeliverySlotId, servicesRequested, bagCount, note, status }` | recurring card |

Job `recurring_pickups` (in `runJobs` and `POST /api/jobs/run`): the day before each repeat pickup its order and stop are booked (a place is taken in the window like any booking), the customer is told with a skip link; a full or closed day is left out and the schedule moves on. After `markReady`, a locker order gets its trip back to the locker, and a delivery order gets the next open window when `customerPicksDeliverySlot` is off.

## Customer and public commands (storefront S1 to S15)

All return `CommandResult { success, error, data }`. "Signed in" means a session whose user has a `Customer` row (`User.customer`); every `my*` command reads and writes only that customer's rows. Signed-out commands take a token: an order's tracking token (`/track/<token>`), a customer token, or a repeat pickup's token (`/repeat-pickup/<token>`). No operation here collides with a Keystone-generated name (checked against `schema.graphql`).

Sign in is Keystone's `authenticateUserWithPassword(email, password)`; sign out `endSession`. A new login made through the generic `createUser` gets the Customer role only when `PUBLIC_SIGNUPS_ALLOWED=true`; `claimCustomerAccount` is the normal way and needs no setting.

| Row | Operation | Who | Input | Returns |
|---|---|---|---|---|
| S1 | `publicStore` (query) | public | none | `{ name, tagline, phone, email, website, heroHeadline, heroSubhead, servicesBlurb, hours, termsText, claimPolicyText, currencyCode, countryCode, timezone, deliveryEnabled, lockersEnabled, showPricesPublicly, cardPayments, tipsEnabled, requireCardForPickup, pickupLeadHours, minHoursPickupToDelivery, customerCancelCutoffHours, customerRescheduleCutoffHours, customerPicksDeliverySlot, locations: [{id, name, address1, address2, city, region, postalCode, phone, hours}], services: [{name, slug, kind}] }`. `cardPayments` false: render no card buttons |
| S1 | `checkServiceArea` | public | `postalCode` | see Delivery (milestone 5) |
| S2 | `publicPriceList` (query) | public | none | `{ shown, currencyCode, pricesIncludeTax, priceListName, sections: [{name, slug, kind, items: [{productId, name, pricingKind, piecesPerUnit, minimumWeightGrams, priceAmount, expressPriceAmount}]}], upcharges: [{name, kind, amount, percentBps}], minimums: {counterAmount, deliveryAmount, lockerAmount, expressAmount}, delivery: {feeAmount, freeOverAmount} }`; `shown: false` (and empty lists) when the owner hides prices |
| S3 | `availableSlots` | public | see Delivery (milestone 5) | same |
| S3 | `startGuestPickup` (mutation) | public | `input: { firstName, lastName, phone, email, address: {address1, address2, city, region, postalCode, instructions, leaveAtDoorOk}, slotId, date, deliverySlotId, deliveryDate, servicesRequested: [dry_clean, laundry, wash_fold, press_only, household, alteration, specialty], bagCount, isExpress, customerNote, instructions, idempotencyKey! }` | `{ orderId, ticketNumber, status, channel, publicToken, trackPath, pickup: stop card, delivery: stop card or null, replayed, cardNeeded }`. Finds the customer by phone or makes one. An address outside every route is refused with "We do not collect at <code> yet. You are welcome at the counter." (use `checkServiceArea` first for the counter's address and hours). Pay when ready: `payByToken` |
| S3 | `requestPickup` (mutation) | signed in | `input: { addressId or address, slotId, date, deliverySlotId, deliveryDate, servicesRequested, bagCount, isExpress, customerNote, instructions, idempotencyKey! }` | same as `startGuestPickup`. Needs a saved card first when `publicStore.requireCardForPickup` (then `startCardSetup`) |
| S3 | `startCardSetup`, `confirmCardSetup` | signed in | see Money (milestone 3) | same |
| S4 | `publicLockerSites` (query) | public | none | `{ enabled, minimumAmount, sites: [{id, name, kind (regular, drop_location), address1, ..., lockerMin, lockerMax, instructions, deliveryFeeAmount}] }` |
| S4 | `placeLockerOrder` (mutation) | signed in | `lockerSiteId!, lockerNumber, servicesRequested, bagCount, isExpress, customerNote, idempotencyKey!` | same as `requestPickup`; order `locker_dropped` |
| S5 | `trackOrder` (query) | public | `token`, or `ticketNumber` + `phoneLast4` (ten wrong tries in fifteen minutes lock the ticket way) | `{ order: OrderView, customerFirstName, trackPath, acceptedTenders }` |
| S5, S8 | `myOrder` (query) | signed in | `id!` | `{ order: OrderView, trackPath }` |
| S5, S6 | `payByToken`, `confirmPaymentReturn` | public | see Money (milestone 3) | same |
| S5 | `scheduleMyDelivery` (mutation) | signed in | `orderId!, slotId!, date!, addressId` | stop card; only when `customerPicksDeliverySlot` |
| S5 | `rescheduleMyStop` (mutation) | signed in | `stopId!, slotId!, date!` | `{ stop, replacedStopId }`; refused inside `customerRescheduleCutoffHours` unless the stop failed |
| S5 | `cancelMyOrder` (mutation) | signed in | `orderId!, reason` | `{ orderId, status }`; only before collection and the cancel cutoff |
| S5, S13 | `reportProblem` | | | see milestone 6 below |
| S6 | `payMyOrders` | signed in | see Money (milestone 3) | same |
| S7 | `myOrders` (query) | signed in | `filter` (`open, ready, past, all`), `skip`, `take` | `{ filter, total, skip, take, creditBalanceAmount, dueAmount, dueOrders, orders: [{orderId, ticketNumber, status, channel, paymentStatus, pieceCount, bagsIn, needsDetail, totalAmount, balanceAmount, promisedAt, readyAt, completedAt, createdAt, postedToAccountAt, trackPath}], upcomingStops: [{stopId, orderId, ticketNumber, kind, status, date, windowStart, windowEnd, address1}] }` |
| S7 | `repeatMyOrder` (mutation) | signed in | `orderId`, `slotId`, `date`, `idempotencyKey!` | same as `requestPickup`. Omitted window: the next open one, preferring the last order's window |
| S9 | `myRecurringPickup` (query) | signed in | none | `{ recurring: RecurringCard or null }` |
| S9 | `saveMyRecurringPickup` (mutation) | signed in | `input: { addressId, slotId, frequency (weekly, biweekly, every_4_weeks), startDate, autoDeliverySlotId, servicesRequested, bagCount, note }` | `RecurringCard` |
| S9 | `pauseMyRecurringPickup` (mutation) | signed in | `paused` (default true; false resumes) | `RecurringCard` |
| S9 | `skipMyRecurringPickup` (mutation) | signed in | `date!` | `{ recurringId, skipped, nextDate, cancelledOrderId }` |
| S9 | `skipRecurringPickup` (mutation) | public | `token!` (the repeat pickup's token, in `skipPath`), `date!` | same |
| S10 | `myPreferences` (query) | signed in | none | `{ groups: [{group, options: [{label, isDefault}]}], chosen }` |
| S10 | `saveMyPreferences` (mutation) | signed in | `preferences: JSON!` (`{ starch: "Light" }`; each value must be one of the offered labels) | `{ preferences }` |
| S11 | `myProfile` (query) | signed in | none | `{ customerId, firstName, lastName, phone, email, smsOptIn, emailOptIn, marketingOptIn, creditBalanceAmount, preferences, addresses, cards: [{id, brand, last4, expMonth, expYear, isDefault}], recurring, cardPayments, requireCardForPickup }` |
| S11 | `updateMyProfile` (mutation) | signed in | `firstName, lastName, phone, email, smsOptIn, emailOptIn, marketingOptIn` | profile fields |
| S11 | `myAddresses` (query) | signed in | none | `{ addresses }` |
| S11 | `saveMyAddress` (mutation) | signed in | `input: AddressInput` (`id` to edit) | `{ address, servedByRoute }` |
| S11 | `removeMyAddress` (mutation) | signed in | `addressId!` | `{ addressId, removed }` |
| S11 | `removeMyCard` | signed in | see Money (milestone 3) | same |
| S12 | `myCredit`, `buyCredit` | signed in | see Money (milestone 3) | same |
| S15 | `claimCustomerAccount` (mutation) | public | `token!` (a tracking token or customer token from any message), `password!` (8+ characters), `email` (when the record has none) | `{ claimed, email, customerId }`; then `authenticateUserWithPassword` |

`OrderView` = `{ orderId, ticketNumber, kind, channel, status, statusLabel, paymentStatus, isExpress, onHold, bagsIn, pieceCount, promisedAt (null until itemised), readyAt, completedAt, createdAt, detailed, servicesRequested, customerNote, timeline: [{key (collected, received, cleaning, ready, out, done), label, done, current, at}], lines: [{name, quantity, totalAmount, notes}] (after itemising), adjustments: [{kind, label, amount}], totals ({estimateAmount} until itemised, then {subtotalAmount, discountAmount, feesAmount, taxAmount, tipAmount, totalAmount, paidAmount, refundedAmount, balanceAmount}), currencyCode, owes, canPay (owes and cards on), payPath, postedToAccount, stops: [{stopId, kind, source, status, date, windowStart, windowEnd, address, lockerNumber, failReason, leftAt, canChange}], locker: {site, numberIn, numberOut, code (after payment when the store asks), codeAfterPayment} or null, canCancel, canBookDelivery, photos: [{photoId, kind, at, url}] }`. Photo urls need the order token (`?token=`) or the signed-in owner.


## Accounts, issues, claims, unclaimed, reports (milestone 6)

Every command returns `CommandResult`. "Manager" is `canApproveMoney`; a lower role sends `approvalToken` from `approveWithPin`. None of these names is generated by Keystone for a list (checked against `schema.graphql` at the previous commit).

| Row | Operation | Who | Input | Returns / rule |
|---|---|---|---|---|
| P16 | `accountSummary` (query) | `canManageAccounts`, `canTakePayments`, `canManageOrders` | `accountId!` | `{ account, unbilled: {count, totalAmount, orders}, invoices[], overdueAmount }` |
| P16 | `buildInvoice` | `canManageAccounts` | `accountId!, through, orderIds, poNumber, note` | draft `InvoiceCard`; collects posted, not-yet-invoiced orders by the account's date basis; from this moment the orders cannot be amended (invariant 8) |
| P16 | `issueInvoice` | `canManageAccounts` | `invoiceId!, send` | `InvoiceCard` with `invoiceNumber` (`INV1001`+), due date from the account's terms, message to billing email and contacts who may view invoices. Second press: `replayed: true`, nothing new |
| P16 | `sendInvoice` | `canManageAccounts` | `invoiceId!` | sends again |
| P16 | `voidInvoice` | `canManageAccounts`; open invoice needs manager or `void_invoice` approval | `invoiceId!, reason!, approvalToken` | frees the orders; refused when any money is on it |
| P16 | `recordInvoicePayment` | `canManageAccounts`, `canTakePayments` | `invoiceId!, tender! (cash, check, card_external, bank_transfer), amount, reference, idempotencyKey!` | `{ paymentId, invoiceStatus, balanceAmount, replayed }`; account balance falls; orders show paid when the invoice is paid |
| P16 | `runStatements` | `canManageAccounts` | `accountIds` | invoices and issues one per named account (all active accounts due, when none named) |
| S14 | `publicInvoice`, `payInvoiceByToken` | public by invoice token | `token!` | invoice and its orders; card pay page for the balance (a second tap reuses the open page) |
| S14 | `myAccount`, `placeAccountOrder`, `payMyInvoice` | signed-in contact/customer of an account | `placeAccountOrder(input: MyPickupInput!, accountReference, idempotencyKey!)`; `payMyInvoice(invoiceId!)` | account, invoices, orders; a pickup booked against the account (reference required when the account says so); paying needs `canPay` on the contact |
| P17 | `reportIssue`, `resolveIssue`, `issueList` | `canManageOrders`/`canManageIssues` | see schema | issue card; `hasOpenIssue` kept in step; same report within a day is the same issue |
| P17 | `createRedoOrder` | `canManageOrders`, `canManageIssues` | `orderId!, garmentIds!, reason!, issueId, idempotencyKey!` | new order `kind=redo`, `redoOfId`, same pieces at no price, express; `redoCount` and `lastRedoReason` set on the originals |
| P17 | `openClaim`, `investigateClaim`, `claimDetail` | `canManageIssues` | see schema | claim `C1001`+; intake notes and photos beside the statement |
| P17, D17 | `offerClaimSettlement` | manager | `claimId!, lines![{garmentId, replacementCostAmount, purchasedOn or ageMonths, lifeExpectancyYears, condition, adjustmentPct, amount}], method, waiveOrderCharges` | straight-line figure is stored as a starting point; the manager's percent (default 100) or amount decides; sends `claim_offer` |
| S13 | `publicClaim`, `acceptClaimOffer`, `rejectClaimOffer` | public by claim token | `token!` | the claim without staff notes; a second tap changes nothing |
| P17 | `recordClaimAcceptance`, `denyClaim`, `withdrawClaim` | manager / `canManageIssues` | see schema | acceptance in person or by phone; denial sends the reason |
| P17 | `settleClaim` | `canManageIssues`; non-card methods need manager or `credit_adjust` approval | `claimId!, paymentId (refund_to_payment), reference, approvalToken` | pays once (`claim:<id>` keys the credit/refund/payout; status moves in the same transaction); waives order charges when asked |
| S5, S13 | `reportProblem` | signed-in customer | `orderId!, kind, text, garmentIds, wantsClaim` | `{ issueId, claimId, claimPath, replayed }`; sends `problem_received` |
| P18 | `unclaimedAging` (query) | staff | `locationId, minDays` | buckets and orders by days since ready |
| P18 | `sendUnclaimedNotice` | `canManageOrders`/`canManageIssues` | `orderIds!` | final notice once per order |
| P18, D18 | `disposeUnclaimedOrder` | manager or `dispose_unclaimed` approval | `orderId!, disposition! (donated, discarded, sold), note, approvalToken` | needs the notice sent and the waiting period passed; never done by a job |
| P20 | `report` (query) | `canViewReports` | `name! (sales, pieces, on_time, turnaround, redo, pressers, deliveries, receivables, tax), from, to, locationId` | `{ rows, totals, csv, currencyCode }` |

Routes: `GET /api/print/invoice/<id>` (staff, or `?token=<invoice public token>`).
Jobs: `account_statements`, `overdue_invoices` (one reminder per week), `unclaimed_orders` (reminders on `pickupReminderDays`, `ready` to `unclaimed` after `unclaimedAfterDays`).

## Pass 2: account admin, claim links, consent, policy wording

All are named commands with the usual `CommandResult`. Rights are checked inside the command.

| Command | Who | Input | Result and notes |
|---|---|---|---|
| `listBusinessAccounts` (query) | staff, `canManageAccounts` | `query`, `status`, `take` | `{ accounts: [{ id, accountNumber, name, status, balanceAmount, contactCount, ... }] }` |
| `saveBusinessAccount` (mutation) | `canManageAccounts` | `input: AccountInput` (`id` to edit, none to create; terms, billing cycle, discount, credit limit, tax exemption, auto-charge) | `{ accountId, accountNumber }`. A new account gets the next number |
| `saveAccountContact` (mutation) | `canManageAccounts` | `input: { id?, accountId, name, email, phone, canPlaceOrders, canViewInvoices, canPay, login?: { password }, removeLogin? }` | Gives a contact a customer login linked to the account with pay rights. `accountSummary` contacts now carry `contactId` and `hasLogin`; each invoice carries `orders` |
| `removeAccountContact` (mutation) | `canManageAccounts` | `contactId` | The login is switched off |
| `claimDetail` (query) | staff | `claimId` | Now also `payments` (what a refund-to-payment settle can pick, with refundable amounts) and `claimPolicyText`. `publicToken`, `publicPath` and `claimPath` are present. `offerClaimSettlement` and the claim-creation command return `publicPath` and `claimPath` |
| `payMyOrders` (mutation) | customer | as before | Result now has `appliedAmount` and `remainingAmount` |
| `policyTexts` (query) | `canManageSettings` | | The six texts with `edited` and `isShippedWording`, and the two links |
| `savePolicyTexts` / `resetPolicyText` / `reseedPolicyTexts` (mutations) | `canManageSettings` | `input: PolicyTextsInput`; `key`; none | Any edit marks a text as the merchant's, stamps `policyTextsUpdatedAt/By`, and a reseed never overwrites it. Reset puts back the shipped wording |
| `publicStore` (query) | public | | Now returns `termsText`, `privacyPolicyText`, `claimPolicyText`, `unclaimedNoticeText`, `smsConsentText`, `autoChargeConsentText`, `termsUrl`, `privacyPolicyUrl`, `smsConsentTextId`, `autoChargeConsentTextId` |
| `setMySmsConsent` (mutation) | customer | `optIn` | The unsubscribe on the account page. Stores when, where (`account`) and the words shown |
| `setCustomerSmsConsent` (mutation) | counter/customers staff | `customerId`, `optIn`, `source` (`counter`, `staff_entry`), `note` | The staff toggle |
| `startGuestPickup` | public | new `smsConsent: Boolean` | The ticked box (`pickup_form`). `updateMyProfile` and `saveCustomer` record `smsConsent*` too |
| `setAutoChargeConsent` (mutation) | customer | `scope` (`delivery_only`, `always`, `none`), `textId` (`publicStore.autoChargeConsentTextId`) | Needs a saved card and the id of the wording shown. `none` withdraws |
| `setCustomerAutoChargeConsent` (mutation) | `canTakePayments` | `customerId`, `scope`, `textId`, `note` (required to give) | On the customer's behalf, with a note |
| `disposalRules` (query), `confirmDisposalRules` (mutation) | staff / manager | `waitingDays`, `noticeMethod`, `stateOrRegionNote` | Until a manager confirms, `sendUnclaimedNotice` and `disposeUnclaimedOrder` refuse with "Confirm your unclaimed garment rules in settings first". The `unclaimedOrders` list returns `rulesConfirmed` |

Texts: `Customer.smsOptIn` is false by default; a text to someone who has not agreed is logged `skipped` with `no_sms_consent`. Saving a card records no charge consent. `autoChargeOnReady` defaults to `never`; an automatic charge (on ready, and the retry job) happens only for a customer whose `autoChargeScope` allows it. Staff `chargeCardOnFile` is unchanged.
