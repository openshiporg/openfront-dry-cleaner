'use client'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Notice, useStore } from './Shell'
import { command, type Slots } from '../lib/api'
import { requireSelectedWindow } from '../lib/selected-window'
export function Field({ name, label, type='text', required=false, value }: { name: string; label: string; type?: string; required?: boolean; value?: string | number }) { return <label>{label}<Input name={name} type={type} required={required} defaultValue={value} autoComplete={name==='phone'?'tel':undefined}/></label> }
export function AddressFields() { return <><Field name="address1" label="Street address" required/><Field name="address2" label="Apartment / unit"/><div className="sf-row"><Field name="city" label="City" required/><Field name="region" label="State / region"/></div><Field name="postalCode" label="Postal code" required/><Field name="instructions" label="Collection instructions"/></> }
export const addressFrom = (f: FormData) => Object.fromEntries(['address1','address2','city','region','postalCode','instructions'].map(k=>[k,String(f.get(k)||'')]))
export function ActionForm({ children, label, action, onDone, doneText, hint }: { children?: React.ReactNode; label: string; action: (f: FormData,key: string)=>Promise<unknown>; onDone?: (result: unknown)=>void; doneText?: (result: unknown)=>React.ReactNode; hint?: React.ReactNode }) {
  const [busy,setBusy]=useState(false); const [error,setError]=useState(''); const [done,setDone]=useState(false); const [note,setNote]=useState<React.ReactNode>(null); const key=useRef('')
  return <form className="sf-form" onSubmit={async e=>{ e.preventDefault(); if(busy)return; const f=new FormData(e.currentTarget); if(!key.current)key.current=crypto.randomUUID();setBusy(true);setError('');setDone(false);try{requireSelectedWindow(f);
    const result=await action(f,key.current);setDone(true);setNote(doneText?.(result)??null);key.current='';onDone?.(result)}catch(e){setError(e instanceof Error?e.message:String(e))}finally{setBusy(false)}}}>{children}{error && <Notice error>{error}</Notice>}{done && <Notice>{note ?? 'Saved.'}</Notice>}<Button type="submit" className="sf-primary" disabled={busy}>{busy?'Please wait…':label}</Button>{hint && <p className="sf-muted">{hint}</p>}</form>
}
export function SlotPicker({ postalCode, kind='pickup', orderId, token, onSelect }: { postalCode?: string; kind?: string; orderId?: string; token?: string; onSelect?: (slot: string,date: string)=>void }) {
  const store=useStore(); const reach=store?.phone?<>Please call us on <a className="sf-link" href={`tel:${store.phone}`}>{store.phone}</a> or visit us at the counter.</>:<>Please contact the shop or visit us at the counter.</>
  const postalInput = useRef<HTMLInputElement>(null)
  const [slots,setSlots]=useState<Slots|null>(null); const [error,setError]=useState('');const [busy,setBusy]=useState(false)
  const [choice, setChoice] = useState<{ postal: string; date: string; id: string } | null>(null)
  const [lost, setLost] = useState(false)
  const revision = useRef(0)
  useEffect(() => {
    const form = postalInput.current?.form
    if (!form) return
    const reset = () => {
      revision.current++
      setBusy(false)
      setSlots(null)
      setChoice(null)
      setLost(false)
      setError('')
    }
    form.addEventListener('reset', reset)
    return () => form.removeEventListener('reset', reset)
  }, [])
  function changePostal() {
    revision.current++
    setBusy(false)
    if (choice) setLost(true)
    setChoice(null)
    setSlots(null)
    setError('')
  }
  async function checkTimes() {
    const postal = postalInput.current?.value ?? ''
    const check = ++revision.current
    const current = () => check === revision.current && postalInput.current?.value === postal
    setSlots(null)
    setChoice(null)
    setBusy(true)
    setError('')
    if (choice) setLost(true)
    try {
      const area = await command<{ served: boolean }>('checkServiceArea', '$postalCode:String!', 'postalCode:$postalCode', { postalCode: postal })
      if (!current()) return
      if (!area.served) {
        setSlots({ served: false, days: [] })
        return
      }
      const next = await command<Slots>('availableSlots', '$postalCode:String,$kind:String,$orderId:ID,$token:String',
        'postalCode:$postalCode,kind:$kind,orderId:$orderId,token:$token', { postalCode: postal, kind, orderId, token })
      if (!current()) return
      setSlots(next)
      if (choice && choice.postal === postal && next.served && next.days.some(day =>
        day.date === choice.date && day.slots.some(slot => slot.slotId === choice.id && !slot.full))) {
        setChoice(choice)
        setLost(false)
      }
    } catch (e) {
      if (current()) setError((e as Error).message)
    } finally {
      if (check === revision.current) setBusy(false)
    }
  }
  return <div className="sf-form">
    <label>Postal code<Input name="slotPostalCode" defaultValue={postalCode} ref={postalInput} onChange={changePostal}/></label>
    <Button type="button" variant="outline" disabled={busy} onClick={checkTimes}>{busy ? 'Checking…' : 'Check area & available times'}</Button>
    {error && <Notice error>{error}</Notice>}
    {lost && !busy && <p role="status">Previous selection cleared. Choose an available time.</p>}
    {slots && !slots.served && <Notice>We do not collect from this postal code yet. {reach}</Notice>}
    {slots?.served && !slots.days.some(d => d.slots.some(s => !s.full)) && <Notice>No pickup windows are open in the next two weeks. {reach}</Notice>}
    {slots?.served && slots.days.map(d => <fieldset key={d.date}>
      <legend>{d.date}</legend>
      {d.slots.map(s => <label className="sf-slot" key={s.slotId}>
        <input type="radio" name="window" required value={`${d.date}|${s.slotId}`} disabled={s.full}
          checked={choice?.date === d.date && choice.id === s.slotId}
          onChange={() => {
            setChoice({ postal: postalInput.current?.value ?? '', date: d.date, id: s.slotId })
            setLost(false)
            onSelect?.(s.slotId, d.date)
          }}/>
        {s.startTime} to {s.endTime}{s.full ? ' · Full' : ''}
      </label>)}
    </fieldset>)}
  </div>
}
