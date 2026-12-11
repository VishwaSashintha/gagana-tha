'use client';

import { useParams } from 'next/navigation';
import { ReturnDetailPage } from '@/features/returns/ReturnPages';

export default function ReturnDetailRoute() {
  const params = useParams<{ id: string }>();
  return <ReturnDetailPage id={params.id} />;
}
