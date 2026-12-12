import { Shirt, Scissors, Sparkles, Sofa, Tag, WashingMachine, Wind, type LucideIcon } from 'lucide-react'
type P = React.SVGProps<SVGSVGElement>
/** Coat hanger, drawn as an inline vector: the icon set has none. */
export function Hanger(props: P) {
  return <svg viewBox="0 0 48 48" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...props}><path d="M24 17v-2.5a4.5 4.5 0 1 0-4.5-4.5" /><path d="M24 17 4.5 33.2a2.4 2.4 0 0 0 1.5 4.3h36a2.4 2.4 0 0 0 1.5-4.3L24 17Z" /></svg>
}
const byKind: Record<string, LucideIcon | typeof Hanger> = { dry_clean: Hanger, laundry: Shirt, wash_fold: WashingMachine, press_only: Wind, household: Sofa, alteration: Scissors, specialty: Sparkles, retail: Tag }
export const ServiceIcon = ({ kind, ...p }: { kind: string } & P) => { const I = (byKind[kind] || Shirt) as typeof Hanger; return <I {...p} /> }
