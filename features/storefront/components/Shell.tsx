'use client'
import Link from 'next/link'
import { createContext, useContext, useEffect, useState } from 'react'
import { Menu, Phone, UserRound, Truck, MapPin } from 'lucide-react'
import Image from 'next/image'
import { Hanger } from './Icons'
import { command, type Store } from '../lib/api'
import './storefront.css'
const Context = createContext<Store | null>(null)
export const useStore = () => useContext(Context)
export function Notice({ children, error = false }: { children: React.ReactNode; error?: boolean }) { return <div className={`sf-notice ${error ? 'sf-error' : ''}`} role={error ? 'alert' : 'status'}>{children}</div> }
export function Shell({ children }: { children: React.ReactNode }) {
  const [store, setStore] = useState<Store | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState(false)
  useEffect(() => { command<Store>('publicStore').then(s => { setStore(s); document.title = s.name }).catch(e => setError(e.message)) }, [])
  return <Context.Provider value={store}><div className="sf"><header className="sf-header"><Link href="/" className="sf-brand">{store?.logoUrl?<Image className="sf-logo" src={store.logoUrl} alt={store.name} width={240} height={52} unoptimized priority/>:<><Hanger aria-hidden/><span>{store?.name || 'Garment care'}<small>{store?.tagline}</small></span></>}</Link><nav aria-label="Main navigation" className={open ? 'sf-nav sf-open' : 'sf-nav'} onClick={() => setOpen(false)}><Link href="/">Home</Link><Link href="/services">Services & prices</Link>{store?.deliveryEnabled && <Link href="/pickup">Pickup & delivery</Link>}<Link href="/about">About</Link><Link href="/contact">Contact</Link><Link href="/track">Track an order</Link></nav><div className="sf-header-actions">{store?.phone && <a href={`tel:${store.phone}`} aria-label="Call us"><Phone size={22}/></a>}<Link href="/account" aria-label="Your account" className="sf-account"><UserRound size={20}/><span>Sign in / Account</span></Link><button className="sf-menu" onClick={() => setOpen(!open)} aria-expanded={open} aria-label="Navigation menu"><Menu/></button></div></header>{error && <Notice error>{error}</Notice>}<main>{children}</main><footer className="sf-footer"><div>{store?.logoUrl?<Image className="sf-logo sf-logo-foot" src={store.logoUrl} alt={store.name} width={240} height={56} unoptimized/>:<strong className="sf-serif">{store?.name}</strong>}<p>{store?.tagline}</p></div><div><Link href="/services">Services & prices</Link><Link href="/track">Track your order</Link><Link href="/account">Your account</Link>{store?.lockersEnabled && <Link href="/lockers">Locker drop-off</Link>}</div><div>{store?.phone && <a href={`tel:${store.phone}`}>{store.phone}</a>}{store?.email && <a href={`mailto:${store.email}`}>{store.email}</a>}<Link href="/contact">Locations & hours</Link><Link href={store?.termsUrl || '/terms'}>Terms of service</Link><Link href={store?.privacyPolicyUrl || '/privacy'}>Privacy policy</Link></div></footer></div></Context.Provider>
}
export function Page({ title, intro, children }: { title: string; intro?: string; children: React.ReactNode }) { return <section className="sf-page"><p className="sf-eyebrow">{useStore()?.name}</p><h1>{title}</h1>{intro && <p className="sf-intro">{intro}</p>}{children}</section> }
export function ServiceStrip() { const store = useStore(); const city = store?.locations?.find(l => l.city)?.city; const items = [city && { Icon: MapPin, text: `Serving ${city}` }, store?.deliveryEnabled && { Icon: Truck, text: 'Pickup & delivery' }, store?.phone && { Icon: Phone, text: store.phone }].filter(Boolean) as { Icon: typeof MapPin; text: string }[]; if (!items.length) return null; return <div className="sf-strip">{items.map(({ Icon, text }) => <span key={text}><Icon/>{text}</span>)}</div> }
