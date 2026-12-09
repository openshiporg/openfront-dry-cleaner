'use client'
import { Textarea } from '@/components/ui/textarea'
import { Input, Choice } from '../lib/ui'
import Link from 'next/link'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ShoppingBag, Plus } from 'lucide-react'
import { useFormat, count } from '../lib/ui'
import { useEffect, useRef, useState } from 'react'
import { CustomerPicker } from '../customers/CustomerPicker'
import { runOperation } from '../lib/request'
import { Btn, Field, inputClass, Notice, Section } from '../lib/ui'

export function Pos({ status, initialCatalog, detailOrder, amendOrder }: { status:any; initialCatalog:any; detailOrder?:any; amendOrder?:any }) {
  const {money,date}=useFormat()
  const existing = detailOrder || amendOrder
  const [customer,setCustomer]=useState<any>(existing?.customer || null)
  const [catalog,setCatalog]=useState(initialCatalog)
  const [section,setSection]=useState(initialCatalog.sections[0]?.id || '')
  const [lines,setLines]=useState<any[]>([])
  const [quick,setQuick]=useState(false)
  const [bags,setBags]=useState(1)
  const [express,setExpress]=useState(false)
  const [location,setLocation]=useState(existing?.intakeLocation?.id || status.defaultLocationId)
  const [list,setList]=useState('')
  const [promo,setPromo]=useState('')
  const [promised,setPromised]=useState('')
  const [note,setNote]=useState('')
  const [staffNote,setStaffNote]=useState('')
  const [quote,setQuote]=useState<any>(null)
  const [quotedDraft,setQuotedDraft]=useState('')
  const [quoteError,setQuoteError]=useState('')
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const [created,setCreated]=useState<any>(null)
  const [pin,setPin]=useState('')
  const key=useRef<string>('')
  const draft = { customerId:customer?.id, locationId:location, lines, isQuickDrop:quick, bagsIn:bags, isExpress:express, ...(list ? {priceListId:list}:{}), promoCode:promo, ...(promised ? {promisedAt:new Date(promised).toISOString()}:{}), customerNote:note, staffNote }
  const serialized=JSON.stringify(draft)
  useEffect(()=>{let active=true;runOperation('posCatalog',{customerId:customer?.id,...(list?{priceListId:list}:{})}).then(r=>{if(active&&r.success)setCatalog(r.data)});return()=>{active=false}},[customer?.id,list])
  useEffect(()=>{
    let active=true
    const timer=setTimeout(async()=>{const r=await runOperation('priceQuote',{input:JSON.parse(serialized)});if(!active)return;if(r.success){setQuote(r.data);setQuotedDraft(serialized);setQuoteError('')}else{setQuote(null);setQuoteError(r.error||'Could not price this order.')}},450)
    return()=>{active=false;clearTimeout(timer)}
  },[serialized])
  const update=(i:number,patch:any)=>setLines(lines.map((l,j)=>j===i?{...l,...patch}:l))
  const product=(id:string)=>catalog.sections.flatMap((s:any)=>s.products).find((p:any)=>p.id===id)
  async function save(){
    if(quotedDraft!==serialized)return
    setPending(true);setError('')
    if(!key.current)key.current=crypto.randomUUID()
    let token:string|undefined
    if(pin){const a=await runOperation('approveWithPin',{pin,action:'price_override',...(existing?{subjectId:existing.id}:{}),amount:quote?.approvalNeeded?.reduce((n:number,a:any)=>n+a.amount,0),reason:'Counter price approval'});setPin('');if(!a.success){setError(a.error||'Approval failed.');setPending(false);return}token=a.data.approvalToken}
    const r=detailOrder ? await runOperation('detailOrder',{orderId:existing.id,lines,promisedAt:draft.promisedAt,staffNote,approvalToken:token}) : amendOrder ? await runOperation('amendOrder',{input:{orderId:existing.id,addLines:lines,reason:staffNote,approvalToken:token}}) : await runOperation('createCounterOrder',{input:{...draft,idempotencyKey:key.current,approvalToken:token}})
    setPending(false)
    if(!r.success){setError(r.error||'Could not save order.');return}
    setCreated(r.data)
  }
  if(created)return <Section title={`Ticket ${created.ticketNumber}`}><p>Order saved · {created.orderId}</p><div className="flex flex-wrap gap-3"><a className="underline" href={created.ticketUrl} target="_blank" rel="noreferrer">Open ticket / print</a><a className="underline" href={created.tagsUrl} target="_blank" rel="noreferrer">Open tags / print</a><Link className="underline" href={'/dashboard/platform/orders/'+created.orderId}>Open order</Link><Link className="underline" href={'/dashboard/platform/checkout?customerId='+customer.id+'&orderId='+created.orderId}>Take payment now</Link></div><Btn onClick={()=>{setCreated(null);setLines([]);setQuote(null);key.current=''}}>Next order</Btn></Section>
  return <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
    <div className="grid min-w-0 gap-4">
      <Section title="Customer">{existing ? <Notice>{customer.firstName} {customer.lastName}{customer.alertNote&&<p>{customer.alertNote}</p>}<pre className="whitespace-pre-wrap text-xs">{JSON.stringify(existing.preferencesSnapshot || customer.preferences,null,2)}</pre></Notice> : <CustomerPicker selected={customer} onSelect={setCustomer}/>}</Section>
      <Section title="Items">
        {!existing&&<label className="flex gap-2"><Input type="checkbox" checked={quick} onChange={e=>setQuick(e.target.checked)}/>Quick drop · itemise later</label>}
        {quick ? <Field label="Bags received"><Input className={inputClass} type="number" min="1" value={bags} onChange={e=>setBags(Number(e.target.value))}/></Field> : <>
          <Tabs value={section} onValueChange={setSection}><TabsList aria-label="Services" className="h-auto w-full flex-wrap justify-start gap-1 p-1">{catalog.sections.map((s:any)=><TabsTrigger key={s.id} value={s.id} className="min-h-10">{s.name}</TabsTrigger>)}</TabsList></Tabs>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{catalog.sections.find((s:any)=>s.id===section)?.products.map((p:any)=><Btn key={p.id} className="group h-auto min-h-24 flex-col items-start justify-between gap-3 rounded-xl p-4 text-left" onClick={()=>setLines([...lines,{productId:p.id,quantity:1,...(p.pricingKind==='weight'?{weightGrams:0}:{}),...(p.pricingKind==='quoted'?{unitPrice:0,overrideReason:'Quoted price'}:{})}])}><span className="flex w-full items-start justify-between gap-2 font-medium">{p.name}<Plus className="size-4 shrink-0 text-muted-foreground"/></span><span className="text-sm font-semibold tabular-nums">{p.price===null?'Quoted price':money(p.price,status.currencyCode)}{p.pricingKind==='weight'?` / ${status.weightUnit}`:''}</span></Btn>)}</div>
          <div className="flex flex-wrap gap-2"><Btn onClick={()=>setLines([...lines,{name:'',kind:'piece',quantity:1,unitPrice:0,overrideReason:'Custom item'}])}>Add custom item</Btn><Btn onClick={()=>setLines([...lines,{name:'Alteration',kind:'alteration',quantity:1,tasks:[{name:'',detail:'',priceAmount:0}]}])}>Add alteration task</Btn></div>
          {lines.map((l,i)=>{const p=product(l.productId);return <div className="grid gap-3 rounded border p-3" key={i}>
            <div className="flex items-center justify-between gap-2"><b>{p?.name||'Custom item'}</b><Btn aria-label={'Remove '+(p?.name||'custom item')} onClick={()=>setLines(lines.filter((_,j)=>j!==i))}>Remove</Btn></div>
            {!p&&<Field label="Item name"><Input className={inputClass} value={l.name} onChange={e=>update(i,{name:e.target.value})}/></Field>}
            <div className="grid grid-cols-2 gap-3"><Field label={p?.pricingKind==='weight'?'Bags':'Quantity'}><Input className={inputClass} type="number" min="1" value={l.quantity} onChange={e=>update(i,{quantity:Number(e.target.value)})}/></Field>
            {p?.pricingKind==='weight'&&<Field label={`Weight (${status.weightUnit})`}><Input className={inputClass} type="number" min="0" step="0.01" value={Math.round((l.weightGrams/(status.weightUnit==='kg'?1000:453.59237))*100)/100} onChange={e=>update(i,{weightGrams:Math.round(Number(e.target.value)*(status.weightUnit==='kg'?1000:453.59237))})}/></Field>}
            {(p?.pricingKind==='quoted'||(!p&&!l.tasks))&&<Field label="Price"><Input className={inputClass} type="number" min="0" step="0.01" value={(l.unitPrice||0)/100} onChange={e=>update(i,{unitPrice:Math.round(Number(e.target.value)*100)})}/></Field>}</div>
            {l.tasks?.map((task:any,ti:number)=><div key={ti} className="grid gap-2"><Field label="Alteration task"><Input className={inputClass} value={task.name} onChange={e=>update(i,{tasks:l.tasks.map((t:any,j:number)=>j===ti?{...t,name:e.target.value}:t)})}/></Field><Field label="Task price"><Input className={inputClass} type="number" min="0" step="0.01" value={task.priceAmount/100} onChange={e=>update(i,{tasks:l.tasks.map((t:any,j:number)=>j===ti?{...t,priceAmount:Math.round(Number(e.target.value)*100)}:t)})}/></Field></div>)}
            <Field label="Colour, stain, damage, brand and notes"><Textarea className={inputClass} value={l.notes||''} onChange={e=>update(i,{notes:e.target.value})}/></Field>
            <div className="flex flex-wrap gap-3">{catalog.upcharges.filter((u:any)=>(!u.productIds.length||u.productIds.includes(l.productId))&&(!u.sectionIds.length||u.sectionIds.includes(catalog.sections.find((s:any)=>s.products.some((p:any)=>p.id===l.productId))?.id))).map((u:any)=><label className="text-sm" key={u.id}><Input type="checkbox" checked={(l.upchargeIds||[]).includes(u.id)} onChange={e=>update(i,{upchargeIds:e.target.checked?[...(l.upchargeIds||[]),u.id]:(l.upchargeIds||[]).filter((x:string)=>x!==u.id)})}/> {u.name}</label>)}</div>
            {p?.requiresReleaseForm&&<Notice>{p.requiresReleaseForm.text}<Field label="Release accepted by"><Input className={inputClass} value={l.releaseAcceptedBy||''} onChange={e=>update(i,{releaseAcceptedBy:e.target.value})}/></Field></Notice>}
          </div>})}
        </>}
      </Section>
    </div>
    <div className="grid content-start gap-4 xl:sticky xl:top-20 xl:self-start"><Section title={amendOrder?'Add items to ticket':'Ticket'}>
      {!existing&&<><Field label="Location"><Choice className={inputClass} value={location||''} onChange={e=>setLocation(e.target.value)}>{status.locations.map((l:any)=><option value={l.id} key={l.id}>{l.name}</option>)}</Choice></Field><Field label="Price list"><Choice className={inputClass} value={list} onChange={e=>setList(e.target.value)}><option value="">Customer / standard price list</option>{catalog.priceLists.map((l:any)=><option key={l.id} value={l.id}>{l.name}</option>)}</Choice></Field><label><Input type="checkbox" checked={express} onChange={e=>setExpress(e.target.checked)}/> Express</label><Field label="Promo code"><Input className={inputClass} value={promo} onChange={e=>setPromo(e.target.value)}/></Field></>}
      {!amendOrder&&<><Field label="Ready by (leave blank for calculated date)"><Input className={inputClass} type="datetime-local" value={promised} onChange={e=>setPromised(e.target.value)}/></Field>
      <Field label="Customer note"><Textarea className={inputClass} value={note} onChange={e=>setNote(e.target.value)}/></Field></>}<Field label={amendOrder?'Reason for amendment':'Staff note'}><Textarea className={inputClass} value={staffNote} onChange={e=>setStaffNote(e.target.value)}/></Field>
      {quote?<><p className="text-sm">{count(quote.pieceCount,'piece')} · Ready {date(quote.promisedAt)}</p>{quote.lines.map((l:any,i:number)=><p className="flex justify-between text-sm" key={i}><span>{l.name} × {l.quantity}</span><span>{money(l.totalAmount,status.currencyCode)}</span></p>)}<p className="text-sm">Tax {money(quote.taxAmount,status.currencyCode)}</p><p className="border-t pt-4 text-3xl font-semibold tracking-tight tabular-nums">{quick?'Price after detailing':money(quote.totalAmount,status.currencyCode)}</p>{quote.approvalNeeded?.length>0&&<Field label="Manager PIN for price approval"><Input className={inputClass} type="password" inputMode="numeric" autoComplete="off" value={pin} onChange={e=>setPin(e.target.value)}/></Field>}</>:<p role="status">{quoteError||'Calculating price…'}</p>}
      <p className="text-sm text-muted-foreground">Pay at pickup. After saving, you can take payment now.</p>
      <Btn primary size="lg" className="h-14 w-full text-base" disabled={pending||!customer||!quote||quotedDraft!==serialized||(!quick&&!lines.length)} onClick={save}><ShoppingBag className="size-5"/>{pending?'Saving…':detailOrder?'Finish detailing':amendOrder?'Save added items':'Create order'}</Btn>
      {error&&<p role="alert">{error}</p>}
    </Section></div>
  </div>
}
