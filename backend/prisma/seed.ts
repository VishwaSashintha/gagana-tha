import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { seedCouriers } from './seed-data/couriers';
import { seedLookups } from './seed-data/lookups';
import { seedPermissions } from './seed-data/permissions';
import { seedRoles } from './seed-data/roles';
import { seedSettingsAndNotifications } from './seed-data/settings';
import { seedLabelTemplates } from './seed-data/templates';

const prisma = new PrismaClient();

async function seedAdminUser(
  roleMap: Map<string, string>,
  mainBranchId: string,
): Promise<void> {
  const adminRoleId = roleMap.get('Administrator');
  if (!adminRoleId) {
    throw new Error('Administrator role was not seeded');
  }

  const email = process.env.SEED_ADMIN_EMAIL || 'admin@gaganatharu.lk';
  const password = process.env.SEED_ADMIN_PASSWORD || 'ChangeMeNow!123';
  const fullName = process.env.SEED_ADMIN_NAME || 'System Administrator';

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return;

  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  await prisma.user.create({
    data: {
      fullName,
      email,
      passwordHash,
      roleId: adminRoleId,
      branchId: mainBranchId,
      isActive: true,
      mustChangePassword: true,
      locale: 'en',
    },
  });
}

async function main(): Promise<void> {
  await seedPermissions(prisma);
  const roleMap = await seedRoles(prisma);
  const { mainBranchId } = await seedLookups(prisma);
  await seedCouriers(prisma);
  await seedLabelTemplates(prisma);
  await seedSettingsAndNotifications(prisma, roleMap);
  await seedAdminUser(roleMap, mainBranchId);
  console.log('Database seed completed successfully');
}

main()
  .catch((error) => {
    console.error('Seed failed:', error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
