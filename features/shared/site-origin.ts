/**
 * The public address used in links inside messages and on printed tickets:
 * APP_URL (or NEXT_PUBLIC_APP_URL, or the host's public domain). Never taken
 * from request headers, so a forged Host cannot plant a link in a customer's
 * message. When none is set the link is a path, which staff can still open.
 */
export function siteOrigin(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.APP_URL || env.NEXT_PUBLIC_APP_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '')
  if (!value) return ''
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : ''
  } catch {
    return ''
  }
}

export const siteLink = (path: string) => `${siteOrigin()}${path.startsWith('/') ? path : `/${path}`}`
