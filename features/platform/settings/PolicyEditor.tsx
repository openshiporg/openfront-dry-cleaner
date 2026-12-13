'use client'
import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Btn, Field, Input, Notice, Section, inputClass } from '../lib/ui'
import { runOp } from '../accounts/run'

export type PolicyText = { text: string; edited: boolean; isShippedWording: boolean }
export type PolicyData = { texts: Record<string, PolicyText>; termsUrl: string; privacyPolicyUrl: string; updatedAt: string | null; note: string }

export const POLICY_LABELS: [string, string, string][] = [
  ['termsText', 'Terms of service', 'Shown on the /terms page of your website.'],
  ['privacyPolicyText', 'Privacy policy', 'Shown on the /privacy page of your website.'],
  ['claimPolicyText', 'Claims rules', 'Shown on the claim page and the report-a-problem form.'],
  ['unclaimedNoticeText', 'Notice about uncollected garments', 'Sent in pickup reminders and the final notice.'],
  ['smsConsentText', 'Text message agreement', 'The words next to the text message checkbox. The customer\'s yes is stored with these words.'],
  ['autoChargeConsentText', 'Automatic charge agreement', 'The words a customer agrees to before their saved card is charged automatically.'],
]

export function wordingState(t: PolicyText) {
  if (t.edited) return { label: 'Edited', tone: 'amber' as const }
  if (t.isShippedWording) return { label: 'Shipped wording', tone: 'emerald' as const }
  if (!t.text) return { label: 'Empty', tone: 'zinc' as const }
  return { label: 'Earlier wording', tone: 'zinc' as const }
}

