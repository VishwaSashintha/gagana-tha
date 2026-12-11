'use client';

import { useParams } from 'next/navigation';
import { DeliveryDetailPage } from '@/features/deliveries/DeliveryPages';

export default function DeliveryDetailRoute() {
  const params = useParams<{ id: string }>();
  return <DeliveryDetailPage shipmentId={params.id} />;
}
