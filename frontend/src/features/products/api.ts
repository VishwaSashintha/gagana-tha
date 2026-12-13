import { useQuery } from '@tanstack/react-query';
import type { components, operations } from '@/types/api.generated';
import { api, type PaginatedResponse } from '@/lib/api/client';
import { queryKeys } from '@/lib/api/query-keys';

export type CreateProductRequest = components['schemas']['CreateProductDto'];
export type CreateVariantRequest = components['schemas']['CreateVariantInputDto'];
export type UpdateProductRequest = components['schemas']['UpdateProductDto'];
export type GenerateVariantsRequest = components['schemas']['GenerateVariantsDto'];
export type ProductListQuery = NonNullable<operations['ProductsController_list']['parameters']['query']>;

export interface ProductListRow {
  id: string;
  name: string;
  productType: 'SIMPLE' | 'VARIABLE';
  baseSku: string;
  category?: { id: string; name: string } | null;
  imageUrl?: string | null;
  unitOfMeasure: string;
  status: string;
  version: number;
  variantCount: number;
  totalStock: number;
  priceRange: { min: number; max: number };
  isLowStock: boolean;
  createdAt: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  sku: string;
  barcode?: string | null;
  costPrice?: number;
  sellingPrice: number;
  minStock: number;
  currentStock: number;
  reservedStock: number;
  availableStock: number;
  label?: string | null;
  showInPos: boolean;
  status: string;
  isDefault: boolean;
  version: number;
  attributeValues?: Array<{
    attribute?: { id: string; name: string };
    attributeValue?: { id: string; value: string };
  }>;
}

export interface ProductRecord {
  id: string;
  name: string;
  productType: 'SIMPLE' | 'VARIABLE';
  baseSku: string;
  categoryId?: string | null;
  category?: { id: string; name: string } | null;
  description?: string | null;
  imageUrl?: string | null;
  unitOfMeasure: string;
  defaultSupplierId?: string | null;
  showInPos: boolean;
  status: string;
  version: number;
  productAttributes: Array<{
    attributeId: string;
    attribute: {
      id: string;
      name: string;
      values: Array<{ id: string; value: string; sortOrder: number }>;
    };
  }>;
  variants: ProductVariant[];
}

export interface GeneratedCombination {
  key: string;
  label: string;
  sku: string;
  attributeValueIds: string[];
  costPrice?: number;
  sellingPrice?: number;
  minStock?: number;
  skuExists: boolean;
}

export interface ProductHistory {
  priceHistory: Array<Record<string, unknown> & {
    id: string;
    changedAt: string;
    variant?: { sku: string; label?: string | null };
    oldPrice: number;
    newPrice: number;
  }>;
  costHistory?: Array<Record<string, unknown> & {
    id: string;
    changedAt: string;
    variant?: { sku: string; label?: string | null };
    oldCost: number;
    newCost: number;
  }>;
  stockMovements: Array<Record<string, unknown> & {
    id: string;
    createdAt: string;
    variant?: { sku: string; label?: string | null };
    movementType: string;
    quantity: number;
    balanceAfter: number;
  }>;
  edits: Array<Record<string, unknown> & {
    id: string;
    occurredAt: string;
    action: string;
    user?: { fullName?: string | null };
  }>;
}

export function useProducts(query: ProductListQuery) {
  return useQuery({
    queryKey: queryKeys.products.list(query as Record<string, unknown>),
    queryFn: () =>
      api.get<PaginatedResponse<ProductListRow>>('/products', query as Record<string, unknown>),
    staleTime: 15_000,
  });
}

export function useProduct(id: string) {
  return useQuery({
    queryKey: queryKeys.products.detail(id),
    queryFn: () => api.get<ProductRecord>(`/products/${encodeURIComponent(id)}`),
    enabled: Boolean(id),
  });
}
