'use client'
import { Input } from '../lib/ui'
import { useEffect, useState } from 'react'
import { runOperation } from '../lib/request'
import { Btn, Field, inputClass, Notice } from '../lib/ui'
export function CustomerPicker({ selected, onSelect, allowAdd = true }: { selected?: any; onSelect: (customer: any) => void; allowAdd?: boolean }) {
  const [query, setQuery] = useState('')
  const [rows, setRows] = useState<any[]>([])
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  useEffect(() => { let active = true; const timer = setTimeout(async () => { const r = await runOperation('findCustomers', {query}); if (!active) return; if (r.success) {setRows(r.data.customers); setError('')} else setError(r.error || 'Could not search customers.') }, 300); return () => {active=false;clearTimeout(timer)} }, [query])
  return <div className="grid gap-3">
    {selected && <Notice><b>{selected.firstName} {selected.lastName}</b> · {selected.phone}{selected.alertNote && <p className="mt-2 font-semibold">Alert: {selected.alertNote}</p>}</Notice>}
    <Field label="Find customer by name or phone"><Input className={inputClass} value={query} onChange={e=>setQuery(e.target.value)} /></Field>
    <div className="grid max-h-60 gap-2 overflow-y-auto">{rows.map(c=><Btn key={c.id} className="h-auto min-h-14 justify-start text-left" onClick={()=>{onSelect(c);setAdding(false)}}>{c.firstName} {c.lastName} · {c.phone}</Btn>)}</div>
    {allowAdd && <Btn onClick={()=>setAdding(!adding)}>{adding ? 'Close new customer' : 'Add customer'}</Btn>}
    {adding && <form className="grid gap-3 rounded border p-3 sm:grid-cols-2" onSubmit={async e=>{
      e.preventDefault(); const f = new FormData(e.currentTarget); setPending(true);setError('')
      const r=await runOperation('saveCustomer',{input:Object.fromEntries(['firstName','lastName','phone','email'].map(k=>[k,String(f.get(k)||'')]))});setPending(false)
      if(r.success){onSelect(r.data.customer);setAdding(false);setQuery('')}else setError(r.error||'Could not add customer.')
    }}><Field label="First name"><Input className={inputClass} name="firstName" required /></Field><Field label="Last name"><Input className={inputClass} name="lastName" /></Field><Field label="Mobile number"><Input className={inputClass} name="phone" type="tel" required /></Field><Field label="Email"><Input className={inputClass} name="email" type="email" /></Field><Btn type="submit" disabled={pending}>{pending?'Saving…':'Save customer'}</Btn></form>}
    {error&&<p role="alert">{error}</p>}
  </div>
}
