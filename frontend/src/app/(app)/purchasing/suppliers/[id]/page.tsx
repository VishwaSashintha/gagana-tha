'use client';

import { useParams } from 'next/navigation';
import { SupplierDetailPage } from '@/features/suppliers/SupplierDetailPage';

export default function SupplierDetailRoute() {
  const params = useParams<{ id: string }>();
  return <SupplierDetailPage id={params.id} />;
}
