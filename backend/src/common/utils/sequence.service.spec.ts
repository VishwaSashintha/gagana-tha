import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { formatSequenceNumber, SequenceService } from './sequence.service';

describe('SequenceService', () => {
  it('formats sequence values with padding and optional year', () => {
    expect(formatSequenceNumber('GT-ORD-', 125n, 6, false)).toBe('GT-ORD-000125');
    expect(formatSequenceNumber('GT', 1n, 8, false)).toBe('GT00000001');
    expect(formatSequenceNumber('GT-INV-', 42n, 6, true, '2026')).toBe(
      'GT-INV-2026-000042',
    );
  });

  it('produces 100 unique sequential numbers under concurrent parallel calls', async () => {
    let nextValue = 1n;
    let lock = Promise.resolve();

    const executeRowLockedUpdate = async () => {
      const prev = lock;
      let release!: () => void;
      lock = new Promise<void>((resolve) => {
        release = resolve;
      });
      await prev;
      try {
        // Simulate async DB roundtrip while holding the row lock
        await new Promise((r) => setTimeout(r, 1));
        const issued = nextValue;
        nextValue += 1n;
        return [
          {
            prefix: 'GT-ORD-',
            padding: 6,
            include_year: false,
            issued_value: issued,
          },
        ];
      } finally {
        release();
      }
    };

    const mockPrisma = {
      $transactionWithRetry: async <T>(
        fn: (tx: Prisma.TransactionClient) => Promise<T>,
      ): Promise<T> => {
        const tx = {
          $queryRaw: () => executeRowLockedUpdate(),
        } as unknown as Prisma.TransactionClient;
        return fn(tx);
      },
    } as unknown as PrismaService;

    const service = new SequenceService(mockPrisma);

    const results = await Promise.all(
      Array.from({ length: 100 }, () => service.next('ORDER')),
    );

    expect(new Set(results).size).toBe(100);
    const sorted = [...results].sort();
    expect(sorted[0]).toBe('GT-ORD-000001');
    expect(sorted[99]).toBe('GT-ORD-000100');
  });

  it('throws NOT_FOUND if sequence key does not exist', async () => {
    const mockPrisma = {
      $transactionWithRetry: async <T>(
        fn: (tx: Prisma.TransactionClient) => Promise<T>,
      ): Promise<T> => {
        const tx = {
          $queryRaw: async () => [],
        } as unknown as Prisma.TransactionClient;
        return fn(tx);
      },
    } as unknown as PrismaService;

    const service = new SequenceService(mockPrisma);
    await expect(service.next('UNKNOWN')).rejects.toThrow(
      "Number sequence 'UNKNOWN' not found",
    );
  });
});
