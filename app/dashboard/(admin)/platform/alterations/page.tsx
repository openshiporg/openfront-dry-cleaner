import PlantPage from '@/features/platform/plant/PlantPage'
export default function Page(props:{searchParams:Promise<{locationId?:string}>}){return <PlantPage {...props} area="alterations"/>}
