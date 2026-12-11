'use client';

import { useParams } from 'next/navigation';
import { ProductDetailPage } from '@/features/products/ProductDetailPage';

export default function ProductDetailRoute() {
  const params = useParams<{ id: string }>();
  return <ProductDetailPage id={params.id} />;
}
