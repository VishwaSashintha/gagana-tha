'use client';

import { useParams } from 'next/navigation';
import { OrderFormPage } from '@/features/orders/OrderFormPage';

export default function EditOrderRoute() {
  const params = useParams<{ id: string }>();
  return <OrderFormPage editOrderId={params.id} />;
}
