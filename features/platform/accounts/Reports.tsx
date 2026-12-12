'use client'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Btn, Choice, Field, Input, Section, inputClass, label, useFormat } from '../lib/ui'

const MONEY_WORDS = /^(received|tips|refunded|net|sales|taxable|tax|total|current|1-30|31-60|61-90|90\+|owed)$/

export function Reports({ names, name, data, locations, locationId }: { names: string[]; name: string; data: any; locations: any[]; locationId: string }) {
  const router = useRouter()
  const { money } = useFormat()
  const cur = data.currencyCode
  const cell = (k: string, v: unknown) => (typeof v === 'number' && MONEY_WORDS.test(k) ? money(v, cur) : v == null ? '' : String(v))
  const cols: string[] = data.rows.length ? Object.keys(data.rows[0]) : []
  const href = (n: string) => '/dashboard/platform/reports?' + new URLSearchParams({ name: n, from: data.from, to: data.to, ...(locationId ? { locationId } : {}) }).toString()
  const download = () => {
    const url = URL.createObjectURL(new Blob([data.csv || ''], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${name}-${data.from}-to-${data.to}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }
  return (
    <div className="grid gap-4">
      <nav className="flex flex-wrap gap-2">
        {names.map((n) => (
          <Link key={n} href={href(n)} className={'rounded border px-3 py-2 text-sm ' + (n === name ? 'bg-muted font-semibold' : '')}>{label(n)}</Link>
        ))}
      </nav>
      <form
        className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_14rem_auto]"
        onSubmit={(e) => {
          e.preventDefault()
          const f = new FormData(e.currentTarget)
          router.push('/dashboard/platform/reports?' + new URLSearchParams({ name, from: String(f.get('from') || ''), to: String(f.get('to') || ''), locationId: String(f.get('locationId') || '') }).toString())
        }}
      >
        <Field label="From"><Input className={inputClass} type="date" name="from" defaultValue={data.from} /></Field>
        <Field label="To"><Input className={inputClass} type="date" name="to" defaultValue={data.to} /></Field>
        <Field label="Store">
          <Choice name="locationId" defaultValue={locationId}>
            <option value="">All stores</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </Choice>
        </Field>
        <Btn type="submit">Show</Btn>
      </form>
      <Section title={`${label(name)}: ${data.from} to ${data.to}`}>
        <div className="flex flex-wrap gap-4 text-sm">
          {Object.entries(data.totals || {}).map(([k, v]) => (
            <span key={k}><span className="text-muted-foreground">{label(k)}</span> <b>{cell(k, v)}</b></span>
          ))}
        </div>
        {!data.rows.length ? (
          <p className="text-sm">Nothing to report for these dates.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-max text-sm">
              <thead><tr className="border-b text-left">{cols.map((c) => <th key={c} className="px-2 py-2 font-medium">{label(c)}</th>)}</tr></thead>
              <tbody>{data.rows.map((r: any, i: number) => <tr key={i} className="border-b">{cols.map((c) => <td key={c} className="px-2 py-2">{cell(c, r[c])}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        {data.bySection?.length > 0 && (
          <div className="overflow-x-auto">
            <h3 className="mb-2 font-semibold">Sales by section</h3>
            <table className="w-full min-w-max text-sm">
              <thead><tr className="border-b text-left"><th className="px-2 py-2">Section</th><th className="px-2 py-2">Units</th><th className="px-2 py-2">Sales</th></tr></thead>
              <tbody>{data.bySection.map((s: any) => <tr key={s.section} className="border-b"><td className="px-2 py-2">{label(s.section)}</td><td className="px-2 py-2">{s.units}</td><td className="px-2 py-2">{money(s.sales, cur)}</td></tr>)}</tbody>
            </table>
          </div>
        )}
        <div><Btn onClick={download} disabled={!data.csv}>Download CSV</Btn></div>
      </Section>
    </div>
  )
}
