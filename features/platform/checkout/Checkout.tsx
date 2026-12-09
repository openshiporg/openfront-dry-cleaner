'use client'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CustomerPicker } from '../customers/CustomerPicker'
import { runOperation } from '../lib/request'
import { Btn, Field, inputClass, label, money, Notice, Section } from '../lib/ui'
export function Checkout({initial,prepay}:{initial?:any;prepay?:any}) {
  const router=useRouter()
  const [data,setData]=useState(initial)
  const [selected,setSelected]=useState<string[]>(prepay?[prepay.id]:(initial?.ready||[]).map((o:any)=>o.id))
  const [tender,setTender]=useState('cash')
  const [amount,setAmount]=useState('')
  const [handed,setHanded]=useState('')
  const [reference,setReference]=useState('')
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const [receipt,setReceipt]=useState<any>(null)
  const [scan,setScan]=useState('')
  const key=useRef('')
  const orders=data?[...data.ready,...(prepay&&!data.ready.some((o:any)=>o.id===prepay.id)?[data.inProgress.find((o:any)=>o.id===prepay.id)||prepay]:[])]:[]
  const chosen=orders.filter((o:any)=>selected.includes(o.id))
  const due=chosen.reduce((n:number,o:any)=>n+(o.postedToAccountAt?0:Math.max(o.balanceAmount,0)),0)
  const currency=data?.currencyCode||'USD'
  useEffect(()=>{setData(initial)},[initial])
  async function pick(c:any){setPending(true);const r=await runOperation('readyOrdersForCustomer',{customerId:c.id});setPending(false);setReceipt(null);key.current='';if(r.success){setData(r.data);setSelected(r.data.ready.map((o:any)=>o.id));setError('')}else setError(r.error||'Could not load ready orders.')}
  async function pay(){
    setPending(true);setError('');if(!key.current)key.current=crypto.randomUUID()
    const r=await runOperation('recordPayment',{orderIds:selected,tender,...(amount?{amount:Math.round(Number(amount)*100)}:{}),...(handed?{tenderedAmount:Math.round(Number(handed)*100)}:{}),reference,idempotencyKey:key.current})
    if(!r.success){setPending(false);setError(r.error||'Payment not recorded. Check the ticket before retrying.');return}
    setReceipt(r.data);key.current='';setHanded('');setAmount('');setReference('')
    const refresh=await runOperation('readyOrdersForCustomer',{customerId:data.customer.id});if(refresh.success)setData(refresh.data)
    setPending(false);router.refresh()
  }
  return <div className="grid min-w-0 gap-4 lg:grid-cols-2"><div className="grid min-w-0 content-start gap-4"><Section title="Find pickup"><CustomerPicker selected={data?.customer} onSelect={pick} allowAdd={false}/><form className="flex gap-2" onSubmit={async e=>{e.preventDefault();const r=await runOperation('orderDetail',{ticketNumber:scan});if(r.success)await pick(r.data.order.customer);else setError(r.error||'Ticket not found.')}}><input className={inputClass} aria-label="Scan or type ticket" placeholder="Scan or type ticket" value={scan} onChange={e=>setScan(e.target.value)}/><Btn type="submit">Find</Btn></form></Section>
  {data&&<Section title="Ready orders">{!orders.length&&<p>No ready orders for this customer.</p>}{orders.map((o:any)=><label key={o.id} className="flex items-start gap-3 rounded border p-3"><input type="checkbox" className="mt-1" checked={selected.includes(o.id)} onChange={e=>{setSelected(e.target.checked?[...selected,o.id]:selected.filter(id=>id!==o.id));setReceipt(null);key.current=''}}/><span className="grid gap-1 text-sm"><Link className="font-semibold underline" href={'/dashboard/platform/orders/'+o.id}>Ticket {o.ticketNumber}</Link><span>Rack {o.rackLabel||'not set'} · {o.pieceCount} pieces · {o.bagsOut||0} bags</span><span>{label(o.status)} · Due {money(o.balanceAmount,currency)}</span></span></label>)}{data.inProgress.length>0&&<p className="text-sm text-muted-foreground">{data.inProgress.length} orders still in progress.</p>}</Section>}</div>
  <div className="grid min-w-0 content-start gap-4">{data&&<Section title="Payment"><p className="text-2xl font-semibold">Due {money(due,currency)}</p><p className="text-sm">{selected.length} tickets selected · Account credit {money(data.customer.creditBalanceAmount,currency)}</p>
    {due>0&&<><Field label="Tender"><select className={inputClass} value={tender} onChange={e=>setTender(e.target.value)}>{['cash','check','card_external','bank_transfer','account_credit'].filter(t=>t==='account_credit'?data.customer.creditBalanceAmount>0:data.acceptedTenders.includes(t)).map(t=><option key={t} value={t}>{t==='card_external'?'Paid on separate card terminal':label(t)}</option>)}</select></Field><Field label="Amount to apply (blank pays balance)"><input className={inputClass} type="number" min="0.01" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></Field>{tender==='cash'&&<><Field label="Cash handed over"><input className={inputClass} type="number" min="0" step="0.01" value={handed} onChange={e=>setHanded(e.target.value)}/></Field><p>Change due {money(Math.max(0,Math.round(Number(handed)*100)-(amount?Math.round(Number(amount)*100):due)),currency)} (before cash rounding)</p></>}<Field label="Reference"><input className={inputClass} value={reference} onChange={e=>setReference(e.target.value)}/></Field><Btn disabled={pending||!selected.length} onClick={pay}>{pending?'Recording…':'Record payment'}</Btn></>}
    {receipt&&<Notice>Payment {receipt.number} · {receipt.paymentId}<p>Change due: {money(receipt.changeDueAmount,currency)}</p><a className="underline" target="_blank" rel="noreferrer" href={'/api/print/receipt/'+receipt.paymentId}>Open receipt / print</a></Notice>}
    {due===0&&chosen.length>0&&chosen.every((o:any)=>['ready','unclaimed'].includes(o.status))&&<Btn disabled={pending} onClick={async()=>{setPending(true);const r=await runOperation('releaseOrder',{orderIds:selected});setPending(false);if(!r.success)setError(r.error||'Could not release.');else{setSelected([]);await pick(data.customer);router.refresh()}}}>Release selected orders</Btn>}
  </Section>}{error&&<p className="rounded border p-3" role="alert">{error}</p>}</div></div>
}
