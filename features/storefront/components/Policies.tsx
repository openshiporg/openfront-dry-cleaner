'use client'
import { Notice, Page, useStore } from './Shell'

function Paragraphs({ text }: { text: string }) {
  return <div style={{ overflowWrap: 'anywhere', lineHeight: 1.65 }}>
    {text.trim().split(/\n\s*\n/).map((part, i) => (
      <p key={i} style={{ whiteSpace: 'pre-line', marginBottom: '1em' }}>{part}</p>
    ))}
  </div>
}

export function ClaimPolicy() {
  const store = useStore()
  return store?.claimPolicyText ? <section>
    <h3>Claim policy</h3>
    <Paragraphs text={store.claimPolicyText} />
  </section> : null
}

export function PolicyPage({ kind }: { kind: 'terms' | 'privacy' }) {
  const store = useStore()
  const terms = kind === 'terms'
  const title = terms ? 'Terms of service' : 'Privacy policy'
  const url = terms ? store?.termsUrl : store?.privacyPolicyUrl
  const text = terms ? store?.termsText : store?.privacyPolicyText
  return <Page title={title} intro={store?.name}>
    {!store ? <Notice>Loading…</Notice> : url ? <a className="sf-link" href={url}>{title} at {store.name}</a>
      : text ? <Paragraphs text={text} /> : <Notice>Please contact the shop for this policy.</Notice>}
  </Page>
}
