# Backend decisions

Where the dossier was silent, this is what the backend does and why. The dossier wins wherever it speaks.

## Schema (M1)

- **61 lists**, as the dossier counts them (the starter's four plus 57). No subscription lists. `GarmentLabel` exists with no screens.
- **Fields added beyond the dossier's lists**, each because a command the dossier names needs somewhere to keep its state:
  - `StoreSettings.setupCompletedAt` (onboarding finished), `tagLabelSize` (dossier 7.2 label sizes), `requireApprovalOverEstimatePct` (named in dossier 3.1, missing from the 5.3 table).
  - `Location.assemblySlotCount`, `assemblyPiecesPerSlot` (dossier 5.3 puts them "on Location").
  - `Customer.mergedInto` (`mergeCustomers`), `Customer.taxExemptNote` (dossier 4.3 "certificate note").
  - `BusinessAccount.taxExemptNote`, `lastStatementThrough` (statement job idempotency), `stripeCustomerId`, `savedCards`, `orders`.
  - `AccountContact.publicToken` (invite link to claim a portal login).
  - `Order.estimateAmount` (what the customer was told, for the approval rule), `releasedShort`, `servicesRequested` (what a pickup customer asked for before detail), `chargeAttempts`, `nextChargeAt` (card retry days 1, 4, 9), `idempotencyKey`, `taxName`, `pricesIncludeTax`, `taxExempt`, `currencyCode` (snapshots), `redoOrders`, `alterationTasks`, `assemblySlots`, `transfers`, `claims` (other side of two-way relations).
  - `OrderLine.listUnitPrice` (price before a manual override, to measure the override against `overrideLimitPct`), `orderDiscountAmount` (this line's share of order-level discounts; tax is computed per line on the discounted amount), `itemNotes`.
  - `Garment.pieceIndex`, `stageBeforeSide` (where a piece returns to after `outsourced`/`missing`), `redoGarments`, `events`, `issues`, `claimLines`.
  - `GarmentEvent.mode` also has `create` and `release`.
  - `OrderAdjustment.taxAmount`, `percentBps`, `isManual`, `sortOrder`.
  - `OrderPhoto.issue`, `contentType`, `byCustomer`; kind `problem`.
  - `DeliveryStop.contactName`, `contactPhone`, `leaveAtDoorOk`, `lockerNumber`, `failNote`, `rescheduledTo`, `events`; `leftAt` and `failReason` have a `none` value because every enum has a default.
  - `StopEvent.actorKind`. `RecurringPickup.servicesRequested`, `bagCount`, `note`, `lastReminderFor`, `publicToken` (the "skip this one" link), `stops`.
  - `Payment.bonusAmount`, `roundingAmount`, `refunds`. `PaymentAllocation.refundedAmount`. `Refund.allocations`, `failureMessage`, `requestedBy`, `location`, `businessDate` (refunds appear in the day close of the day they were made).
  - `Invoice.payments`, `currencyCode`, `idempotencyKey`, `createdBy`. `DayClose.status`, `reopenedAt`. `DrawerPayout.key`, `at`.
  - `Claim.openedBy`, `openedByCustomer`, `photos`, `refunds`; `acceptedVia` has `none`.
  - `ManagerApproval.status`, `tokenHash`, `expiresAt`, `consumedAt`: `approveWithPin` returns a short-lived single-use token bound to one action and subject, as Restaurant's approval is bound to a request fingerprint.
- **`Counter` also numbers `payment` and `account`** besides `ticket`, `invoice`, `transfer`, `claim`.
- **`Invoice.invoiceNumber` is empty on a draft** and assigned at `issueInvoice` (dossier 3.4), so the column is nullable-unique.
- **Server-only lists** (`Counter`, `IdempotencyKey`, `PaymentWebhookEvent`) deny every GraphQL operation, as Restaurant's `IdempotencyKey` does.
- **Location filter:** a staff user with `locations` set sees only orders, payments, transfers and day closes at those locations. A user with none set, or with `canManageSettings`, sees all (dossier 5.2).
- **`Customer` derived fields on generic CRUD:** staff may edit a customer through the generated form, so a `resolveInput` hook normalises the phone, keeps `phoneLast4`, lower-cases the email and gives a new row its `publicToken`. `saveCustomer` goes through the same rules.
- **Money list read access** is `canTakePayments` or `canViewReports` exactly as the dossier says; `Invoice` also opens to `canManageAccounts`.
- **Role read:** only dashboard staff may query `Role`; a customer's own role reaches the session through Keystone's sudo read.
- **Lint:** the starter's root `eslint.config.mjs` (outside the backend's write scope) fails to load with the installed eslint-config-next 16. `npm run lint` uses `scripts/eslint.backend.config.mjs` over the backend folders.
