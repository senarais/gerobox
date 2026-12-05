import { AdvertiserDetail } from '@/client/pages/Advertiser';

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AdvertiserDetail id={id} />;
}
