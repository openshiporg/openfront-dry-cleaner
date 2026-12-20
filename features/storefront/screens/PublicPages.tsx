'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import Image from 'next/image'
import { Truck, ArrowRight } from 'lucide-react'
import { Hanger, ServiceIcon } from '../components/Icons'
import { command, money } from '../lib/api'
import { Notice, Page, ServiceStrip, useStore } from '../components/Shell'
export function HomePage() {
  const s = useStore()
  return <><section className={s?.heroImageUrl?'sf-hero sf-hero-photo':'sf-hero'}>{s?.heroImageUrl&&<Image className="sf-hero-img" src={s.heroImageUrl} alt={s.name} width={1600} height={900} unoptimized priority/>}<div className="sf-hero-copy"><p className="sf-eyebrow">{s?.tagline || 'Care for the clothes you wear'}</p><h1>{s?.heroHeadline || s?.name || 'A fresh start for your wardrobe.'}</h1><p className="sf-intro">{s?.heroSubhead || 'Arrange your garment care, follow your order, and pay securely in one place.'}</p><div className="sf-links"><Link className="sf-primary" href={s?.deliveryEnabled ? '/pickup' : '/services'}><Truck size={22}/>{s?.deliveryEnabled ? 'Schedule pickup & delivery' : 'Explore our services'}</Link><Link className="sf-secondary" href="/contact">Visit our location <ArrowRight size={18}/></Link></div></div>{s?.heroImageUrl?null:<div className="sf-hero-art" aria-hidden><Hanger/><span>{s?.name || 'Garment care'}</span><small>{s?.tagline || 'Your wardrobe, cared for'}</small></div>}</section><ServiceStrip/><section className="sf-services"><h2>Our Services</h2>{s?.servicesBlurb && <p>{s.servicesBlurb}</p>}<div className="sf-grid">{s?.services.map(v => <Link key={v.slug} className="sf-service" href={`/services#${v.slug}`}><ServiceIcon kind={v.kind}/>{v.name}</Link>)}</div></section>{s?.deliveryEnabled && <section className="sf-how"><h2>How Pickup & Delivery Works</h2><ol><li>Schedule a pickup<small>Choose an available window.</small></li><li>We care for your clothes<small>Follow progress on your ticket.</small></li><li>Arrange your return<small>See your delivery details online.</small></li></ol><Link className="sf-primary" href="/pickup">Get started <ArrowRight size={18}/></Link></section>}</>
}
type Prices = { shown: boolean; currencyCode: string; pricesIncludeTax: boolean; sections: { name: string; slug: string; items: { productId: string; name: string; priceAmount: number; expressPriceAmount: number | null; pricingKind: string }[] }[]; upcharges: { name: string; kind: string; amount: number; percentBps: number }[]; delivery?: { feeAmount: number; freeOverAmount: number }; minimums?: Record<string, number> }
export function ServicesPage() {
  const s=useStore(); const [prices,setPrices]=useState<Prices|null>(null); const [error,setError]=useState('')
  useEffect(()=>{command<Prices>('publicPriceList').then(setPrices).catch(e=>setError(e.message))},[])
  return <Page title="Services & prices" intro={s?.servicesBlurb}>{error && <Notice error>{error}</Notice>}{!prices && !error && <Notice>Loading the current price list…</Notice>}{prices?.shown ? <>{prices.sections.map(section=><section id={section.slug} key={section.slug} className="sf-panel"><h2>{section.name}</h2><table className="sf-table"><thead><tr><th>Garment / service</th><th>Price</th></tr></thead><tbody>{section.items.map(item=><tr key={item.productId}><td>{item.name}<small className="sf-muted" style={{display:'block'}}>{item.pricingKind.replaceAll('_',' ')}</small></td><td>{money(item.priceAmount,prices.currencyCode)}{item.expressPriceAmount != null && <small style={{display:'block'}}>Express {money(item.expressPriceAmount,prices.currencyCode)}</small>}</td></tr>)}</tbody></table></section>)}<p className="sf-muted">{prices.pricesIncludeTax ? 'Prices include tax.' : 'Tax is added where applicable.'} Your final total is confirmed after your items are checked in.</p>{prices.upcharges.length>0 && <section className="sf-panel"><h2>Additional care</h2>{prices.upcharges.map(u=><p key={u.name}>{u.name}: {u.kind==='percent'?`${u.percentBps/100}%`:money(u.amount,prices.currencyCode)}</p>)}</section>}{prices.delivery && s?.deliveryEnabled && <p>Delivery fee {money(prices.delivery.feeAmount,prices.currencyCode)}{prices.delivery.freeOverAmount>0 ? `, free over ${money(prices.delivery.freeOverAmount,prices.currencyCode)}` : ''}.</p>}{prices.minimums && <div>{Object.entries(prices.minimums).filter(([,v])=>v>0).map(([k,v])=><p key={k} className="sf-muted">{k.replace('Amount','')} minimum: {money(v,prices.currencyCode)}</p>)}</div>}</> : prices && <><Notice>Contact us for pricing for your garments.</Notice><div className="sf-grid">{s?.services.map(v=><section className="sf-service" key={v.slug}><ServiceIcon kind={v.kind}/>{v.name}</section>)}</div></>}<div className="sf-links"><Link className="sf-primary" href={s?.deliveryEnabled?'/pickup':'/contact'}>{s?.deliveryEnabled?'Book a pickup':'Contact us'}</Link></div></Page>
}
function Hours({ value }: { value: unknown }) { if(!value) return null; return <div className="sf-hours">{typeof value==='string'?value:JSON.stringify(value,null,2)}</div> }
export function ContactPage({ about=false }: { about?: boolean }) { const s=useStore(); return <Page title={about?'About us':'Locations & contact'} intro={about?s?.tagline:'Visit the counter or get in touch about your garments.'}>{about && s?.servicesBlurb && <p>{s.servicesBlurb}</p>}{s?.phone && <p><a className="sf-link" href={`tel:${s.phone}`}>{s.phone}</a></p>}{s?.email && <p><a className="sf-link" href={`mailto:${s.email}`}>{s.email}</a></p>}<Hours value={s?.hours}/>{s?.locations.map(l => {
    const address = [l.address1, l.address2, l.city, l.region, l.postalCode]
      .map(part => part?.trim()).filter(Boolean).join(', ')
    return (
      <section key={l.id} className="sf-panel">
        <h2>{l.name}</h2>
        {address && <address style={{fontStyle:'normal'}}>{address}</address>}
        {l.phone && <p><a href={`tel:${l.phone}`}>{l.phone}</a></p>}
        <Hours value={l.hours}/>
        {address && <a className="sf-link" target="_blank" rel="noreferrer" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`}>Get directions</a>}
      </section>
    )
  })}{about && s?.termsText && <section className="sf-panel"><h2>Terms of service</h2><p style={{whiteSpace:'pre-wrap'}}>{s.termsText}</p></section>}</Page> }
