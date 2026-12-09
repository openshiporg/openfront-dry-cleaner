import type { SmsAdapter } from '../types'

const BASE = 'https://api.twilio.com/2010-04-01'

/**
 * SMS through Twilio's REST API with the platform's fetch (no SDK), as Dental's
 * voice adapter does. Needs TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and either
 * TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID.
 */
export const twilio: SmsAdapter = {
  isConfigured: (env = process.env) => Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && (env.TWILIO_FROM || env.TWILIO_MESSAGING_SERVICE_SID)),
  async send(message) {
    const sid = process.env.TWILIO_ACCOUNT_SID!
    const body = new URLSearchParams({ To: message.to, Body: message.text })
    if (process.env.TWILIO_MESSAGING_SERVICE_SID) body.set('MessagingServiceSid', process.env.TWILIO_MESSAGING_SERVICE_SID)
    else body.set('From', process.env.TWILIO_FROM!)
    let response: Response
    try {
      response = await fetch(`${BASE}/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: { authorization: `Basic ${Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'content-type': 'application/x-www-form-urlencoded' },
        body,
        signal: AbortSignal.timeout(15_000),
      })
    } catch (error) {
      // The request may have reached Twilio: the outcome is not known.
      return { status: 'unknown', error: error instanceof Error ? error.message.slice(0, 300) : 'No answer from the SMS provider' }
    }
    const json = (await response.json().catch(() => null)) as { sid?: string; message?: string; code?: number } | null
    if (response.ok && json?.sid) return { status: 'sent', providerId: json.sid }
    if (response.status >= 500) return { status: 'unknown', error: `SMS provider answered ${response.status}` }
    return { status: 'failed', error: (json?.message || `SMS provider answered ${response.status}`).slice(0, 300) }
  },
}
