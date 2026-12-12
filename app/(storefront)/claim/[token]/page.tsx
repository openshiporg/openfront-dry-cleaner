import { ClaimPage } from '@/features/storefront/screens/BusinessPages'
export default async function Claim({ params }: { params: Promise<{ token: string }> }) { const { token } = await params; return <ClaimPage token={token} /> }
