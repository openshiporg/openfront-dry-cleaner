import type { ReactNode, ButtonHTMLAttributes } from 'react'
export const inputClass = 'w-full min-w-0 rounded-md border bg-background px-3 py-2 text-sm'
export function Field({ label, children }: { label: string; children: ReactNode }) { return <label className="grid min-w-0 gap-1 text-sm"><span className="font-medium">{label}</span>{children}</label> }
export function Btn(props: ButtonHTMLAttributes<HTMLButtonElement>) { return <button type="button" {...props} className={'min-h-10 rounded-md border bg-background px-3 py-2 text-sm font-medium hover:bg-muted disabled:opacity-50 ' + (props.className || '')} /> }
export function Notice({ children }: { children: ReactNode }) { return <div role="status" className="rounded-md border bg-muted/30 p-3 text-sm">{children}</div> }
export function Section({ title, children }: { title: string; children: ReactNode }) { return <section className="grid min-w-0 gap-3 rounded-lg border p-4"><h2 className="font-semibold">{title}</h2>{children}</section> }
export const money = (amount: number, currency = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format((amount || 0) / 100)
export const label = (value: string) => (value || '').replaceAll('_', ' ')
