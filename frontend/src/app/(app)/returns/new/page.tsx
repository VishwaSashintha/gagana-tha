import { ReturnCreatePage } from '@/features/returns/ReturnPages';

export default async function ReturnCreateRoute({
  searchParams,
}: {
  searchParams: Promise<{ orderId?: string; storeSaleId?: string }>;
}) {
  const params = await searchParams;
  return <ReturnCreatePage orderId={params.orderId} storeSaleId={params.storeSaleId} />;
}
