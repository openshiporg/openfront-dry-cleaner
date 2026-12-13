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

## Money (milestone 3)

Donors: Tutor (`features/integrations/payment/*`, `utils/payments.ts`, `api/payment-webhook.ts`, `utils/bounded-body.ts`: adapter registry, fetch-based Stripe Checkout, read-back, signed webhook) and Rideshare (`integrations/payment/stripe.ts`, `mutations/savedCards.ts`: saved cards, off-session charge, lookup of a charge whose answer was lost).

- **Stripe over `fetch`, no SDK.** `features/integrations/payment/{types,index,manual,stripe}.ts`. A `PaymentProvider` row's function fields hold `manual` or `stripe`; they can only select an adapter this repository ships. `manual` (cash, check, own terminal, bank transfer) never calls anything and never reports money as moved.
- **Cards are on when `STRIPE_SECRET_KEY` is set** and the owner has not switched the provider off (`isInstalled`). The row is now seeded on (a migration turns on rows seeded off). Without the key the counter loop is unchanged and card buttons are hidden (`setupStatus.cardPayments`); a card command called anyway answers "Card payments are not connected for this store."
- **One settle path** (`settlement.ts` `applyState`): the browser return, the webhook, the staff check and the job all read the payment back from Stripe and end in the same function, under the payment lock. A success is accepted only for the exact amount and currency asked for; anything else leaves the payment `unknown` with `amount_mismatch` for a person to look at.
- **The webhook is never proof of money.** It is verified over the exact bytes received (Stripe's `t=…,v1=…` scheme, 5 minutes tolerance), stored once per event id in `PaymentWebhookEvent`, and then only selects which payment to read back. A failed handling is marked `failed` and answered 500 so Stripe sends it again.
- **A charge is sent once.** The `Payment` row (with the caller's key) is committed before Stripe is called; the call carries `dc-charge:<paymentId>:<attempt>`. No answer leaves the payment `unknown`; from then on it is only read back (by its Stripe id, or by looking for the charge carrying our payment id and attempt), never sent again. "Stripe has no such charge" is believed only two minutes after the attempt. While a card charge for an order is undecided, a second card charge for that order is refused.
- **Retries** are new attempts of the same `Payment` (`attempt` 2, 3, …) on `chargeRetryDays` counted from the first try; a retry is dropped when the orders no longer owe the money, and stops when the card is removed or a new charge is made. The customer gets `payment_failed` with a pay link after each failed attempt.
- **Charge on ready** (`autoChargeOnReady`) runs after `markReady` has committed and never fails it. It skips account-billed orders and customers with no card.
- **Pay page reuse.** Asking for a pay page for the same orders, amount and tip within 20 hours returns the page already opened (Stripe pages live 24 hours).
- **Refunds** claim their amount on the payment and its orders in the same transaction as the refund row, then call Stripe. A plain refusal puts the amount back (refund `failed`); no answer leaves it `unknown` and the amount stays claimed. The Stripe refund carries our refund id in its metadata, so a lost answer is looked up instead of being sent again (Stripe forgets idempotency keys after a day). Card payments refund to the card or to credit; money taken in the shop refunds the way it came, in cash, or to credit. Refunding more than the orders' share is allowed only up to the tip. Invoice payments are refused here (M6). `Refund.method` gained `card_external` and `bank_transfer`.
- **Refund of a credit purchase** takes the bought credit and its bonus share back out; refused when the credit has been spent.
- **Credit bonus**: new setting `StoreSettings.creditBonusPct` (0 to 100; dossier 4.2 "pay 100 get 110"). Migration `20261209194101_money_credit_bonus`.
- **Business date of money** (`moneyDate`): a payment, refund or payout at a location whose day is already closed is booked on the next open day, under the same lock `closeDay` takes, so a closed day's numbers never change. A reopened day takes money again.
- **Day close** stores the expected numbers as they were at closing; cash expected = cash in, less cash refunds, less payouts. Credit spent is listed by tender but left out of takings (it was counted when it was sold). Card refunds still undecided count as refunded.
- **Tips**: `payByToken` and `payMyOrders` accept `tipAmount` only when `tipsEnabled`; the tip is part of the payment, not of any order.
- **Jobs**: `JobRun.name` is now unique (migration `20261209200500_job_run_name_unique`, written by hand from `prisma migrate diff` because the generator would not run without a prompt for the new unique index); the row is a ten-minute lease per job.
- **Saved card consent**: the sentence shown to the customer is returned by `startCardSetup` and stored on the card with the time.
- **Tests**: `money.test.ts` runs the real commands and the real adapter against the real database; only `api.stripe.com` is answered locally (`tests/dry-cleaner/stripe-boundary.ts`), which is how a lost answer and a refusal can be produced on demand. `stripe-live.test.ts` calls Stripe itself and is skipped with a message unless `STRIPE_SECRET_KEY` is a test key.
- **Not done in this milestone**: a card charge has not been run against Stripe itself (no test key yet); invoice payments and `payInvoiceByToken` (M6); card settlement matching against Stripe payouts (dossier: later).

## Plant (milestone 4)

- **Renamed**: `updateAlterationTask` (dossier 5.9) is `setAlterationTask`; Keystone generates the first name for the list.
- **`redo` is a stage of the piece**: `sendBackGarment` puts the piece in `redo` with the reason and the stage it came from; the next scan at a stage returns it to the line. `markReady` refuses while a piece is in `redo` or `outsourced`.
- **The first scan starts the order** (`received` to `in_process`), so the plant never needs the counter to tap "start". A held or undetailed order refuses the scan.
- **Scans answer per code**: one unknown or wrong-stage code does not lose the rest of the batch. Moving a piece backwards is refused (that is what send back is for); skipping forward is allowed with a warning and shows in the piece history. Stages past assembly cannot be rescanned at cleaning, pressing or inspection.
- **Assembly slots** are numbered 1 to the location's `assemblySlotCount`; rows are made the first time a number is used. An order takes a second slot when its slot holds `assemblyPiecesPerSlot`. Assignment runs under the location's assembly lock after the order lock, so two scans never share a slot. A piece that leaves `assembled` (send back, transfer, ready) leaves its slot and the count follows.
- **Ready after assembly**: with `autoReadyWhenAssembled` the last piece calls `markReady`. When that is refused (hold, order assembled at a plant away from its store) the order stays assembled and the reason is returned in `readyError`. An order assembled at a plant is marked ready at its store after the transfer back.
- **Emptying a slot**: a finished order's pieces stay `assembled`; an unfinished order's pieces go back to `inspection`.
- **Transfers**: a batch is built `open`, moves nothing until `departTransfer`, and the order's location changes at `receiveTransfer`. Direction is `to_plant` when the destination is the orders' processing location, else `to_store`. An order is on one unreceived batch at a time. A count that differs from what left needs a note and is stored per batch and on the order's timeline; it does not block receiving, because the goods that did arrive are there. An open batch with no orders left is deleted (it has no history). Numbers are `T1001` upward.
- **Vendors**: `sendOut` takes pieces from `tagged, at_plant, cleaning, pressing, inspection, redo`; the due date defaults to the vendor's usual days; pieces can come back in parts and the job closes with the last one. The job list has no location of its own, so staff tied to locations see jobs with a piece of an order at their locations.
- **Alteration tasks**: staff start, finish, hand over and re-date; the price changes only through `amendOrder`, and a task is cancelled only by taking its line off the order.
- **Photos**: the type is read from the bytes (JPEG, PNG, WebP, HEIC), 10 MB and 60 per order; the caller's right to the order is checked before any byte is stored; a refused photo leaves no file. Keystone's disk storage does not create its folder, so the command does. Proof, claim and customer photos cannot be removed.
- **Not in this milestone**: `reportIssue` for a missing or damaged piece is built with issues (milestone 6). `markReady` already blocks on a missing piece and has the manager's "release short".

## Round trips and stuck transactions (after milestone 4)

The database can be a network hop away, where every statement costs a fixed time (about a third of a second on the scratch database). `tests/dry-cleaner/round-trips.test.ts` holds the reads behind the counter screens to 9 statements and one cash payment to 19 (13 while the order is locked).

- **Relations load in the parent's statement.** The Prisma client is generated with `relationJoins` (added to the generator block through `db.extendPrismaSchema` in `features/keystone/index.ts`; Prisma 6.5.0, Postgres). Without it Prisma sent one statement per relation: `orderDetail` was 18 statements and is 3. No call site changed; a read with nested `select` is one statement.
- **Independent reads go together** (`Promise.all`) in `orderDetail`, `customerDetail`, `readyOrdersForCustomer` and `posCatalog`. Pure reads take no transaction and no lock. Return shapes are unchanged.
- **`nextNumber` is one statement** (`INSERT … ON CONFLICT DO UPDATE … RETURNING`, raw SQL because Prisma's upsert cannot express "the larger of value + 1 and the start"). It was a lock, a read and a write. The counter row stays locked until the caller commits, so numbers are still consecutive and a rollback gives the number back.
- **Locks are taken in one statement** when a command needs several at the start (idempotency key, then orders in id order).
- **`recalcOrder` reads once** (order, lines, adjustments and payments in one statement; it was five).
- **`recordPayment` reads the store settings before it opens the transaction**; the built-in payment provider's id is looked up once per server process; the receipt's two log rows (text and email) are claimed in one statement.
- **A transaction whose app has gone away ends by itself.** The first lock statement of every command sets `idle_in_transaction_session_timeout` (the transaction limit plus 15 seconds) and `lock_timeout` (the transaction limit) for that transaction only. The scratch server has neither set, so a server process that froze in the middle of a command kept its locks until the connection died: seen in a test run, where a frozen run held its locks for 27 minutes and everything behind it waited.
- **`connect_timeout=30`** on the test runner's connection: a new connection to the scratch database takes about three seconds and the default of five sometimes is not enough.

## Stripe itself (test key)

`tests/dry-cleaner/stripe-live.test.ts` runs the real commands and the real adapter against Stripe with a test key (`sk_test_…`); it refuses a live key and is skipped, with a message, when no key is set.

- **Proven against Stripe**: a pay page opens for the order total and reads back unpaid; a card setup page opens; a saved Visa is charged for the order total and the same key again is the same payment; part of it is refunded to the card; a declined card leaves the order unpaid with the bank's reason; a charge whose answer is dropped stays `unknown`, blocks a second charge, and is found at Stripe and settled once by `settlePayment`.
- **Not provable from a test**: typing a card into Stripe's own page. The card is put on the Stripe customer through Stripe's API with its published test cards and the `SavedCard` row is written by the test, so `confirmCardSetup` reading a finished setup page is covered only at the HTTP boundary (`money.test.ts`). `pm_card_chargeDeclined` is refused when attached, so the decline uses `pm_card_chargeCustomerFail`, which attaches and declines when charged.
- **Not provable locally**: Stripe delivering a webhook (it cannot reach a local address). The signature check is tested with payloads signed the way Stripe signs them; a Stripe-delivered event waits for the live deployment.
- **Everything created at Stripe carries `metadata.app = openfront-dry-cleaner`** (customers, pay pages, charges, refunds, setup pages), so its objects can be told apart on an account other software also uses.

## Milestone 5 decisions
- A window's count is read and written under its own advisory lock (`locks.slot`; pickup and delivery windows together with `locks.slots`, sorted, one statement), so two bookings cannot take the last place.
- A place is taken by every stop of the window that is not cancelled; a failed stop keeps its place on its day (the day has passed) and a rebook is a new stop.
- A delivery stop cannot be earlier than the pickup (or its completion) plus `minHoursPickupToDelivery`.
- Starting a run sends out the deliveries whose orders are ready and leaves the others behind (reported in `notReady`); starting one stop by itself refuses an order that is not ready.
- A delivery completed with an unpaid balance for an account customer posts to the account; otherwise the order completes and the customer gets the pay link. A driver given cash or check takes it in the same command (`payment`).
- The "nothing out" fee goes on the order once, from `StoreSettings.nothingOutFeeAmount`.
- Repeat pickups are booked the day before by the job, skip dates are removed once past; one repeat pickup per customer.

## Accounts, issues, claims, unclaimed, reports (milestone 6)

- An order is on an invoice from the draft on, not only once issued; amending is refused from then (invariant 8) and voiding frees it. Voiding a draft needs no approval, an open invoice does (`void_invoice`), and an invoice with any money on it cannot be voided.
- Invoice payments are `Payment` rows with `purpose=invoice`; the invoice and account balance move in the same transaction, and the orders show paid when the invoice is paid. Card payment of an invoice reuses the pending page for 20 hours.
- Statements: a named account is billed on request whatever its cycle says; the job waits for the cycle (`per_order` 0 days, weekly 7, biweekly 14, monthly 30).
- Redo order: no price, no tax, express, same pieces (`redoOfGarment`), not charged to the account.
- Claims: only a manager makes an offer or denies; the straight-line figure is only a starting point (D17); the manager's percent decides. Settlement is keyed `claim:<id>`. Waiving order charges is refused for an order billed to an account.
- Unclaimed (D18): the job only reminds and moves `ready` to `unclaimed`; disposal is a manager's command and needs the written notice and the waiting period.
- Reports read records only; the period is limited to 400 days.
- Double submit: `claimCustomerAccount`, address, preference, recurring saves and card setup are harmless repeats; `cancelMyOrder` refuses the second call; `buyCredit` and `payByToken`/invoice pay pages reuse the open pending payment.

- **Store logo and hero:** `StoreSettings.logo` and `heroImage` are Keystone image fields in `dc_images` (UPLOAD_DIR or S3). `heroDefaultFile` (command-only, set by `runOnboarding` to `dry-cleaner-hero.jpg`) names a file in `public/`; `/api/files/store-hero/hero` serves the upload, else that file, else 404, so the storefront has one URL. Removing an upload brings the default back. No env var. Changes only through `setStoreImage` / `removeStoreImage` (settings permission), each audited.

## Pass 2: consent and default wording

- **Texts are opt-in.** The migration sets every existing customer's `smsOptIn` to false: nothing stored when or where anyone agreed, so none of them can be shown to have. Staff or the customer records a yes, with source, time and the exact words shown (`smsConsentText`).
- **Saving a card is not consent to charge it.** Charge consent is `Customer.autoChargeScope` with the time, the words, the source and a staff note. The command takes the id of the wording the customer saw and refuses if the wording has changed since. The store setting `autoChargeOnReady` is `never` by default (the migration sets existing stores to it as well), and the retry job counts as an automatic charge. A failed retry for a customer without consent is dropped, not tried.
- **Disposal rules are the merchant's.** `disposalWaitingDays`, `disposalNoticeMethod`, `disposalRegionNote` and who and when confirmed. Only `confirmDisposalRules` (a manager) sets the confirmation, and a change to any of the three through the dashboard clears it. The waiting period used is the confirmed one.
- **Default wording** is written by onboarding from the business's details with `[bracketed]` fill-in lines where law or the merchant's choice decides. `policyTextState` keeps a hash for a text still on shipped wording and `edited` for one a person changed or cleared, so a reseed fills only empty never-edited texts and never refills what was emptied on purpose. Default wording is never consent. The old built-in unclaimed sentence is cleared by the migration so it can be replaced.
- **Account contacts with a login** are created through Keystone's own user creation with the customer role, linked to a Customer on the account, so `myAccount` shows only that account.
