import type { PrismaClient, StoreSettings } from '@prisma/client'

import { emailAdapter, smsAdapter } from '../../integrations/notifications'
import { siteLink } from '../../shared/site-origin'
import { getSettings, guarded, money } from './business'

/**
 * The messages of dossier 6.3. Each kind has an SMS and an email form with
 * `{{name}}` placeholders; a `MessageTemplate` row (seeded by onboarding and
 * edited in Settings) overrides the wording here.
 */
export type TemplateText = { label: string; smsText: string; emailSubject: string; emailBody: string }

export const MESSAGE_TEMPLATES: Record<string, TemplateText> = {
  order_received: { label: 'Order received', smsText: '{{store}}: we have your order {{ticket}}. Ready by {{promised}}. {{link}}', emailSubject: 'We have your order {{ticket}}', emailBody: 'Hi {{firstName}},\n\nThank you. Your order {{ticket}} is with us and will be ready by {{promised}}.\n\nYou can follow it from the link below.' },
  total_confirmed: { label: 'Total confirmed after detailing', smsText: '{{store}}: order {{ticket}} has {{pieces}} pieces. Total {{total}}. {{link}}', emailSubject: 'Your order {{ticket}}: {{total}}', emailBody: 'Hi {{firstName}},\n\nWe have itemised order {{ticket}}: {{pieces}} pieces, total {{total}}. It will be ready by {{promised}}.' },
  ready: { label: 'Ready', smsText: '{{store}}: order {{ticket}} is ready. {{due}} {{link}}', emailSubject: 'Your order {{ticket}} is ready', emailBody: 'Hi {{firstName}},\n\nYour order {{ticket}} is ready. {{due}}' },
  pickup_reminder: { label: 'Pickup reminder', smsText: '{{store}}: order {{ticket}} has been ready since {{readyDate}} and is waiting for you. {{due}} {{link}}', emailSubject: 'Your order {{ticket}} is waiting for you', emailBody: 'Hi {{firstName}},\n\nYour order {{ticket}} has been ready since {{readyDate}}. {{due}}\n\n{{notice}}' },
  pickup_booked: { label: 'Pickup booked', smsText: '{{store}}: your pickup is booked for {{date}}, {{window}}. {{link}}', emailSubject: 'Your pickup is booked for {{date}}', emailBody: 'Hi {{firstName}},\n\nWe will collect from {{address}} on {{date}} between {{window}}.\n\nYou can change or cancel it from the link below.' },
  delivery_booked: { label: 'Delivery booked', smsText: '{{store}}: order {{ticket}} will be delivered on {{date}}, {{window}}. {{link}}', emailSubject: 'Your delivery is booked for {{date}}', emailBody: 'Hi {{firstName}},\n\nWe will deliver order {{ticket}} to {{address}} on {{date}} between {{window}}.' },
  recurring_day_before: { label: 'Day before a repeat pickup', smsText: '{{store}}: we collect tomorrow, {{window}}. Nothing to send? Skip it here: {{link}}', emailSubject: 'We collect tomorrow', emailBody: 'Hi {{firstName}},\n\nYour regular pickup is tomorrow ({{date}}) between {{window}}.\n\nIf you have nothing to send this time, skip it from the link below.' },
  driver_on_way: { label: 'Driver on the way', smsText: '{{store}}: our driver is on the way to you now. {{link}}', emailSubject: 'Our driver is on the way', emailBody: 'Hi {{firstName}},\n\nOur driver is on the way to {{address}} now.' },
  collected: { label: 'Collected', smsText: '{{store}}: we collected {{bags}} bag(s). Follow your order here: {{link}}', emailSubject: 'We collected your order', emailBody: 'Hi {{firstName}},\n\nWe collected {{bags}} bag(s) from you. We will send the itemised total once everything has been checked in.' },
  delivered: { label: 'Delivered', smsText: '{{store}}: order {{ticket}} has been delivered. {{link}}', emailSubject: 'Your order {{ticket}} has been delivered', emailBody: 'Hi {{firstName}},\n\nOrder {{ticket}} has been delivered. {{leftAt}}' },
  stop_failed: { label: 'Stop failed', smsText: '{{store}}: we could not complete your {{stopKind}} today ({{reason}}). Choose a new time: {{link}}', emailSubject: 'We missed you today', emailBody: 'Hi {{firstName}},\n\nWe could not complete your {{stopKind}} today: {{reason}}.\n\nChoose a new time from the link below.' },
  payment_failed: { label: 'Payment failed', smsText: '{{store}}: we could not charge your card for order {{ticket}} ({{total}}). Pay here: {{link}}', emailSubject: 'We could not charge your card', emailBody: 'Hi {{firstName}},\n\nWe could not charge your card for order {{ticket}} ({{total}}). You can pay from the link below.' },
  receipt: { label: 'Receipt', smsText: '{{store}}: we received {{amount}} ({{tender}}). Thank you. {{link}}', emailSubject: 'Receipt for {{amount}}', emailBody: 'Hi {{firstName}},\n\nWe received {{amount}} by {{tender}} for {{tickets}}. Thank you.' },
  locker_ready: { label: 'Locker ready', smsText: '{{store}}: order {{ticket}} is in locker {{locker}} at {{site}}. Code: {{code}}. {{link}}', emailSubject: 'Your order {{ticket}} is in the locker', emailBody: 'Hi {{firstName}},\n\nOrder {{ticket}} is in locker {{locker}} at {{site}}. The code is {{code}}.' },
  invoice_issued: { label: 'Invoice issued', smsText: '{{store}}: invoice {{invoice}} for {{total}} is due {{dueDate}}. {{link}}', emailSubject: 'Invoice {{invoice}} from {{store}}', emailBody: 'Hello,\n\nInvoice {{invoice}} for {{total}} is due on {{dueDate}}. You can read and pay it from the link below.' },
  invoice_overdue: { label: 'Invoice overdue', smsText: '{{store}}: invoice {{invoice}} for {{total}} was due {{dueDate}}. {{link}}', emailSubject: 'Invoice {{invoice}} is overdue', emailBody: 'Hello,\n\nInvoice {{invoice}} for {{total}} was due on {{dueDate}}. You can pay it from the link below.' },
  problem_received: { label: 'Problem received', smsText: '{{store}}: we have your message about order {{ticket}} and will be in touch. {{link}}', emailSubject: 'We have your message about order {{ticket}}', emailBody: 'Hi {{firstName}},\n\nWe have your message about order {{ticket}}. We will look into it and be in touch.' },
  claim_offer: { label: 'Claim offer', smsText: '{{store}}: we have an offer for you about order {{ticket}}. Read it here: {{link}}', emailSubject: 'Our offer about order {{ticket}}', emailBody: 'Hi {{firstName}},\n\nWe have reviewed the problem with order {{ticket}} and offer {{amount}}. You can read the details and accept from the link below.' },
  unclaimed_notice: { label: 'Unclaimed final notice', smsText: '{{store}}: FINAL NOTICE. Order {{ticket}} has been ready since {{readyDate}}. {{link}}', emailSubject: 'Final notice: order {{ticket}}', emailBody: 'Hi {{firstName}},\n\nOrder {{ticket}} has been ready since {{readyDate}} and has not been collected.\n\n{{notice}}' },
  claim_denied: { label: 'Claim declined', smsText: '{{store}}: we have looked at your claim about order {{ticket}}. {{link}}', emailSubject: 'About your claim for order {{ticket}}', emailBody: 'Hi {{firstName}},\n\nWe have looked at your claim about order {{ticket}} and cannot offer a settlement.\n\n{{reason}}\n\nCall us if you would like to talk it through.' },
  claim_settled: { label: 'Claim settled', smsText: '{{store}}: your claim about order {{ticket}} is settled ({{amount}}). {{link}}', emailSubject: 'Your claim for order {{ticket}} is settled', emailBody: 'Hi {{firstName}},\n\nYour claim about order {{ticket}} is settled: {{amount}} {{how}}.' },
  account_invite: { label: 'Online account link', smsText: '{{store}}: set a password to see your orders online: {{link}}', emailSubject: 'Your {{store}} account', emailBody: 'Hi {{firstName}},\n\nSet a password to follow your orders, book pickups and pay online.' },
}

