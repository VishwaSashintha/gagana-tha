import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import * as argon2 from 'argon2';
import { seedCouriers } from './seed-data/couriers';
import { seedLookups } from './seed-data/lookups';
import { seedPermissions } from './seed-data/permissions';
import { seedRoles } from './seed-data/roles';
import { seedSettingsAndNotifications } from './seed-data/settings';
import { seedLabelTemplates } from './seed-data/templates';
import {
  canRunProductionBootstrap,
  canRunSeed,
  shouldPreserveExistingAdmin,
} from './seed-security';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required');
}
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function seedAdminUser(
  roleMap: Map<string, string>,
  mainBranchId: string,
  roleName: 'Super Admin' | 'Administrator',
  email: string,
  password: string,
  fullName: string,
  preserveExisting: boolean,
): Promise<void> {
  const roleId = roleMap.get(roleName);
  if (!roleId) {
    throw new Error(`${roleName} role was not seeded`);
  }

  const existing = await prisma.user.findUnique({ where: { email } });
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
  if (existing) {
    if (preserveExisting) {
      await prisma.user.update({
        where: { id: existing.id },
        data: {
          fullName,
          email,
          roleId,
          isActive: true,
        },
      });
      return;
    }
    await prisma.user.update({
      where: { id: existing.id },
      data: {
        fullName,
        email,
        passwordHash,
        roleId,
        isActive: true,
        mustChangePassword: false,
        failedLoginCount: 0,
        lockedUntil: null,
        tokenVersion: { increment: 1 },
      },
    });
    return;
  }
  await prisma.user.create({
    data: {
      fullName,
      email,
      passwordHash,
      roleId,
      branchId: mainBranchId,
      isActive: true,
      mustChangePassword: false,
      locale: 'en',
    },
  });
}

async function main(): Promise<void> {
  if (!canRunSeed(process.env.NODE_ENV, process.env.SEED_ADMIN_BOOTSTRAP_ENABLED)) {
    throw new Error(
      'Production seeding is disabled. Set SEED_ADMIN_BOOTSTRAP_ENABLED=true only for explicit first-time bootstrap.',
    );
  }

  const superAdminEmail = process.env.SEED_SUPER_ADMIN_EMAIL?.trim();
  const superAdminPassword = process.env.SEED_SUPER_ADMIN_PASSWORD;
  const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim();
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (!superAdminEmail) {
    throw new Error('SEED_SUPER_ADMIN_EMAIL must be configured before seeding');
  }
  if (!superAdminPassword || superAdminPassword.length < 10) {
    throw new Error(
      'SEED_SUPER_ADMIN_PASSWORD must be configured with at least 10 characters before seeding',
    );
  }
  if (!adminEmail) {
    throw new Error('SEED_ADMIN_EMAIL must be configured before seeding');
  }
  if (!adminPassword || adminPassword.length < 10) {
    throw new Error(
      'SEED_ADMIN_PASSWORD must be configured with at least 10 characters before seeding',
    );
  }

  if (process.env.NODE_ENV === 'production') {
    const existingAdmins = await prisma.user.findMany({
      where: {
        email: { in: [superAdminEmail, adminEmail] },
        deletedAt: null,
      },
      select: { id: true },
    });
    if (
      !canRunProductionBootstrap(
        process.env.NODE_ENV,
        process.env.SEED_ADMIN_BOOTSTRAP_ENABLED,
        existingAdmins.length,
      )
    ) {
      throw new Error(
        'Production administrator bootstrap has already run or is not explicitly enabled',
      );
    }
  }

  await seedPermissions(prisma);
  const roleMap = await seedRoles(prisma);
  const { mainBranchId } = await seedLookups(prisma);
  await seedCouriers(prisma);
  await seedLabelTemplates(prisma);
  await seedSettingsAndNotifications(prisma, roleMap);
  await seedAdminUser(
    roleMap,
    mainBranchId,
    'Super Admin',
    superAdminEmail,
    superAdminPassword,
    process.env.SEED_SUPER_ADMIN_NAME || 'Super Admin',
    shouldPreserveExistingAdmin(process.env.NODE_ENV),
  );
  await seedAdminUser(
    roleMap,
    mainBranchId,
    'Administrator',
    adminEmail,
    adminPassword,
    process.env.SEED_ADMIN_NAME || 'Administrator',
    shouldPreserveExistingAdmin(process.env.NODE_ENV),
  );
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
