import { TrackingPage } from '@/features/storefront/screens/TrackingPage'
export default async function Track({params}:{params:Promise<{token:string}>}){const {token}=await params;return <TrackingPage token={token}/>}
