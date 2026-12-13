'use client'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Choice, Field, Input, Notice, inputClass, useFormat } from '../lib/ui'
import { Act } from '../accounts/Act'

export const NOTICE_METHODS: [string, string][] = [
  ['text_and_email', 'Text and email'],
  ['letter', 'Letter by post'],
  ['in_person', 'In person'],
  ['other', 'Another way (say how in the note)'],
]

export type Rules = {
  waitingDays: number; noticeMethod: string; stateOrRegionNote: string; confirmed: boolean; confirmedAt: string | null
  confirmedByName: string; noticeText: string; message: string
}

/**
 * The store's own rules for garments nobody collects. Confirming is done by a signed-in manager; every press is a
 * fresh confirmation, stamped with who and when. Until then no final notice goes out and nothing can be disposed of.
 */
export function DisposalRules({ rules, isManager }: { rules: Rules; isManager: boolean }) {
  const { date } = useFormat()
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="disposal-state">
        {rules.confirmed ? (
          <>
            <Badge color="emerald">Confirmed</Badge>
            <span>
              {rules.confirmedByName ? `by ${rules.confirmedByName} ` : ''}
              {rules.confirmedAt ? `on ${date(rules.confirmedAt)}` : ''}
            </span>
          </>
        ) : (
          <>
            <Badge color="amber">Not confirmed</Badge>
            <span>{rules.message}</span>
          </>
        )}
      </div>
      <p className="text-sm">
        Set how long you keep an order after it is ready, and how you write to the customer before you donate, sell or discard it. Check what the law where your store is
        asks for; the software does not decide this for you, and it never disposes of anything by itself.
      </p>
      {!isManager && <Notice>A manager confirms these rules. Ask a manager to sign in and confirm them here.</Notice>}
      <Act
        op="confirmDisposalRules"
        label={rules.confirmed ? 'Confirm the rules again' : 'Confirm these rules'}
        disabled={!isManager}
        values={(f) => ({ waitingDays: Number(f.get('waitingDays') || 0), noticeMethod: String(f.get('noticeMethod') || ''), stateOrRegionNote: String(f.get('stateOrRegionNote') || '') })}
        say={(d) => `Rules confirmed: ${d.waitingDays} days, ${NOTICE_METHODS.find(([v]) => v === d.noticeMethod)?.[1].toLowerCase() || d.noticeMethod}.`}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Days to wait after the ready date">
            <Input className={inputClass} name="waitingDays" type="number" min={1} max={3650} required defaultValue={rules.waitingDays} />
          </Field>
          <Field label="How the customer is written to">
            <Choice name="noticeMethod" defaultValue={rules.noticeMethod || 'text_and_email'}>
              {NOTICE_METHODS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
            </Choice>
          </Field>
        </div>
        <Field label="The rule where your store is (state or region)">
          <Textarea className={inputClass} name="stateOrRegionNote" defaultValue={rules.stateOrRegionNote} placeholder="For example: the state's rule on abandoned property, and anything it asks you to do first" />
        </Field>
      </Act>
      {rules.noticeText && (
        <div className="grid gap-1 text-sm">
          <p className="font-medium">The notice customers are sent</p>
          <p className="whitespace-pre-line rounded-md border bg-muted/30 p-3">{rules.noticeText}</p>
          <p className="text-muted-foreground">Change this wording under Policies above.</p>
        </div>
      )}
    </div>
  )
}
