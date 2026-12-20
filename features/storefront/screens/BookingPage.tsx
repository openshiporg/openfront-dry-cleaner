'use client'
import { SmsAgreement } from '../components/Consent'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { command, type Booking, type Profile } from '../lib/api'
import { Notice, Page, useStore } from '../components/Shell'
import { ActionForm, AddressFields, Field, SlotPicker, addressFrom } from '../components/Forms'
// ActionForm clears its retry key only when the action resolves. An incomplete
// receipt must not turn a retry into a second pickup request.
function pickupReceipt(booking: Booking | null | undefined): Booking {
  if (!booking || typeof booking.orderId !== 'string' || !booking.orderId.trim() ||
      typeof booking.ticketNumber !== 'string' || !booking.ticketNumber.trim() ||
      typeof booking.publicToken !== 'string' || !/^[A-Za-z0-9_-]{20,200}$/.test(booking.publicToken) ||
      booking.trackPath !== `/track/${booking.publicToken}`) {
    throw new Error('We could not confirm your pickup. Retry this form with the same details or contact the shop before booking again.')
  }
  return booking
}

export function BookingPage() {
 const store=useStore();const [profile,setProfile]=useState<Profile|null>(null);const [result,setResult]=useState<Booking|null>(null)
 useEffect(()=>{command<Profile>('myProfile').then(setProfile).catch(()=>{})},[])
 if(result)return <Page title="Your pickup is booked"><Notice>Ticket #{result.ticketNumber}. Keep this link to follow your order and pay when your total is confirmed.</Notice><Link className="sf-primary" href={result.trackPath}>Track ticket #{result.ticketNumber}</Link><p style={{marginTop:20}}><a className="sf-link" href={result.trackPath}>{typeof window!=='undefined'?window.location.origin:''}{result.trackPath}</a></p></Page>
 return <Page title="Pickup & delivery" intro="Check your postal code, choose a collection window, and tell us where to find your bag. No account is needed.">{store && !store.deliveryEnabled ? <Notice>{store.phone?<>To arrange a pickup, please call us on <a className="sf-link" href={`tel:${store.phone}`}>{store.phone}</a> or visit us at the counter.</>:<>To arrange a pickup, please visit us at the counter.</>} <Link href="/contact" className="sf-link">Locations & hours</Link></Notice> : <div className="sf-panel"><ActionForm label="Book pickup" onDone={r=>setResult(r as Booking)} action={async(f,key)=>{const [date,slotId]=String(f.get('window')||'').split('|');const input={address:addressFrom(f),slotId,date,bagCount:Number(f.get('bagCount')||1),customerNote:String(f.get('customerNote')||''),servicesRequested:f.getAll('services'),idempotencyKey:key,...(!profile?{smsConsent:f.has('smsConsent'),...Object.fromEntries(['firstName','lastName','phone','email'].map(k=>[k,String(f.get(k)||'')]))}:{})};return pickupReceipt(await command<Booking>(profile?'requestPickup':'startGuestPickup',`$input:${profile?'MyPickupInput':'GuestPickupInput'}!`,'input:$input',{input},true))}}><SlotPicker/><h2>Collection address</h2><AddressFields/>{!profile && <><h2>Your details</h2><div className="sf-row"><Field name="firstName" label="First name" required/><Field name="lastName" label="Last name"/></div><Field name="phone" label="Mobile number" type="tel" required/><Field name="email" label="Email" type="email"/><SmsAgreement/></>}<fieldset><legend>Services requested</legend>{store?.services.map(s=><label key={s.slug}><input type="checkbox" name="services" value={s.slug}/>{s.name}</label>)}</fieldset><Field name="bagCount" label="Number of bags" type="number" value={1}/><Field name="customerNote" label="Anything we should know?"/><p className="sf-muted">Your items are checked and priced after collection. You can follow your ticket and pay securely from your tracking link.</p></ActionForm></div>}</Page>
}
export function LockerPage() {
 const [sites,setSites]=useState<{id:string;name:string;address1:string;instructions:string}[]>([]);const [error,setError]=useState('');const [result,setResult]=useState<Booking|null>(null)
 useEffect(()=>{command<{sites:typeof sites}>('publicLockerSites').then(r=>setSites(r.sites)).catch(e=>setError(e.message))},[])
 return <Page title="Locker drop-off" intro="Sign in before leaving your bag so we can link it to your account.">{error&&<Notice error>{error}</Notice>}{result?<Link className="sf-primary" href={result.trackPath}>Track ticket #{result.ticketNumber}</Link>:sites.length?<ActionForm label="Register my bag" onDone={r=>setResult(r as Booking)} action={(f,key)=>command('placeLockerOrder','$lockerSiteId:ID!,$lockerNumber:String,$bagCount:Int,$customerNote:String,$idempotencyKey:String!','lockerSiteId:$lockerSiteId,lockerNumber:$lockerNumber,bagCount:$bagCount,customerNote:$customerNote,idempotencyKey:$idempotencyKey',{lockerSiteId:f.get('lockerSiteId'),lockerNumber:f.get('lockerNumber'),bagCount:Number(f.get('bagCount')||1),customerNote:f.get('customerNote'),idempotencyKey:key},true)}><label>Locker site<select name="lockerSiteId">{sites.map(s=><option key={s.id} value={s.id}>{s.name} · {s.address1}</option>)}</select></label>{sites.map(s=><p key={s.id} className="sf-muted">{s.name}: {s.instructions}</p>)}<Field name="lockerNumber" label="Locker number" required/><Field name="bagCount" label="Bags" type="number" value={1}/><Field name="customerNote" label="Notes"/></ActionForm>:<Notice>No locker sites are available.</Notice>}<div className="sf-links"><Link className="sf-link" href="/account/signin">Sign in</Link></div></Page>
}
