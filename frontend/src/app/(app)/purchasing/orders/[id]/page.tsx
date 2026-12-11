'use client';

import { useParams } from 'next/navigation';
import { PurchaseOrderDetailPage } from '@/features/purchaseOrders/PurchaseOrderDetailPage';

export default function PurchaseOrderDetailRoute() {
  const params = useParams<{ id: string }>();
  return <PurchaseOrderDetailPage id={params.id} />;
}
