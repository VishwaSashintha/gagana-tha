import { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { Financial } from '../decorators/financial.decorator';
import { FieldFilterInterceptor } from './field-filter.interceptor';
import { EnvelopedResult } from './response-envelope.interceptor';

class VariantSampleDto {
  id!: string;
  sku!: string;
  sellingPrice!: string;

  @Financial('products.view_cost')
  costPrice?: string;
}

class ProductSampleDto {
  id!: string;
  name!: string;
  variants!: VariantSampleDto[];
}

class SupplierSampleDto {
  id!: string;
  name!: string;

  @Financial('supplier_payments.view')
  outstanding?: string;

  @Financial('suppliers.view_bank')
  bankAccountNo?: string;
}

describe('FieldFilterInterceptor & @Financial', () => {
  const interceptor = new FieldFilterInterceptor();

  function buildData() {
    const v = new VariantSampleDto();
    v.id = 'v1';
    v.sku = 'SHIRT-M';
    v.sellingPrice = '1500.00';
    v.costPrice = '800.00';

    const p = new ProductSampleDto();
    p.id = 'p1';
    p.name = 'Shirt';
    p.variants = [v];

    const s = new SupplierSampleDto();
    s.id = 's1';
    s.name = 'ABC Textiles';
    s.outstanding = '25000.00';
    s.bankAccountNo = '0011223344';

    return new EnvelopedResult({ product: p, supplier: s }, { total: 1 });
  }

  function mockCtx(permissions: string[], isSystemAdmin = false): ExecutionContext {
    return {
      getType: () => 'http',
      switchToHttp: () => ({
        getRequest: () => ({
          user: {
            id: 'u1',
            isSystemAdmin,
            permissions,
          },
        }),
      }),
    } as unknown as ExecutionContext;
  }

  it('strips @Financial fields when user lacks required permissions', async () => {
    const next: CallHandler = { handle: () => of(buildData()) };
    const result = (await lastValueFrom(
      interceptor.intercept(mockCtx(['products.view', 'suppliers.view'], false), next),
    )) as EnvelopedResult<{
      product: { variants: Record<string, unknown>[] };
      supplier: Record<string, unknown>;
    }>;

    expect(result.data.product.variants[0].sellingPrice).toBe('1500.00');
    expect('costPrice' in result.data.product.variants[0]).toBe(false);
    expect('outstanding' in result.data.supplier).toBe(false);
    expect('bankAccountNo' in result.data.supplier).toBe(false);
  });

  it('keeps @Financial fields when user has matching permissions or is Administrator', async () => {
    const next: CallHandler = { handle: () => of(buildData()) };
    const partial = (await lastValueFrom(
      interceptor.intercept(mockCtx(['products.view_cost'], false), next),
    )) as EnvelopedResult<{
      product: { variants: Record<string, unknown>[] };
      supplier: Record<string, unknown>;
    }>;

    expect(partial.data.product.variants[0].costPrice).toBe('800.00');
    expect('outstanding' in partial.data.supplier).toBe(false);

    const admin = (await lastValueFrom(
      interceptor.intercept(mockCtx([], true), next),
    )) as EnvelopedResult<{
      product: { variants: Record<string, unknown>[] };
      supplier: Record<string, unknown>;
    }>;

    expect(admin.data.product.variants[0].costPrice).toBe('800.00');
    expect(admin.data.supplier.outstanding).toBe('25000.00');
    expect(admin.data.supplier.bankAccountNo).toBe('0011223344');
  });
});