export const MESSAGE_KINDS = Object.keys(MESSAGE_TEMPLATES)

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const fill = (text: string, vars: Record<string, string>) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => vars[k] ?? '').replace(/[ \t]+/g, ' ').replace(/ ([.,])/g, '$1').trim()

export type NotifyInput = {
  kind: string
  /** Makes the message once-only: the same key and channel is never sent twice. */
  key: string
  customerId?: string | null
  /** Overrides the customer's own contact (business accounts, guests). */
  to?: { email?: string | null; phone?: string | null; firstName?: string | null }
  vars?: Record<string, string | number | null | undefined>
  /** A path on this site, e.g. `/track/<token>`. */
  path?: string
  linkLabel?: string
  orderId?: string | null
  stopId?: string | null
  invoiceId?: string | null
  claimId?: string | null
}

/**
 * Sends one message by SMS and by email and writes one `NotificationLog` row
 * per channel: `sent`, `failed`, `unknown`, or `skipped` (no contact, opted
 * out, or the channel is not set up) with the full text and link, so staff can
 * read it to the customer or copy the link. Called after the command's
 * transaction commits; never throws, so a message can never undo an action.
 */
export async function notify(prisma: PrismaClient, input: NotifyInput, known?: StoreSettings): Promise<void> {
  try {
    const db = guarded(prisma)
    const [settings, customer, row] = await Promise.all([
      known ?? getSettings(db),
      input.customerId ? db.customer.findUnique({ where: { id: input.customerId }, select: { firstName: true, phone: true, email: true, smsOptIn: true, emailOptIn: true } }) : null,
      db.messageTemplate.findUnique({ where: { kind: input.kind } }),
    ])
    const base = MESSAGE_TEMPLATES[input.kind]
    if (!base) { console.error('[dry-cleaner] no message template for', input.kind); return }
    if (row && !row.isEnabled) return
    const link = input.path ? siteLink(input.path) : ''
    const vars: Record<string, string> = { store: settings.name || 'Your cleaner', storePhone: settings.phone, firstName: input.to?.firstName ?? customer?.firstName ?? '', link }
    for (const [k, v] of Object.entries(input.vars ?? {})) vars[k] = v == null ? '' : String(v)
    const refs = { customerId: input.customerId ?? null, orderId: input.orderId ?? null, stopId: input.stopId ?? null, invoiceId: input.invoiceId ?? null, claimId: input.claimId ?? null }

    const phone = (input.to ? input.to.phone : customer?.phone) || ''
    const email = (input.to ? input.to.email : customer?.email) || ''
    const smsText = fill(row?.smsText || base.smsText, vars)
    const subject = fill(row?.emailSubject || base.emailSubject, vars).slice(0, 200)
    const bodyText = fill((row?.emailBody || base.emailBody).replace(/\n/g, '\u0001'), vars).replace(/\u0001 ?/g, '\n')
    const footer = [settings.name, settings.phone].filter(Boolean).join(' · ')

    const sms = { row: { ...refs, kind: input.kind, channel: 'sms' as const, to: phone, subject: '', body: smsText, link, deliveryKey: `${input.kind}:${input.key}:sms` }, skip:
      !phone ? 'No mobile number on file.' : customer && !input.to && !customer.smsOptIn ? 'no_sms_consent: the customer has not agreed to text messages.' : !smsAdapter.isConfigured() ? 'Text messages are not set up on this site (TWILIO_ACCOUNT_SID).' : null,
      send: () => smsAdapter.send({ to: phone, text: smsText }) }

    const html = `<div style="font-family:Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#222;max-width:560px">${bodyText.split(/\n{2,}/).filter(Boolean).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('')}${link ? `<p><a href="${esc(link)}" style="display:inline-block;background:#1f2937;color:#fff;padding:10px 16px;border-radius:6px;text-decoration:none">${esc(input.linkLabel || 'Open')}</a></p>` : ''}${footer ? `<p style="color:#666;font-size:13px">${esc(footer)}</p>` : ''}</div>`
    const text = [bodyText, link ? `${input.linkLabel || 'Open'}: ${link}` : '', footer].filter(Boolean).join('\n\n')
    const mail = { row: { ...refs, kind: input.kind, channel: 'email' as const, to: email, subject, body: text, link, deliveryKey: `${input.kind}:${input.key}:email` }, skip:
      !email ? 'No email address on file.' : customer && !input.to && !customer.emailOptIn ? 'The customer has turned email off.' : !emailAdapter.isConfigured() ? 'Email is not set up on this site (SMTP_HOST).' : null,
      send: () => emailAdapter.send({ to: email, subject, text, html, replyTo: settings.email || undefined }) }
    await deliver(db, [sms, mail])
  } catch (error) {
    console.error('[dry-cleaner] notification failed', error instanceof Error ? error.message : error)
  }
}

