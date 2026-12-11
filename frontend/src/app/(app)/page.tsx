'use client';

import { Suspense } from 'react';
import { SkeletonKpiGrid } from '@/components/feedback';
import { DashboardPage } from '@/features/dashboard/DashboardPage';

export default function DashboardRoute() {
  return (
    <Suspense fallback={<SkeletonKpiGrid count={8} />}>
      <DashboardPage />
    </Suspense>
  );
}
