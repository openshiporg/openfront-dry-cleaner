'use client'
import { command, type Profile } from '../lib/api'
import { ActionForm } from './Forms'
import { useStore } from './Shell'

export function SmsAgreement() {
  const store = useStore()
  return store?.smsConsentText ? <label>
    <input type="checkbox" name="smsConsent" />
    <span>{store.smsConsentText}</span>
  </label> : null
}

export function Unsubscribe({ refresh }: { refresh: () => void }) {
  return <section className="sf-panel">
    <h3>Text messages are on</h3>
    <ActionForm label="Unsubscribe from texts" onDone={refresh}
      action={() => command('setMySmsConsent', '', 'optIn:false', {}, true)} />
  </section>
}

export function AutoCharge({ profile, refresh }: { profile: Profile; refresh: () => void }) {
  const store = useStore()
  const current = profile.autoChargeScope
  const active = current === 'always' || current === 'delivery_only'
  return <section className="sf-panel">
    <h3>Automatic charges</h3>
    <p>{active ? `Enabled for ${current === 'always' ? 'all orders' : 'delivery orders only'}.` : 'Off. Saving a card does not authorize automatic charges.'}</p>
    {active || (profile.cards.length > 0 && store?.autoChargeConsentText && store.autoChargeConsentTextId) ? (
      <ActionForm key={current} label={active ? 'Withdraw authorization' : 'Authorize automatic charges'} onDone={refresh}
        action={f => command('setAutoChargeConsent', '$scope:String!,$textId:String', 'scope:$scope,textId:$textId', {
          scope: active ? 'none' : f.get('scope'), textId: store?.autoChargeConsentTextId,
        }, true)}>
        {!active && <>
          <label>Orders to charge
            <select name="scope" required defaultValue="">
              <option value="" disabled>Choose orders</option>
              <option value="delivery_only">Delivery orders only</option>
              <option value="always">All orders</option>
            </select>
          </label>
          <label><input type="checkbox" required /><span>{store?.autoChargeConsentText}</span></label>
        </>}
      </ActionForm>
    ) : !profile.cards.length && <p>Save a card first to enable automatic charges.</p>}
  </section>
}
