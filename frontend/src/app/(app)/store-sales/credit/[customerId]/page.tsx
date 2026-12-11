'use client';

import { useParams } from 'next/navigation';
import { CreditAccountPage } from '@/features/credit/CreditPages';

export default function CreditAccountRoute() {
  const params = useParams<{ customerId: string }>();
  return <CreditAccountPage customerId={params.customerId} />;
}
