import { AuthPage } from '@/features/storefront/screens/AccountPage'
export default async function Claim({searchParams}:{searchParams:Promise<{token?:string}>}) { const {token}=await searchParams;return <AuthPage claim token={token}/> }
