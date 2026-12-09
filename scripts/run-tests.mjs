#!/usr/bin/env node
/**
 * `npm test`: unit tests plus the dossier 5.10 invariants against a real
 * Postgres. The invariant tests write rows, so they run only on a database
 * whose name ends in `_test`:
 *   TEST_DATABASE_URL=postgres://…/scratch_openfront_dry_cleaner_test npm test
 * Migrations are applied first. Unit tests (tests/*.test.cjs, tests/*.test.ts) need no database.
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'

const url = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || ''
const name = url.split('/').pop()?.split('?')[0] || ''
const unit = readdirSync('tests').filter((f) => f.endsWith('.test.cjs') || f.endsWith('.test.ts')).map((f) => `tests/${f}`)
const dir = 'tests/dry-cleaner'
const only = process.argv.slice(2)
const db = (existsSync(dir) ? readdirSync(dir) : []).filter((f) => f.endsWith('.test.ts')).filter((f) => !only.length || only.some((o) => f.includes(o))).map((f) => `${dir}/${f}`)

if (!name.endsWith('_test')) {
  console.error('Set TEST_DATABASE_URL to a Postgres database whose name ends in _test. The tests write rows, so they never run on another database.')
  process.exit(1)
}
// The scratch server is shared by many repos: keep this run to a few connections.
const pooled = /[?&]connection_limit=/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}connection_limit=6&pool_timeout=0`
// The scratch server is a network hop away (about 0.5 s a statement), so parallel commands queue for longer than the product's defaults allow.
const env = { TRANSACTION_MAX_WAIT_MS: '900000', TRANSACTION_TIMEOUT_MS: '900000', ...process.env, DATABASE_URL: pooled, NODE_ENV: 'test' }

// The server is sometimes unreachable for a moment: try the migration step up to five times before giving up.
let migrated = false
for (let attempt = 1; attempt <= 5 && !migrated; attempt++) {
  migrated = spawnSync('npx', ['prisma', 'migrate', 'deploy'], { stdio: 'inherit', env: { ...env, DATABASE_URL: url } }).status === 0
  if (!migrated && attempt < 5) spawnSync(process.execPath, ['-e', 'setTimeout(() => {}, 15000)'])
}
if (!migrated) process.exit(1)
const files = only.length ? db : [...unit, ...db]
process.exit(spawnSync(process.execPath, ['--import', 'tsx', '--test', '--test-concurrency=1', ...files], { stdio: 'inherit', env }).status ?? 1)
