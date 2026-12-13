import Link from 'next/link'
import { keystoneClient } from '@/features/dashboard/lib/keystoneClient'
import { Page } from '../shell/Page'
import { Section } from '../lib/ui'
import { readOp } from '../accounts/ops'
import { PolicyEditor, ReseedButton } from './PolicyEditor'
import { DisposalRules } from './DisposalRules'

/** Whether the signed-in person is a manager (may approve money), which is who confirms the disposal rules. */
export async function signedInManager() {
  const r = await keystoneClient<{ authenticatedItem: { role: { canApproveMoney: boolean | null } | null } | null }>(
    'query { authenticatedItem { ... on User { role { canApproveMoney } } } }',
  )
  return Boolean(r.success && r.data.authenticatedItem?.role?.canApproveMoney)
}

export default async function SettingsPage() {
  const [texts, rules, status, manager] = await Promise.all([readOp('policyTexts'), readOp('disposalRules'), readOp('setupStatus'), signedInManager()])
  const s = status.data || {}
  return (
    <Page title="Policies and rules" settings={s}>
      <nav className="flex flex-wrap gap-4 text-sm" aria-label="On this page">
        <a className="underline" href="#policies">Customer-facing wording</a>
        <a className="underline" href="#disposal">Uncollected garments</a>
        <Link className="underline" href="/dashboard/store-settings">Other store settings</Link>
      </nav>
      <section id="disposal" className="scroll-mt-20">
        <Section title="Uncollected garments">
          {rules.success ? <DisposalRules rules={rules.data} isManager={manager} /> : <p role="alert" className="text-sm">{rules.error}</p>}
        </Section>
      </section>
      <section id="policies" className="grid scroll-mt-20 gap-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Customer-facing wording</h2>
            <p className="text-sm text-muted-foreground">
              {texts.success && texts.data.updatedAt ? 'Last changed ' + new Intl.DateTimeFormat(s.locale || 'en-US', { timeZone: s.timezone || 'America/New_York', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(texts.data.updatedAt)) : 'Not changed by anyone yet'}
            </p>
          </div>
          {texts.success && <ReseedButton />}
        </div>
        {texts.success ? <PolicyEditor data={texts.data} /> : <p role="alert" className="text-sm">{texts.error}</p>}
      </section>
    </Page>
  )
}
