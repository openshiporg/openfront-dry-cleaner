import Link from 'next/link'
import { read } from '../lib/data'
import { Page } from '../shell/Page'
import { money, label, Section } from '../lib/ui'
import { OrderControls } from './OrderControls'
export default async function OrderPage({params}:{params:Promise<{id:string}>}) {
  const {id}=await params;const r=await read('orderDetail',{id})
  if(!r.success)return <Page title="Order" error={r.error}/>
  const {order:o,actions,links}=r.data
  return <Page title={'Ticket '+o.ticketNumber}>
    <div className="flex flex-wrap gap-3"><span>{label(o.status)} · {label(o.paymentStatus)}</span><Link className="underline" href={'/dashboard/platform/customers/'+o.customer.id}>{o.customer.firstName} {o.customer.lastName}</Link><span>{o.customer.phone}</span></div>
    {o.customer.alertNote&&<p className="rounded border p-3 font-semibold">Alert: {o.customer.alertNote}</p>}
    <p>{o.pieceCount} pieces · {o.bagsIn} bags in · {o.bagsOut} bags out · Rack {o.rackLabel||'not set'}</p><p>Promised {o.promisedAt?new Date(o.promisedAt).toLocaleString():'not set'}</p>
    <OrderControls data={r.data}/>
    <Section title="Items">{o.lines.map((l:any)=><div key={l.id} className="border-b pb-3 text-sm"><p className="flex justify-between"><b>{l.name} × {l.quantity}</b><span>{money(l.totalAmount,o.currencyCode)}</span></p>{l.weightGrams>0&&<p>{l.weightGrams} g</p>}<p>{l.notes}</p>{l.upcharges?.map((u:any,i:number)=><p key={i}>{u.name}</p>)}{l.releaseFormText&&<p>Release: {l.releaseAcceptedBy||'not accepted'}</p>}</div>)}{o.adjustments.map((a:any)=><p key={a.id}>{a.label}: {money(a.amount,o.currencyCode)}</p>)}<p>Tax {money(o.taxAmount,o.currencyCode)}</p><p className="font-semibold">Total {money(o.totalAmount,o.currencyCode)} · Paid {money(o.paidAmount,o.currencyCode)} · Balance {money(o.balanceAmount,o.currencyCode)}</p><p>Customer note: {o.customerNote||'—'}</p><p>Staff note: {o.staffNote||'—'}</p></Section>
    <Section title="Pieces">{o.garments.map((g:any)=><p className="text-sm" key={g.id}>{g.code} · {g.description} · {label(g.stage)} · {g.color} {g.brand} {g.conditionText}</p>)}</Section>
    <Section title="Payments">{!o.allocations.length&&<p>No payments yet.</p>}{o.allocations.map((a:any)=><p key={a.id}>{a.payment.number} · {label(a.payment.tender)} · {label(a.payment.status)} · {money(a.amount,o.currencyCode)} · <a className="underline" target="_blank" rel="noreferrer" href={'/api/print/receipt/'+a.payment.id}>Receipt</a></p>)}</Section>
    {o.photos.length>0&&<Section title="Photos">{o.photos.map((p:any)=><a className="underline" key={p.id} href={p.url} target="_blank" rel="noreferrer">{p.kind} · {new Date(p.at).toLocaleString()}</a>)}</Section>}
    {o.stops.length>0&&<Section title="Stops">{o.stops.map((s:any)=><p key={s.id}>{s.kind} · {s.date} · {s.status} · {s.address1}</p>)}</Section>}
    {o.issues.length>0&&<Section title="Issues">{o.issues.map((i:any)=><p key={i.id}>{i.kind} · {i.status} · {i.description}</p>)}</Section>}
    <Section title="Timeline">{o.events.map((e:any)=><p className="text-sm" key={e.id}>{new Date(e.at).toLocaleString()} · {e.actor?.name||e.actorKind} · {e.summary}</p>)}</Section>
  </Page>
}
