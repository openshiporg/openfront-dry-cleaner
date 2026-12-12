import { ReportIssue } from './ReportIssue'

const REDO_ORIGIN = ['ready', 'out_for_delivery', 'completed', 'unclaimed', 'in_process']

/** Server wrapper so the order page needs one line: it passes what the order detail already holds. */
export function OrderIssues({ data }: { data: any }) {
  const o = data.order
  if (!data.actions?.reportIssue) return null
  return (
    <ReportIssue
      orderId={o.id}
      ticketNumber={o.ticketNumber}
      pieces={o.garments.map((g: any) => ({ id: g.id, code: g.code, description: g.description, stage: g.stage }))}
      canClaim
      redoable={REDO_ORIGIN.includes(o.status) && o.kind !== 'redo'}
      issues={o.issues.map((i: any) => ({ id: i.id, kind: i.kind, status: i.status }))}
    />
  )
}
