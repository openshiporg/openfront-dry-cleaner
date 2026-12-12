'use client'
import { createContext, useContext, useEffect, useId, useState, type ReactNode, type ComponentProps } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input as BaseInput } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Children, isValidElement, cloneElement } from 'react'
import { money, label } from './format'
export { money, label, count } from './format'
export { Checkbox }
export function Input(props:ComponentProps<typeof BaseInput>){
 if(props.type==='checkbox')return <Checkbox id={props.id} name={props.name} value={props.value as string|undefined} checked={props.checked} defaultChecked={props.defaultChecked} disabled={props.disabled} required={props.required} aria-label={props['aria-label']} className={props.className} onCheckedChange={checked=>props.onChange?.({target:{checked:checked===true,value:props.value||'on'},currentTarget:{checked:checked===true}} as React.ChangeEvent<HTMLInputElement>)}/>
 return <BaseInput {...props}/>
}
export const inputClass = 'w-full min-w-0'
const FormatContext=createContext({locale:'en-US',currencyCode:'USD',timezone:'America/New_York'})
export function FormatProvider({settings,children}:{settings:{locale?:string;currencyCode?:string;timezone?:string};children:ReactNode}) {return <FormatContext.Provider value={{locale:settings.locale||'en-US',currencyCode:settings.currencyCode||'USD',timezone:settings.timezone||'America/New_York'}}>{children}</FormatContext.Provider>}
export function useFormat(){const s=useContext(FormatContext);return {...s,money:(n:number,currency=s.currencyCode)=>money(n,currency,s.locale),date:(iso:string)=>new Intl.DateTimeFormat(s.locale,{timeZone:s.timezone,dateStyle:'medium',timeStyle:'short'}).format(new Date(iso))}}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  // useId can resolve differently on server and client when a hydration boundary is retried.
  // The label and its control always receive the same value on the same side, so the pair stays
  // linked; only the generated attribute is excused from the hydration check.
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id} suppressHydrationWarning>
        {label}
      </Label>
      {isValidElement<Record<string, unknown>>(children)
        ? cloneElement(children, { id, suppressHydrationWarning: true })
        : children}
    </div>
  )
}
export function Btn({primary=false,variant,...props}:ComponentProps<typeof Button>&{primary?:boolean}) {return <Button type="button" variant={variant||(primary||props.type==='submit'?'default':'outline')} {...props} className={'min-h-11 whitespace-normal '+(props.className||'')}/>}
export function Notice({ children }: { children: ReactNode }) { return <div role="status" className="rounded-lg border bg-muted/40 p-4 text-sm leading-relaxed">{children}</div> }
export function Section({ title, children }: { title: string; children: ReactNode }) { return <Card className="min-w-0"><CardHeader className="p-4 pb-3 sm:p-5 sm:pb-3"><CardTitle className="text-base">{title}</CardTitle></CardHeader><CardContent className="grid min-w-0 gap-4 p-4 pt-0 sm:p-5 sm:pt-0">{children}</CardContent></Card> }
export function Status({value}:{value:string}){return <Badge color={['ready','paid','completed','succeeded'].includes(value)?'emerald':['unpaid','on_hold','awaiting_detail'].includes(value)?'amber':'zinc'}>{label(value)}</Badge>}
export function Choice({children,...props}:Omit<ComponentProps<typeof Select>,'children'|'onValueChange'> & {children:ReactNode;onChange?:(event:{target:{value:string}})=>void;className?:string;id?:string; 'aria-label'?:string}) {
  // Radix builds ids for the select that can differ between server and client render.
  // The field is drawn after mount so the markup always agrees; a same-size box holds its place.
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
 const {onChange,className,id,...rest}=props
 const options=Children.toArray(children).filter(isValidElement) as React.ReactElement<{value:string;children:ReactNode}>[]
  if (!mounted) return <div className={'h-11 w-full min-w-0 rounded-md border ' + (props.className || '')} aria-hidden />
 return <Select {...rest} value={rest.value===''?'__default':rest.value} defaultValue={rest.defaultValue===''?'__default':rest.defaultValue??(rest.value===undefined?(options[0]?.props.value||'__default'):undefined)} onValueChange={value=>onChange?.({target:{value:value==='__default'?'':value}})}><SelectTrigger id={id} className={'h-11 w-full min-w-0 '+(className||'')} aria-label={props['aria-label']}><SelectValue/></SelectTrigger><SelectContent>{options.map(o=><SelectItem key={o.props.value} value={o.props.value||'__default'}>{o.props.children}</SelectItem>)}</SelectContent></Select>
}