type LogRow = { kind: string; channel: 'sms' | 'email'; to: string; subject: string; body: string; link: string; deliveryKey: string; customerId: string | null; orderId: string | null; stopId: string | null; invoiceId: string | null; claimId: string | null }

type Delivery = { row: LogRow; skip: string | null; send: () => Promise<{ status: 'sent' | 'failed' | 'unknown'; error?: string }> }

/** Claims the log rows first (unique `deliveryKey`, both channels in one statement), then sends the ones it claimed, then records each outcome. */
async function deliver(db: PrismaClient, deliveries: Delivery[]) {
  const claimed = await db.notificationLog.createManyAndReturn({ data: deliveries.map((d) => ({ ...d.row, status: d.skip ? 'skipped' : 'unknown', error: d.skip ?? '' })), skipDuplicates: true, select: { deliveryKey: true } })
  const mine = new Set(claimed.map((c) => c.deliveryKey))
  await Promise.all(deliveries.filter((d) => !d.skip && mine.has(d.row.deliveryKey)).map(async (d) => {
    const result = await d.send().catch((error: unknown) => ({ status: 'unknown' as const, error: error instanceof Error ? error.message.slice(0, 300) : 'Send failed' }))
    await db.notificationLog.update({ where: { deliveryKey: d.row.deliveryKey }, data: { status: result.status, error: result.error ?? '' } })
  }))
}

/** Messages queued by a command while its transaction is open; sent after it commits. */
export type Outbox = NotifyInput[]
export async function flush(prisma: PrismaClient, outbox: Outbox, settings?: StoreSettings) {
  if (!outbox.length) return
  // The store settings are read once for the whole batch (or handed in by a command that already has them).
  const known = settings ?? await getSettings(guarded(prisma)).catch(() => undefined)
  for (const message of outbox) await notify(prisma, message, known)
}

export const fmtMoney = (amount: number, settings: { currencyCode: string; locale: string }) => money(amount, settings.currencyCode, settings.locale)
export function fmtDate(value: Date | string, settings: { timezone: string; locale: string }, withTime = false) {
  return new Intl.DateTimeFormat(settings.locale || 'en-US', { timeZone: settings.timezone, weekday: 'short', month: 'short', day: 'numeric', ...(withTime ? { hour: 'numeric', minute: '2-digit' } : {}) }).format(new Date(value))
}
