'use client';

import { useParams } from 'next/navigation';
import { StaffFormPage } from '@/features/staff/StaffPages';

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return <StaffFormPage userId={id} />;
}
