import Link from 'next/link'
import { Badge } from '@/components/ui/badge'
import { Section } from '../lib/ui'
import { readOp } from '../accounts/ops'
import { ReseedButton } from './PolicyEditor'
import { POLICY_LABELS, wordingState, type PolicyData } from './policy-labels'

/** The Policies step of setup: what wording was written from the business's details, and what still needs the owner. */
export async function PolicyStep() {
  const [texts, rules] = await Promise.all([readOp('policyTexts'), readOp('disposalRules')])
  return (
    <Section title="Policies">
      <p className="text-sm">
        Setup wrote starting wording for your website and messages from your business details. Read each one, change what does not fit and fill the lines in [square
        brackets]. Texts you edit are yours: refilling never changes them.
      </p>
      {texts.success ? (
        <ul className="grid gap-2 text-sm" data-testid="policy-step">
          {POLICY_LABELS.map(([key, title]) => {
            const t = (texts.data as PolicyData).texts[key]
            const state = t ? wordingState(t) : { label: 'Empty', tone: 'zinc' as const }
            return (
              <li key={key} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                <span>{title}</span>
                <Badge color={state.tone} data-testid={'step-state-' + key}>{state.label}</Badge>
              </li>
            )
          })}
        </ul>
      ) : (
        <p role="alert" className="text-sm">{texts.error}</p>
      )}
      <p className="text-sm">
        Uncollected garments:{' '}
        {rules.success ? (rules.data.confirmed ? `confirmed, ${rules.data.waitingDays} days.` : rules.data.message) : rules.error}
      </p>
      <div className="flex flex-wrap items-start gap-3">
        <Link className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm text-primary-foreground" href="/dashboard/platform/settings">
          Review and edit policies
        </Link>
        {texts.success && <ReseedButton />}
      </div>
    </Section>
  )
}
