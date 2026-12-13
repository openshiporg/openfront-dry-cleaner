/**
 * Which policy texts a person has made their own. Kept apart from the texts so
 * the settings list (a model file) can use it without pulling in commands.
 *
 * `policyTextState` on the settings row holds, per text:
 *  - a hash of the wording the product wrote, while the text is still that wording (a re-seed may refresh it), or
 *  - `'edited'` once anyone changed it, including clearing it on purpose (a re-seed never touches it again).
 */

export const policyKeys = ['termsText', 'privacyPolicyText', 'claimPolicyText', 'unclaimedNoticeText', 'smsConsentText', 'autoChargeConsentText'] as const
export type PolicyKey = (typeof policyKeys)[number]
export type PolicyState = Partial<Record<PolicyKey, string>>

export const asPolicyState = (value: unknown): PolicyState => (value && typeof value === 'object' && !Array.isArray(value) ? (value as PolicyState) : {})

export function withEditedPolicies(state: unknown, keys: readonly string[]): PolicyState {
  const next = { ...asPolicyState(state) }
  for (const k of keys) if ((policyKeys as readonly string[]).includes(k)) next[k as PolicyKey] = 'edited'
  return next
}
