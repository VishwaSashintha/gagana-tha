'use client';

import { useParams } from 'next/navigation';
import { StoreSaleDetailPage } from '@/features/storeSales/StoreSalesPages';

export default function StoreSaleDetailRoute() {
  const params = useParams<{ id: string }>();
  return <StoreSaleDetailPage id={params.id} />;
}
