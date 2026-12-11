import { MovementType } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { ImportsService } from './imports.service';

const importer: AuthUser = {
  id: 'u-imp',
  email: 'importer@gt.lk',
  fullName: 'Importer',
  roleId: 'r-1',
  roleName: 'Admin',
  isSystemAdmin: false,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['products.import'],
};

describe('ImportsService (IMP-01..05)', () => {
  it('IMP-01/02 detects duplicate SKUs, negative prices, and unknown categories in CSV upload', async () => {
    const csv = [
      'name,productType,baseSku,category,sku,sellingPrice,openingStock',
      'Shirt A,SIMPLE,SHIRT-A,Apparel,SKU-A,2500,5',
      'Shirt B,SIMPLE,SHIRT-B,MissingCat,SKU-A,-10,0',
    ].join('\n');

    const prisma = {
      product: { findMany: jest.fn().mockResolvedValue([]) },
      productVariant: { findMany: jest.fn().mockResolvedValue([]) },
      productCategory: {
        findMany: jest.fn().mockResolvedValue([{ id: 'c-1', name: 'Apparel' }]),
      },
      attribute: { findMany: jest.fn().mockResolvedValue([]) },
      importJob: {
        create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
          Promise.resolve({
            ...data,
            committedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          }),
        ),
      },
    };
    const storage = { putObject: jest.fn().mockResolvedValue(undefined) };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };

    const service = new ImportsService(
      prisma as never,
      storage as never,
      {} as never,
      {} as never,
      audit as never,
    );

    const job = await service.uploadAndValidate(
      {
        originalname: 'products.csv',
        mimetype: 'text/csv',
        buffer: Buffer.from(csv, 'utf8'),
      } as Express.Multer.File,
      'PRODUCTS',
      importer,
    );

    expect(job.status).toBe('VALIDATED');
    expect(job.totalRows).toBe(2);
    expect(job.validRows).toBe(1);
    expect(job.errorRows).toBe(1);
    expect(job.report).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ line: 3, field: 'sku', duplicateOf: 'line:2' }),
        expect.objectContaining({ line: 3, field: 'sellingPrice' }),
        expect.objectContaining({ line: 3, field: 'category' }),
      ]),
    );
  });

  it('IMP-03 rejects commit with errors when skipInvalid=false and commits atomic OPENING_STOCK when valid', async () => {
    const validCsv = [
      'name,productType,baseSku,sku,sellingPrice,costPrice,openingStock',
      'Kurta,SIMPLE,KURTA-1,KURTA-1-S,3200,1800,10',
    ].join('\n');

    const tx = {
      productCategory: { findMany: jest.fn().mockResolvedValue([]) },
      attribute: { findMany: jest.fn().mockResolvedValue([]) },
      product: { create: jest.fn().mockResolvedValue({ id: 'prod-1' }) },
      productVariant: { create: jest.fn().mockResolvedValue({ id: 'var-1' }) },
      productAttribute: { create: jest.fn() },
      importJob: {
        update: jest.fn().mockResolvedValue({
          id: 'job-2',
          importType: 'PRODUCTS',
          status: 'COMMITTED',
          fileKey: 'imports/products/job-2.csv',
          totalRows: 1,
          validRows: 1,
          errorRows: 0,
          report: [],
          committedAt: new Date(),
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
    };
    const prisma = {
      importJob: {
        findUnique: jest
          .fn()
          .mockResolvedValueOnce({
            id: 'job-1',
            importType: 'PRODUCTS',
            status: 'VALIDATED',
            fileKey: 'imports/products/job-1.csv',
            report: [{ line: 2, field: 'sku', message: 'Duplicate' }],
          })
          .mockResolvedValueOnce({
            id: 'job-2',
            importType: 'PRODUCTS',
            status: 'VALIDATED',
            fileKey: 'imports/products/job-2.csv',
            report: [],
          }),
      },
      $transactionWithRetry: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
        fn(tx),
      ),
    };
    const storage = {
      getObjectBuffer: jest.fn().mockResolvedValue(Buffer.from(validCsv, 'utf8')),
    };
    const sequence = { next: jest.fn().mockResolvedValue('GT00000001') };
    const stock = { recordMovement: jest.fn().mockResolvedValue({}) };
    const audit = { log: jest.fn().mockResolvedValue(undefined) };

    const service = new ImportsService(
      prisma as never,
      storage as never,
      sequence as never,
      stock as never,
      audit as never,
    );

    await expect(
      service.commit('job-1', { skipInvalid: false }, importer),
    ).rejects.toMatchObject({ code: ErrorCodes.VALIDATION_ERROR });

    const committed = await service.commit('job-2', { skipInvalid: false }, importer);
    expect(committed.status).toBe('COMMITTED');
    expect(stock.recordMovement).toHaveBeenCalledWith(
      expect.objectContaining({
        variantId: 'var-1',
        movementType: MovementType.OPENING_STOCK,
        referenceType: 'ImportJob',
        referenceId: 'job-2',
      }),
      tx,
    );
  });
});
