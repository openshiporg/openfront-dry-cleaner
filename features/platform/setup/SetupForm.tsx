'use client'
import { Textarea } from '@/components/ui/textarea'
import { Input, Choice } from '../lib/ui'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { runOperation } from '../lib/request'
import { Btn, Field, inputClass, Notice } from '../lib/ui'

export function SetupForm({ catalog }: { catalog: any }) {
  const router = useRouter()
  const [step, setStep] = useState(0)
  const [sections, setSections] = useState<any[]>(catalog.sections)
  const [services, setServices] = useState<string[]>(catalog.sections.map((s: any) => s.kind))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const titles = ['Business and location', 'Services and prices', 'Sales tax', 'Turnaround and tracking', 'Pickup and delivery', 'Payments', 'Policies']
  return <form className="grid max-w-3xl gap-4" onSubmit={async e => {
    e.preventDefault()
    if (step < 6) { setStep(step + 1); return }
    const f = new FormData(e.currentTarget)
    setPending(true); setError('')
    const text = (key: string) => String(f.get(key) || '')
    const r = await runOperation('runOnboarding', { input: {
      business: { name: text('name'), phone: text('phone'), email: text('email'), timezone: text('timezone'), currencyCode: text('currency'), countryCode: text('country'), weightUnit: text('weightUnit') },
      location: { name: text('location'), code: text('code'), address1: text('address'), city: text('city'), region: text('region'), postalCode: text('postal') },
      services, catalog: sections.filter(s => services.includes(s.kind)).map(s => ({kind:s.kind, name:s.name, products:s.products.map((p:any) => ({name:p.name, price:p.price}))})),
      tax: { rateBps: Math.round(Number(text('tax')) * 100), name: text('taxName') },
      turnaround: { standardDays: Number(text('days')), cutoffTime:text('cutoff'), expressHours:Number(text('express')), trackingLevel:text('tracking') },
      ...(text('postalCodes').trim() ? { delivery: { postalCodes:text('postalCodes').split(/[\s,]+/).filter(Boolean), weekdays: f.getAll('weekdays').map(Number), windowStart:text('windowStart'), windowEnd:text('windowEnd') } } : {}),
    } })
    setPending(false)
    if (!r.success) { setError(r.error || 'Could not save setup.'); return }
    router.push('/dashboard/platform/setup'); router.refresh()
  }}>
    <p className="text-sm text-muted-foreground">Step {step + 1} of 7 · {titles[step]}</p>
    <fieldset hidden={step !== 0} className="grid gap-3 sm:grid-cols-2">
      <Field label="Business name"><Input className={inputClass} name="name" required /></Field>
      <Field label="Location name"><Input className={inputClass} name="location" /></Field>
      <Field label="Location code (2–4 letters)"><Input className={inputClass} name="code" pattern="[A-Za-z]{2,4}" defaultValue="DC" /></Field>
      <Field label="Phone"><Input className={inputClass} name="phone" type="tel" /></Field>
      <Field label="Email"><Input className={inputClass} name="email" type="email" /></Field>
      <Field label="Street"><Input className={inputClass} name="address" /></Field>
      <Field label="City"><Input className={inputClass} name="city" /></Field>
      <Field label="State / region"><Input className={inputClass} name="region" /></Field>
      <Field label="Postal code"><Input className={inputClass} name="postal" /></Field>
      <Field label="Timezone"><Input className={inputClass} name="timezone" defaultValue={Intl.DateTimeFormat().resolvedOptions().timeZone} /></Field>
      <Field label="Currency"><Input className={inputClass} name="currency" defaultValue="USD" maxLength={3} /></Field>
      <Field label="Country"><Input className={inputClass} name="country" defaultValue="US" maxLength={2} /></Field>
      <Field label="Weight unit"><Choice className={inputClass} name="weightUnit"><option value="lb">Pounds</option><option value="kg">Kilograms</option></Choice></Field>
    </fieldset>
    <fieldset hidden={step !== 1} className="grid gap-4"><Notice>{catalog.note}</Notice>{sections.map((s, si) => <section className="grid gap-2 rounded border p-3" key={s.kind}>
      <label className="flex gap-2"><Input type="checkbox" checked={services.includes(s.kind)} onChange={e => setServices(e.target.checked ? [...services,s.kind] : services.filter(x => x !== s.kind))} />{s.name}</label>
      {services.includes(s.kind) && s.products.map((p:any, pi:number) => <Field key={p.name} label={p.name + (p.pricingKind === 'weight' ? ' · per weight unit' : '')}><Input aria-label={p.name + ' price'} className={inputClass} type="number" min="0" step="0.01" value={p.price / 100} onChange={e => setSections(sections.map((x,i) => i !== si ? x : {...x, products:x.products.map((y:any,j:number) => j !== pi ? y : {...y, price:Math.round(Number(e.target.value)*100)})}))} /></Field>)}
    </section>)}</fieldset>
    <fieldset hidden={step !== 2} className="grid gap-3"><Notice>Taxability of cleaning, laundry and alterations differs by state. Enter the rate your business charges.</Notice><Field label="Sales tax rate (%)"><Input className={inputClass} name="tax" type="number" min="0" max="50" step="0.01" defaultValue="0" /></Field><Field label="Tax name"><Input className={inputClass} name="taxName" defaultValue="Sales tax" /></Field></fieldset>
    <fieldset hidden={step !== 3} className="grid gap-3"><Field label="Standard turnaround (days)"><Input className={inputClass} name="days" type="number" min="0" max="30" defaultValue="3" /></Field><Field label="Daily cutoff"><Input className={inputClass} name="cutoff" type="time" defaultValue="10:00" /></Field><Field label="Express turnaround (hours)"><Input className={inputClass} name="express" type="number" min="1" defaultValue="24" /></Field><Field label="Tracking"><Choice className={inputClass} name="tracking"><option value="order">By order</option><option value="garment">By garment</option></Choice></Field></fieldset>
    <fieldset hidden={step !== 4} className="grid gap-3"><p className="text-sm">Leave postal codes empty to continue without delivery.</p><Field label="Delivery postal codes"><Textarea className={inputClass} name="postalCodes" /></Field><div className="flex flex-wrap gap-3">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d,i) => <label key={d}><Input name="weekdays" type="checkbox" value={i} defaultChecked={i>0 && i<6} /> {d}</label>)}</div><Field label="Window start"><Input className={inputClass} type="time" name="windowStart" defaultValue="17:00" /></Field><Field label="Window end"><Input className={inputClass} type="time" name="windowEnd" defaultValue="20:00" /></Field></fieldset>
    <fieldset hidden={step !== 5}><Notice>Start taking cash, checks and payments from your own card terminal. These are recorded against the real ticket. Online card payments can be connected separately.</Notice></fieldset>
    <fieldset hidden={step !== 6} className="grid gap-3"><Notice>When you finish, setup writes starting wording for your terms of service, privacy policy, claims rules, the notice about uncollected garments, and the words next to the text message and automatic charge checkboxes, using the details you entered. You then read and edit them on the next page. Customers are never signed up for texts or automatic charges by this wording: they tick the box themselves.</Notice><p className="text-sm">Garments nobody collects cannot be given away or thrown out until a manager confirms your rules for them in Policies.</p></fieldset>
    {error && <p role="alert">{error}</p>}
    <div className="flex gap-2">{step > 0 && <Btn disabled={pending} onClick={() => setStep(step-1)}>Back</Btn>}<Btn type="submit" disabled={pending || !services.length}>{pending ? 'Saving…' : step === 6 ? 'Finish setup' : 'Continue'}</Btn></div>
  </form>
}
