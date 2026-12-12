# Openfront Dry Cleaner

Open source software for dry cleaners and laundries: one system for the counter, the plant and the van. Keystone 6, Next.js 16, Prisma, PostgreSQL.

## What it does

- **Counter:** customers, orders with a ticket number, pieces tagged with Code 128 barcodes, detailing, rack, release, cash and card payments, prepaid credit, refunds, day close. Tickets and tags print from `/api/print/ticket|tags|receipt|invoice/<id>`.
- **Plant:** pieces scanned stage by stage, assembly slots, redo, transfers between locations, alteration tasks, order photos.
- **Pickup and delivery:** service areas, windows, routes, stops, drivers, lockers, repeat pickups.
- **Customers:** public store page and price list, guest pickup booking, order tracking, a login that is claimed from any message, saved cards, credit, problems and claims.
- **Business accounts:** post to account, invoices, statements, invoice payment (check, transfer, or card from a pay link), overdue reminders.
- **Issues and claims:** problems, redo orders, offers, acceptance by link, settlement as credit, card refund, cash or check.
- **Unclaimed orders:** reminders, final notice, manager-confirmed disposal. **Reports:** sales, pieces, on-time rate, turnaround, redo rate, pressers, deliveries, receivables, tax, with CSV.

Every operation is listed in `docs/feature-matrix.md`; choices the design left open are in `docs/backend-decisions.md`.

## Run it

Requirements: Node 20+, PostgreSQL.

```bash
cp .env.example .env   # set DATABASE_URL, SESSION_SECRET (32+ characters) and APP_URL
npm install
npm run dev
```

Open `/dashboard` and create the first user; that user becomes the owner. With only those three variables set the whole counter loop works (cash, check, terminal and account credit). Add `STRIPE_SECRET_KEY` for pay links and cards on file, SMTP and Twilio for messages, and an S3 bucket for photo storage (otherwise files stay on disk under `UPLOAD_DIR`).

## Jobs

`POST /api/jobs/run` with `Authorization: Bearer <JOBS_SECRET>` (or from the dashboard as an owner) runs: `settle_payments`, `retry_charges`, `recurring_pickups`, `account_statements`, `overdue_invoices`, `unclaimed_orders`. Call it from a host cron every 15 minutes; each job holds a ten-minute lease so overlapping calls do nothing.

## Scripts

- `npm run dev`: build the Keystone schema, apply migrations, start Next.js
- `npm run build`: production build
- `npm run migrate:gen` / `npm run migrate`: generate / apply a migration
- `npm test`: every test, on a separate database named by `TEST_DATABASE_URL` (the tests refuse any database whose name does not end in `_test`)
- `npm run verify`: typecheck, lint and tests

## Licence

MIT
