import { smtp } from './email/smtp'
import { twilio } from './sms/twilio'
import type { EmailAdapter, SmsAdapter } from './types'

export type { EmailAdapter, EmailMessage, SendResult, SmsAdapter, SmsMessage } from './types'

/** The channels this deployment sends through. A second SMS provider is one more adapter here. */
export const emailAdapter: EmailAdapter = smtp
export const smsAdapter: SmsAdapter = twilio
