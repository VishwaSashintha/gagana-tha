'use client';

import { useParams } from 'next/navigation';
import { ShiftDetailPage } from '@/features/pos/ShiftPages';

export default function ShiftDetailRoute() {
  const params = useParams<{ id: string }>();
  return <ShiftDetailPage shiftId={params.id} />;
}
