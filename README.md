# Openfront Dry Cleaner

Open source software for dry cleaners and laundries: one system for the counter, the plant and the van.

Status: under construction. This repository currently holds the starting point (Next.js 16, KeystoneJS 6, Prisma, PostgreSQL) with sign-in, roles and the dashboard shell. The order, plant, delivery and billing features are being built on top of it.

## Run it

Requirements: Node 20+, PostgreSQL.

```bash
cp .env.example .env   # set DATABASE_URL, SESSION_SECRET (32+ characters) and APP_URL
npm install
npm run dev
```

Open `/dashboard` and create the first user; that user becomes the owner.

## Scripts

- `npm run dev`: build the Keystone schema, apply migrations, start Next.js
- `npm run build`: production build
- `npm run migrate:gen`: generate a migration after changing the models
- `npm run migrate`: apply migrations

## Licence

MIT
