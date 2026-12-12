import Link from 'next/link'
import { Page } from '../shell/Page'
import { Section } from '../lib/ui'
import { money, label } from '../lib/format'
import { readAccounts, readOp } from './ops'
import { StatementsButton } from './StatementsButton'

export default async function AccountsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const p = await searchParams
  const query = (p.query || '').trim()
  const [list, status] = await Promise.all([readAccounts(query), readOp('setupStatus')])
  const s = status.data || {}
  const fmt = (n: number) => money(n, s.currencyCode || 'USD', s.locale || 'en-US')
  if (!list.success) return <Page title="Accounts" settings={s} error={list.error} />
  const owed = list.rows.reduce((n, a) => n + Math.max(a.balanceAmount, 0), 0)
  return (
    <Page title="Accounts" settings={s}>
      <form className="flex flex-wrap items-end gap-3" action="/dashboard/platform/accounts">
        <label className="grid min-w-0 flex-1 gap-2 text-sm sm:max-w-sm">
          Account name or number
          <input name="query" defaultValue={query} className="h-11 w-full min-w-0 rounded-md border bg-background px-3" />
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
              {a.accountNumber} · {label(a.kind)} · {label(a.billingCycle)} billing · net {a.termsDays} days · {label(a.status)}
            </span>
          </Link>
        ))}
        {!list.rows.length && <p>No accounts match.</p>}
      </div>
      <Section title="Statements">
        <p className="text-sm">
          Builds and sends one invoice for every active account whose billing cycle has come round and that has orders to bill. Safe to run again.
        </p>
        <StatementsButton />
      </Section>
    </Page>
  )
}
