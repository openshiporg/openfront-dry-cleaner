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
| Cards, pay link, refunds | 3.5 | Stripe adapter, webhooks, `chargeCardOnFile`, `refundPayment` | Not built |
| Business accounts, invoices | 3.4 | | Not built |
| Issues, redo, claims | 3.6 | | Not built |
| Unclaimed, day close, reports, jobs | 4.5 | | Not built |
| Customer and public commands | 5.9 | `my*`, `public*`, `trackOrder` | Not built |
