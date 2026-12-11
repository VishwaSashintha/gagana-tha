'use client';

import { useParams } from 'next/navigation';
import { GrnDetailPage } from '@/features/grns/GrnPages';

export default function GrnDetailRoute() {
  const params = useParams<{ id: string }>();
  return <GrnDetailPage id={params.id} />;
}
