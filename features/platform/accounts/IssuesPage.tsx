import Link from 'next/link'
import { Page } from '../shell/Page'
import { Section, Status } from '../lib/ui'
import { money, label } from '../lib/format'
import { readOp } from './ops'
import { ResolveIssue } from './ResolveIssue'

export default async function IssuesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const p = await searchParams
  const tab = p.status === 'all' ? 'all' : 'open'
  const [r, status] = await Promise.all([readOp('issueList', { status: tab, take: 100 }), readOp('setupStatus')])
  const s = status.data || {}
  if (!r.success) return <Page title="Issues and claims" settings={s} error={r.error} />
  const fmt = (n: number) => money(n, s.currencyCode || 'USD', s.locale || 'en-US')
  const { issues, claims } = r.data
  return (
    <Page title="Issues and claims" settings={s}>
      <nav className="flex gap-2">
        {[['open', 'Open'], ['all', 'All issues']].map(([t, name]) => (
          <Link key={t} href={'/dashboard/platform/issues?status=' + t} className={'rounded border px-3 py-2 text-sm ' + (tab === t ? 'bg-muted font-semibold' : '')}>{name}</Link>
        ))}
      </nav>
      <Section title={`Claims in progress (${claims.length})`}>
        {!claims.length && <p className="text-sm">No claims are open.</p>}
        {claims.map((c: any) => (
          <Link key={c.claimId} href={'/dashboard/platform/issues/' + c.claimId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 hover:bg-muted/40">
            <span><b>{c.number}</b> · {label(c.kind)} · ticket {c.ticketNumber} · {c.customerName}</span>
            <span className="flex items-center gap-2"><Status value={c.status} />{c.offeredAmount > 0 && <span>{fmt(c.offeredAmount)}</span>}</span>
          </Link>
        ))}
      </Section>
      <Section title={`${tab === 'all' ? 'All issues' : 'Open issues'} (${issues.length})`}>
        {!issues.length && <p className="text-sm">No issues in this list.</p>}
        {issues.map((i: any) => (
          <article key={i.issueId} className="grid gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><Link className="font-semibold underline" href={'/dashboard/platform/orders/' + i.orderId}>Ticket {i.ticketNumber}</Link> · {label(i.kind)}{i.reportedByCustomer ? ' · reported by customer' : ''}</span>
              <Status value={i.status} />
            </div>
            {i.description && <p className="text-sm">{i.description}</p>}
            {i.pieces.length > 0 && <p className="text-sm text-muted-foreground">Pieces: {i.pieces.join(', ')}</p>}
            <div className="flex flex-wrap gap-3 text-sm">
              {i.claimId && <Link className="underline" href={'/dashboard/platform/issues/' + i.claimId}>Open claim</Link>}
              {i.redoOrderId && <Link className="underline" href={'/dashboard/platform/orders/' + i.redoOrderId}>Redo order</Link>}
            </div>
            {i.status === 'open' ? <ResolveIssue issueId={i.issueId} /> : i.resolution && <p className="text-sm">Settled: {i.resolution}</p>}
          </article>
        ))}
      </Section>
    </Page>
  )
}
