/** One outbound message channel. `unknown` means the provider may or may not have accepted it: never resent blindly. */
export type SendResult = { status: 'sent' | 'failed' | 'unknown'; error?: string; providerId?: string }

export type EmailMessage = { to: string; subject: string; text: string; html: string; replyTo?: string }
export type SmsMessage = { to: string; text: string }

export type EmailAdapter = { isConfigured(env?: NodeJS.ProcessEnv): boolean; send(message: EmailMessage): Promise<SendResult> }
export type SmsAdapter = { isConfigured(env?: NodeJS.ProcessEnv): boolean; send(message: SmsMessage): Promise<SendResult> }