/** One command behind a plain button: off while it runs, the backend's answer shown as written. */
function useCommand() {
  const router = useRouter()
  const flying = useRef(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const run = async (name: string, op: string, vars: Record<string, unknown>, say: (d: any) => string) => {
    if (flying.current) return null
    flying.current = true
    setBusy(name)
    setError('')
    setInfo('')
    try {
      const r = await runOp(op, vars)
      if (!r.success) {
        setError(r.error || 'This could not be done.')
        return null
      }
      setInfo(say(r.data))
      router.refresh()
      return r.data
    } finally {
      flying.current = false
      setBusy('')
    }
  }
  return { busy, error, info, run }
}

export function PolicyEditor({ data }: { data: PolicyData }) {
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(POLICY_LABELS.map(([k]) => [k, data.texts[k]?.text ?? ''])))
  const [termsUrl, setTermsUrl] = useState(data.termsUrl || '')
  const [privacyUrl, setPrivacyUrl] = useState(data.privacyPolicyUrl || '')
  const { busy, error, info, run } = useCommand()
  // After a save, reset or refill the page reads the texts again: a text not being typed in follows the saved one.
  const seen = useRef(data)
  useEffect(() => {
    const before = seen.current
    seen.current = data
    if (before === data) return
    setValues((v) => Object.fromEntries(POLICY_LABELS.map(([k]) => [k, v[k] === (before.texts[k]?.text ?? '') ? data.texts[k]?.text ?? '' : v[k]])))
    setTermsUrl((u) => (u === (before.termsUrl || '') ? data.termsUrl || '' : u))
    setPrivacyUrl((u) => (u === (before.privacyPolicyUrl || '') ? data.privacyPolicyUrl || '' : u))
  }, [data])
  const changed = POLICY_LABELS.map(([k]) => k).filter((k) => values[k] !== (data.texts[k]?.text ?? ''))
  const linksChanged = termsUrl !== (data.termsUrl || '') || privacyUrl !== (data.privacyPolicyUrl || '')
  const nameOf = (k: string) => POLICY_LABELS.find(([key]) => key === k)?.[1] || k
  return (
    <form
      className="grid gap-6"
      onSubmit={async (e) => {
        e.preventDefault()
        const input: Record<string, string> = Object.fromEntries(changed.map((k) => [k, values[k]]))
        if (linksChanged) Object.assign(input, { termsUrl, privacyPolicyUrl: privacyUrl })
        await run('save', 'savePolicyTexts', { input }, (d) =>
          d.changed?.length ? `Saved: ${d.changed.map(nameOf).join(', ')}. These are now your wording and a refill will not change them.` : 'Saved.',
        )
      }}
    >
      <Notice>{data.note} Nothing here is legal advice.</Notice>
      {POLICY_LABELS.map(([key, title, help]) => {
        const t = data.texts[key] ?? { text: '', edited: false, isShippedWording: false }
        const state = wordingState(t)
        return (
          <Section key={key} title={title}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex flex-wrap items-center gap-2 text-sm">
                <Badge color={state.tone} data-testid={'state-' + key}>{state.label}</Badge>
                {values[key] !== t.text && <span className="text-muted-foreground">Not saved yet</span>}
              </span>
              <Btn
                disabled={Boolean(busy)}
                onClick={async () => {
                  if (!window.confirm(`Put back the shipped wording for "${title}"? Your changes to this text are replaced.`)) return
                  const d = await run('reset-' + key, 'resetPolicyText', { key }, () => `${title}: shipped wording put back.`)
                  if (d) setValues((v) => ({ ...v, [key]: d.text }))
                }}
              >
                {busy === 'reset-' + key ? 'Resetting…' : 'Reset to shipped wording'}
              </Btn>
            </div>
            <p className="text-sm text-muted-foreground">{help}</p>
            <Field label={title + ' text'}>
              <Textarea
                className={inputClass + ' min-h-48 font-mono text-sm'}
                name={key}
                value={values[key]}
                onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
              />
            </Field>
          </Section>
        )
      })}
      <Section title="Your own pages instead (optional)">
        <p className="text-sm">If your terms or privacy policy live on another website, put the full address here. The website then links there instead of showing the text above. Leave empty to show the text.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Terms of service link">
            <Input className={inputClass} name="termsUrl" type="url" placeholder="https://" value={termsUrl} onChange={(e) => setTermsUrl(e.target.value)} />
          </Field>
          <Field label="Privacy policy link">
            <Input className={inputClass} name="privacyPolicyUrl" type="url" placeholder="https://" value={privacyUrl} onChange={(e) => setPrivacyUrl(e.target.value)} />
          </Field>
        </div>
      </Section>
      <div className="sticky bottom-4 z-10 flex flex-wrap items-center gap-3 rounded-lg border bg-background p-3 shadow-sm">
        <Btn type="submit" disabled={Boolean(busy) || (!changed.length && !linksChanged)}>
          {busy === 'save' ? 'Saving…' : changed.length || linksChanged ? `Save changes${changed.length ? ` (${changed.length} text${changed.length === 1 ? '' : 's'})` : ''}` : 'No changes to save'}
        </Btn>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {info && <p role="status" className="text-sm">{info}</p>}
      </div>
    </form>
  )
}

/** Refills every text that nobody edited from the business's current details. An edited text is never touched. */
export function ReseedButton({ onDone }: { onDone?: (keys: string[]) => void }) {
  const { busy, error, info, run } = useCommand()
  return (
    <div className="grid gap-2">
      <Btn
        disabled={Boolean(busy)}
        onClick={async () => {
          const d = await run('reseed', 'reseedPolicyTexts', {}, (d) =>
            d.seeded?.length
              ? `Refilled: ${d.seeded.map((k: string) => POLICY_LABELS.find(([key]) => key === k)?.[1] || k).join(', ')}.`
              : 'Nothing to refill. Edited texts were kept as they are.',
          )
          if (d) onDone?.(d.seeded || [])
        }}
      >
        {busy ? 'Refilling…' : 'Refill unedited texts from my details'}
      </Btn>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {info && <p role="status" className="text-sm">{info}</p>}
    </div>
  )
}
