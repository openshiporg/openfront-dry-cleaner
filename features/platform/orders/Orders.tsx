'use client'
import { Input, Choice } from '../lib/ui'
import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ActionForm } from '../lib/ActionForm'
import { Btn, Field, inputClass, label, Status, useFormat, count } from '../lib/ui'
export function Orders({result,params,locations}:{result:any;params:Record<string,string>;locations:any[]}) {
  const router=useRouter()
  const {money,date}=useFormat()
  const [selected,setSelected]=useState<string[]>([])
  const href=(patch:Record<string,string>)=>'/dashboard/platform/orders?'+new URLSearchParams({...params,...patch}).toString()
  return <>
    <form className="grid gap-3 sm:grid-cols-[1fr_15rem_auto]" onSubmit={e=>{e.preventDefault();const f=new FormData(e.currentTarget);router.push(href({query:String(f.get('query')||''),locationId:String(f.get('locationId')||''),skip:'0'}))}}><Field label="Ticket, name, phone, rack or barcode"><Input className={inputClass} name="query" defaultValue={params.query}/></Field><Field label="Location"><Choice className={inputClass} name="locationId" defaultValue={params.locationId||''}><option value="">All locations</option>{locations.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</Choice></Field><Btn type="submit">Search</Btn></form>
    <nav className="flex flex-wrap gap-2">{['open','awaiting_detail','received','in_process','ready','out_for_delivery','completed','issues','late','unpaid_ready','on_hold'].map(tab=><Link className={'rounded border px-3 py-2 text-sm '+((params.tab||'open')===tab?'bg-muted font-semibold':'')} key={tab} href={href({tab,skip:'0'})}>{label(tab)}</Link>)}</nav>
    <p className="text-sm">{result.total} orders · {selected.length} selected</p>
    <div className="grid gap-3">{result.orders.map((o:any)=><article className="grid gap-2 rounded-lg border p-4" key={o.id}><div className="flex flex-wrap items-center justify-between gap-2"><label className="flex items-center gap-3"><Input type="checkbox" checked={selected.includes(o.id)} onChange={e=>setSelected(e.target.checked?[...selected,o.id]:selected.filter(id=>id!==o.id))}/><Link className="font-semibold underline" href={'/dashboard/platform/orders/'+o.id}>Ticket {o.ticketNumber}</Link></label><span className="flex gap-2"><Status value={o.status}/><Status value={o.paymentStatus}/></span></div><p>{o.customer.firstName} {o.customer.lastName} · {o.customer.phone}</p><p className="text-sm">{count(o.pieceCount,'piece')} · {count(o.bagsIn,'bag')} · Rack {o.rackLabel||'not set'} · Due {o.promisedAt?date(o.promisedAt):'not promised'}</p><p className="text-sm">Total {money(o.totalAmount,o.currencyCode)} · Due {money(o.balanceAmount,o.currencyCode)}{o.onHold?' · ON HOLD':''}</p></article>)}</div>
    {!result.orders.length&&<p>No orders in this list.</p>}
    {selected.length>0&&<section className="grid gap-4 rounded border p-4 sm:grid-cols-2"><ActionForm label="Mark selected ready" op="markReady" vars={{orderIds:selected}} toVars={f=>({rackLabel:String(f.get('rack')||''),bagsOut:Number(f.get('bags'))||0,hangingCount:Number(f.get('hanging'))||0})}><Field label="Rack"><Input className={inputClass} name="rack" required/></Field><Field label="Bags out"><Input className={inputClass} type="number" min="0" name="bags" defaultValue="1"/></Field><Field label="Hanging pieces"><Input className={inputClass} type="number" min="0" name="hanging" defaultValue="0"/></Field></ActionForm><ActionForm label="Rack selected" op="setRack" vars={{orderIds:selected}} toVars={f=>({rackLabel:String(f.get('rack'))})}><Field label="Rack label"><Input className={inputClass} name="rack" required/></Field></ActionForm></section>}
    <div className="flex gap-3">{result.skip>0&&<Link className="underline" href={href({skip:String(Math.max(0,result.skip-result.take))})}>Previous</Link>}{result.skip+result.take<result.total&&<Link className="underline" href={href({skip:String(result.skip+result.take)})}>Next</Link>}</div>
  </>
}
