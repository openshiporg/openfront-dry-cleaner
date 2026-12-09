import { createTransport, type Transporter } from 'nodemailer'

import type { EmailAdapter } from '../types'

let transport: Transporter | null = null

function mailer() {
  transport ??= createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT || 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
    connectionTimeout: 10_000,
    socketTimeout: 15_000,
  })
  return transport
}

/** Email over SMTP (the same variables the password-reset mail uses). */
export const smtp: EmailAdapter = {
  isConfigured: (env = process.env) => Boolean(env.SMTP_HOST),
  async send(message) {
    try {
      const info = await mailer().sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: message.to, replyTo: message.replyTo || undefined, subject: message.subject, text: message.text, html: message.html })
      return { status: 'sent', providerId: String(info?.messageId ?? '') }
    } catch (error) {
      return { status: 'failed', error: error instanceof Error ? error.message.slice(0, 300) : 'Send failed' }
    }
  },
}
