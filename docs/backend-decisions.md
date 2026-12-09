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
- **Lint:** the root `eslint.config.mjs` now uses eslint-config-next 16's flat exports directly (FlatCompat cannot load them), over the whole repo. Rules the starter's dashboard code predates are warnings, as in Openfront Tutor.
- **`.keystone/`** is build output (`keystone build` writes it before every dev, build and migration) and is no longer tracked.

## Counter loop (milestone 2)

Where the dossier is silent, these were decided here.

- **Pricing rules are copied onto the order** (`Order.pricingSnapshot`, `OrderLine.minimumWeightGrams`, `OrderLine.expressSurchargeBps`, `OrderAdjustment.baseAmount`) when it is taken. A later change to settings or the price list never re-prices an existing order; `recalcOrder` reads only the order's own rows.
- **Order of discounts:** first order, standing customer discount, manual discount, promo code, claim waiver, each on what is left. Fees (minimum, delivery, express, nothing-out) are fixed before discounts. Tax is worked out per line on the discounted amount and rounded per line. An order discount is shared across lines by size, to the cent.
- **One approval action for price changes:** a line price or discount beyond `overrideLimitPct`, and an order discount beyond it, both need `price_override`.
- **Manager PINs** are 4 to 8 digits, stored with scrypt, unique among managers (the PIN alone says who approved). Five wrong PINs in ten minutes locks the asking user out for the rest of that window. An approval is a single-use token valid five minutes, bound to the action and the person who asked. A manager's own session needs no PIN; the approval row is still written.
- **Tip per order** is the order's share of `Payment.tipAmount`; `PaymentAllocation` has no tip column.
- **`markReady` in order-tracking mode** moves a `received` order through `in_process` itself (two event rows), so a small shop taps once.
- **Cash rounding** with scope `cash_only` is a `rounding` adjustment on the order with the largest balance, added when cash settles everything due.
- **Messages** are sent after the command commits. Links are built only from `APP_URL` (never from request headers). A channel that cannot send (no contact, opted out, provider not configured) is logged as `skipped` with the full text, so staff can read it out or copy it.
- **SMS adapter path** is `features/integrations/notifications/sms/twilio.ts` as dossier 7.2 names it; email is `notifications/email/smtp.ts`.
- **Setup** (`runOnboarding`) creates configuration only: settings, the first location, roles, payment providers, message templates and the starter catalog with the dossier 1.1 reference prices, which the owner edits before saving. It creates no customers and no orders, and refuses to run twice.
- **Extra read commands** not named in 5.9, added because the screens need them: `setupStatus`, `starterCatalog`, `posCatalog`, `customerDetail`, and `setMyPin` / `setStaffPin`.
- **Print pages** answer 404 (not 401) to anyone without a staff session or the order's public token, so an id cannot be probed. Tags are staff only. `?print=1` opens the print dialog.
- **Code 128** uses code set B only (ASCII 32 to 127), which covers every code the system prints.
- **Tests** empty the test database at the start of each file, because the product is one business per deployment. They refuse any database whose name does not end in `_test`.

## Counter loop follow-up (invariant tests)

- **Order writes are batched.** `insertLines` writes lines, garments, first garment events and alteration tasks in four inserts whatever the order size. `recalcOrder` writes only the line and adjustment rows whose numbers changed, so a payment costs no line writes.
- **Transaction limits can be tuned.** `TRANSACTION_MAX_WAIT_MS` and `TRANSACTION_TIMEOUT_MS` (optional, milliseconds) override the defaults of 30 s and 60 s. Nothing depends on them being set. The test runner raises them because the scratch database is a network hop away (about 0.3 s a statement).
- **Test runner.** It retries the migration step up to five times, and uses `pool_timeout=0` so parallel commands queue instead of failing. The test Prisma client is wrapped in the same guard the commands use, so a failed statement can never be read as a value.
- **Invariant 2 is tested twice.** 200 seeded random orders compare the pricing engine with a second calculation in `tests/dry-cleaner/expected-totals.ts` that shares no code with it (no database). Six saved orders are then compared with the same calculation through `createCounterOrder`; 200 saved orders would take over an hour on the scratch database.
- **Invariant 7 sets garment stages directly** in the test, because the plant scan command belongs to a later milestone.
- **A message that cannot be logged is dropped.** `notify` runs after the command commits and never throws. If the database is unreachable at that moment the message is not sent and no log row exists; the error goes to the server log. A retry belongs with the jobs milestone.
