import { TrackingPage } from '@/features/storefront/screens/TrackingPage'
export default async function Order({params}:{params:Promise<{id:string}>}) { const {id}=await params;return <TrackingPage orderId={id}/> }
