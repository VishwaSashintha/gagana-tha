import { PrismaClient } from '@prisma/client';
import { PERMISSION_CATALOG } from '../../src/common/constants/permissions';

export async function seedPermissions(prisma: PrismaClient): Promise<void> {
  for (const perm of PERMISSION_CATALOG) {
    await prisma.permission.upsert({
      where: { key: perm.key },
      update: {
        module: perm.module,
        action: perm.action,
        description: perm.description,
        isFinancial: perm.isFinancial,
      },
      create: {
        key: perm.key,
        module: perm.module,
        action: perm.action,
        description: perm.description,
        isFinancial: perm.isFinancial,
      },
    });
  }
}
