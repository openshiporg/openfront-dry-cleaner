'use client'
import { Choice, Input } from '../lib/ui'
import Link from 'next/link'
import { useState } from 'react'
import { ActionForm } from '../lib/ActionForm'
import { Btn, Field, inputClass, label } from '../lib/ui'
import { CustomerPicker } from '../customers/CustomerPicker'
// The codes setOrderHold accepts. 'other' is first because the server also uses it when no code is given.
const HOLD_REASONS=['other','awaiting_customer','awaiting_approval','awaiting_release_form','awaiting_outsourced']
export function OrderControls({data}:{data:any}) {
  const {order:o,actions:a}=data
  const [show,setShow]=useState('')
  const [customer,setCustomer]=useState<any>(null)
  const [printUrl,setPrintUrl]=useState('')
  const reason=<Field label="Reason"><Input className={inputClass} name="reason" required/></Field>
  return <section className="grid gap-3 rounded-lg border p-4"><div className="flex flex-wrap gap-2">
    {a.detail&&<Link className="rounded border px-3 py-2 text-sm" href={'/dashboard/platform/detail/'+o.id}>Detail order</Link>}
    {a.amend&&<Link className="rounded border px-3 py-2 text-sm" href={'/dashboard/platform/detail/'+o.id+'?amend=1'}>Amend items</Link>}
    {a.takePayment&&<Link className="rounded border px-3 py-2 text-sm" href={'/dashboard/platform/checkout?customerId='+o.customer.id+'&orderId='+o.id}>Take payment</Link>}
    {a.startProcessing&&<ActionForm op="startProcessing" vars={{orderIds:[o.id]}} label="Start processing"/>}
    {a.release&&o.balanceAmount<=0&&<ActionForm op="releaseOrder" vars={{orderIds:[o.id]}} label="Release order"/>}
    {['markReady','setRack','hold','reopen','cancel','reassignCustomer'].filter(k=>a[k]).map(k=><Btn key={k} onClick={()=>setShow(show===k?'':k)}>{({markReady:'Mark ready',setRack:'Set rack',hold:o.onHold?'Remove hold':'Hold',reopen:'Reopen',cancel:'Cancel order',reassignCustomer:'Change customer'} as Record<string,string>)[k]}</Btn>)}
    {a.release&&o.balanceAmount>0&&<Btn onClick={()=>setShow(show==='unpaid'?'':'unpaid')}>Release unpaid (approval)</Btn>}
    {a.reprint&&<><ActionForm op="reprint" vars={{orderId:o.id,what:'ticket'}} label="Open ticket / print" after={d=>setPrintUrl(d.url)}/><ActionForm op="reprint" vars={{orderId:o.id,what:'tags'}} label="Open tags / print" after={d=>setPrintUrl(d.url)}/></>}
  </div>
  {printUrl&&<a className="underline" target="_blank" rel="noreferrer" href={printUrl}>Open print page</a>}
  {show==='markReady'&&<ActionForm op="markReady" vars={{orderIds:[o.id]}} label="Confirm ready" toVars={f=>({rackLabel:String(f.get('rack')),bagsOut:Number(f.get('bags')),hangingCount:Number(f.get('hanging')),confirmedPieceCount:Number(f.get('pieces'))})}><Field label="Rack label"><Input className={inputClass} name="rack" defaultValue={o.rackLabel} required/></Field><Field label="Bags out"><Input className={inputClass} name="bags" type="number" min="0" defaultValue="1"/></Field><Field label="Hanging pieces"><Input className={inputClass} name="hanging" type="number" min="0" defaultValue={o.pieceCount}/></Field><Field label="Confirmed piece count"><Input className={inputClass} name="pieces" type="number" min="0" defaultValue={o.pieceCount}/></Field></ActionForm>}
  {show==='setRack'&&<ActionForm op="setRack" vars={{orderIds:[o.id]}} label="Save rack" toVars={f=>({rackLabel:String(f.get('rack'))})}><Field label="Rack label"><Input className={inputClass} name="rack" required defaultValue={o.rackLabel}/></Field></ActionForm>}
  {show==='hold'&&<ActionForm op="setOrderHold" vars={{orderId:o.id,onHold:!o.onHold}} label={o.onHold?'Remove hold':'Put on hold'} toVars={f=>o.onHold?{note:String(f.get('note'))}:{reason:String(f.get('reason')),note:String(f.get('note'))}}>{!o.onHold&&<Field label="Reason"><Choice className={inputClass} name="reason" defaultValue="other">{HOLD_REASONS.map(code=><option key={code} value={code}>{label(code)}</option>)}</Choice></Field>}<Field key={o.onHold?'lift':'hold'} label={o.onHold?'Reason':'Details'}><Input className={inputClass} name="note" maxLength={200} required={o.onHold}/></Field></ActionForm>}
  {show==='cancel'&&<ActionForm op="cancelOrder" vars={{orderId:o.id}} label="Confirm cancellation" toVars={f=>({reason:String(f.get('reason')),goodsReturned:f.get('returned')==='on'})}>{reason}<label><Input type="checkbox" name="returned"/> Goods returned to customer</label></ActionForm>}
  {show==='reopen'&&<ActionForm op="reopenOrder" vars={{orderId:o.id}} label="Confirm reopen" approval={a.needsManager.reopen?{action:'reopen_order',subjectId:o.id}:undefined} toVars={f=>({reason:String(f.get('reason'))})}>{reason}</ActionForm>}
  {show==='unpaid'&&<ActionForm op="releaseOrder" vars={{orderIds:[o.id],releaseUnpaid:true}} label="Confirm unpaid release" approval={a.needsManager.releaseUnpaid?{action:'release_unpaid',subjectId:o.id,amount:o.balanceAmount}:undefined} toVars={f=>({overrideReason:String(f.get('reason'))})}>{reason}</ActionForm>}
  {show==='reassignCustomer'&&<><CustomerPicker selected={customer} onSelect={setCustomer}/>{customer&&<ActionForm op="reassignOrderCustomer" vars={{orderId:o.id,customerId:customer.id}} label="Confirm customer change" approval={a.needsManager.reassignCustomer?{action:'reassign_customer',subjectId:o.id}:undefined} toVars={f=>({reason:String(f.get('reason'))})}>{reason}</ActionForm>}</>}
  </section>
}
