/** The six customer-facing texts, in the order the screens show them, and how each one stands. Shared by server and client screens. */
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
