'use client';

import { useParams } from 'next/navigation';
import { OrderDetailPage } from '@/features/orders/OrderDetailPage';

export default function OrderDetailRoute() {
  const params = useParams<{ id: string }>();
  return <OrderDetailPage id={params.id} />;
}
