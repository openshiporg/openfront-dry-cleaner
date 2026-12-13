import Link from 'next/link'
import { Page } from '../shell/Page'
import { Input, Section, inputClass } from '../lib/ui'
import { money, label } from '../lib/format'
import { readOp } from './ops'
import { AccountTerms } from './AccountTerms'
import { StatementsButton } from './StatementsButton'

const STATUS: [string, string][] = [['', 'All'], ['active', 'Active'], ['on_hold', 'On hold'], ['closed', 'Closed']]

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const p = await searchParams
  const query = (p.query || '').trim()
  const status = STATUS.some(([v]) => v === p.status) ? p.status : ''
  const [r, settings] = await Promise.all([readOp('listBusinessAccounts', { query: query || undefined, status: status || undefined, take: 300 }), readOp('setupStatus')])
  const list = r.success ? { success: true as const, rows: (r.data.accounts || []) as any[], total: (r.data.accounts || []).length } : { success: false as const, error: r.error || 'The accounts could not be loaded.' }
  const s = settings.data || {}
  const fmt = (n: number) => money(n, s.currencyCode || 'USD', s.locale || 'en-US')
  if (!list.success) return <Page title="Accounts" settings={s} error={list.error} />
  const owed = list.rows.reduce((n, a) => n + Math.max(a.balanceAmount, 0), 0)
  return (
    <Page title="Accounts" settings={s}>
      <form className="flex flex-wrap items-end gap-3" action="/dashboard/platform/accounts">
        <label className="grid min-w-0 flex-1 gap-2 text-sm sm:max-w-sm">
          Account name or number
          <Input name="query" defaultValue={query} className={inputClass} />
        </label>
        <label className="grid gap-2 text-sm">
          Status
          <select name="status" defaultValue={status} className="h-11 rounded-md border border-input bg-background px-3 text-sm">
            {STATUS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
        </label>
        <button className="h-11 rounded-md border px-4 text-sm" type="submit">Search</button>
      </form>
      <p className="text-sm">
        {list.total} account{list.total === 1 ? '' : 's'} · {fmt(owed)} owed in total
      </p>
      <div className="grid gap-3">
        {list.rows.map((a) => (
          <Link key={a.id} href={'/dashboard/platform/accounts/' + a.id} className="grid gap-1 rounded-lg border p-4 hover:bg-muted/40">
            <span className="flex flex-wrap items-center justify-between gap-2">
              <b>{a.name}</b>
              <span className="font-semibold">{fmt(a.balanceAmount)}</span>
            </span>
            <span className="text-sm text-muted-foreground">
              {a.accountNumber} · {label(a.kind)} · {label(a.billingCycle)} billing · net {a.termsDays} days · {a.contactCount} contact{a.contactCount === 1 ? '' : 's'} · {label(a.status)}
            </span>
          </Link>
        ))}
        {!list.rows.length && <p>No accounts match.</p>}
      </div>
      <details className="rounded-lg border p-4">
        <summary className="min-h-11 cursor-pointer font-semibold leading-[2.75rem]">New account</summary>
        <div className="pt-3">
          <AccountTerms />
        </div>
      </details>
      <Section title="Statements">
        <p className="text-sm">
          Builds and sends one invoice for every active account whose billing cycle has come round and that has orders to bill. Safe to run again.
        </p>
        <StatementsButton />
      </Section>
    </Page>
  )
}
