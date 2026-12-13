'use client'
import { useState } from 'react'
import { Btn, Choice, Field, Input, Checkbox, Section, inputClass, label } from '../lib/ui'
import { Act } from './Act'

const KINDS = ['missing_piece', 'damage', 'stain_remains', 'press_quality', 'wrong_item_returned', 'late', 'billing', 'other']
type Piece = { id: string; code: string; description: string; stage: string }

/** "Report an issue" on the order page: the problem, the pieces, an optional claim, and a redo order for the pieces. */
export function ReportIssue({ orderId, ticketNumber, pieces, canClaim, redoable, issues }: { orderId: string; ticketNumber: string; pieces: Piece[]; canClaim: boolean; redoable: boolean; issues: Array<{ id: string; kind: string; status: string }> }) {
  const [open, setOpen] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const toggle = (id: string, on: boolean) => setPicked((p) => (on ? [...new Set([...p, id])] : p.filter((x) => x !== id)))
  const [wantClaim, setWantClaim] = useState(false)
  const [claimIssue, setClaimIssue] = useState<string>('')
  const [made, setMade] = useState<{ orderId: string; ticketNumber: string } | null>(null)
  const openIssues = issues.filter((i) => i.status === 'open')
  return (
    <Section title="Problems and redo">
      {!open && <div className="flex flex-wrap gap-2"><Btn onClick={() => setOpen(true)}>Report an issue</Btn></div>}
      {open && (
        <Act
          op="reportIssue"
          vars={{ orderId }}
          label="Report issue"
          values={(f) => ({ kind: String(f.get('kind') || 'other'), description: String(f.get('description') || ''), garmentIds: picked, openClaim: wantClaim })}
          after={(d) => setClaimIssue(d.issueId)}
          say={(d) => (d.claimId ? 'Issue reported and claim opened. Find it under Issues and claims.' : 'Issue reported.')}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="What went wrong">
              <Choice name="kind" defaultValue="damage">
                {KINDS.map((k) => <option key={k} value={k}>{label(k)}</option>)}
              </Choice>
            </Field>
            <Field label="Details"><Input className={inputClass} name="description" /></Field>
          </div>
          <PieceList pieces={pieces} picked={picked} toggle={toggle} />
          {canClaim && (
            <label className="flex min-h-11 items-center gap-3 text-sm">
              <Checkbox checked={wantClaim} onCheckedChange={(v) => setWantClaim(v === true)} aria-label="Also open a claim for the customer" /> Also open a claim for the customer
            </label>
          )}
        </Act>
      )}
      {redoable && (
        <div className="grid gap-2 rounded-lg border p-4">
          <h3 className="font-semibold">Redo pieces</h3>
          <p className="text-sm">Makes a new no-charge order for the pieces ticked above (tick pieces in the report form first).</p>
          {!open && <PieceList pieces={pieces} picked={picked} toggle={toggle} />}
          {openIssues.length > 0 && (
            <p className="text-sm text-muted-foreground">Open issues on this order: {openIssues.length}. The redo is linked to the issue you choose, or to the one just reported.</p>
          )}
          <Act
            op="createRedoOrder"
            vars={{ orderId }}
            idempotent
            label="Create redo order"
            disabled={picked.length === 0}
            values={(f) => ({ garmentIds: picked, reason: String(f.get('reason') || ''), issueId: [String(f.get('issueId') || ''), claimIssue].find((v) => v && v !== '__default') || undefined })}
            after={(d) => setMade({ orderId: d.orderId, ticketNumber: d.ticketNumber })}
            say={(d) => `Redo order ${d.ticketNumber} created.`}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Why are they being redone"><Input className={inputClass} name="reason" required minLength={3} /></Field>
              <Field label="Link to issue">
                <Choice name="issueId">
                  <option value="">No issue</option>
                  {openIssues.map((i) => <option key={i.id} value={i.id}>{label(i.kind)}</option>)}
                </Choice>
              </Field>
            </div>
          </Act>
          {made && <a className="underline" href={'/dashboard/platform/orders/' + made.orderId}>Open redo ticket {made.ticketNumber}</a>}
          <span className="sr-only">{ticketNumber}</span>
        </div>
      )}
    </Section>
  )
}

function PieceList({ pieces, picked, toggle }: { pieces: Piece[]; picked: string[]; toggle: (id: string, on: boolean) => void }) {
  if (!pieces.length) return null
  return (
    <fieldset className="grid gap-1">
      <legend className="mb-1 text-sm font-medium">Pieces involved</legend>
      {pieces.map((g) => (
        <label key={g.id} className="flex min-h-11 items-center gap-3 text-sm">
          <Checkbox checked={picked.includes(g.id)} onCheckedChange={(v) => toggle(g.id, v === true)} aria-label={'Piece ' + g.code} />
          <span>{g.code} · {g.description || 'Piece'} · {label(g.stage)}</span>
        </label>
      ))}
    </fieldset>
  )
}
