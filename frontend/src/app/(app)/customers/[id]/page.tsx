'use client';

import { useParams } from 'next/navigation';
import { CustomerDetailPage } from '@/features/customers/CustomerDetailPage';

export default function CustomerDetailRoute() {
  const params = useParams<{ id: string }>();
  return <CustomerDetailPage id={params.id} />;
}
