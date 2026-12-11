'use client';

import { Suspense } from 'react';
import { ProductLabelsPage } from '@/features/products/ProductLabelsPage';
import { SkeletonTable } from '@/components/feedback';

export default function ProductLabelsRoute() {
  return <Suspense fallback={<SkeletonTable rows={5} />}><ProductLabelsPage /></Suspense>;
}
