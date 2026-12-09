export const money=(amount:number,currency='USD',locale='en-US')=>new Intl.NumberFormat(locale,{style:'currency',currency}).format((amount||0)/100)
export const label=(value:string)=>(value||'').replaceAll('_',' ').replace(/^./,c=>c.toUpperCase())
export const count=(n:number,noun:string)=>`${n} ${noun}${n===1?'':'s'}`
