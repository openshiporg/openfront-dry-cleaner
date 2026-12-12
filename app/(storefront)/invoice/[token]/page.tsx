import { InvoicePage } from '@/features/storefront/screens/BusinessPages'
export default async function Invoice({ params }: { params: Promise<{ token: string }> }) { const { token } = await params; return <InvoicePage token={token} /> }
