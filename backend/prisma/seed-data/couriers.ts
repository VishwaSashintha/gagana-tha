import { IntegrationType, Prisma, PrismaClient } from '@prisma/client';

export async function seedCouriers(prisma: PrismaClient): Promise<void> {
  const couriers = [
    {
      name: 'Royal Express',
      code: 'ROYAL_EXPRESS',
      integrationType: IntegrationType.API,
      connectorKey: 'royal_express',
      isActive: true,
      isDefault: true,
      supportsCod: true,
      defaultCharge: new Prisma.Decimal('450.00'),
      trackingUrlTemplate: 'https://www.royalexpress.lk/trackyourparcel.html',
      sortOrder: 1,
    },
    {
      name: 'Mock Courier',
      code: 'MOCK',
      integrationType: IntegrationType.API,
      connectorKey: 'mock',
      isActive: false,
      isDefault: false,
      supportsCod: true,
      defaultCharge: new Prisma.Decimal('350.00'),
      sortOrder: 2,
    },
    {
      name: 'Domex',
      code: 'DOMEX',
      integrationType: IntegrationType.MANUAL,
      connectorKey: null,
      isActive: false,
      isDefault: false,
      supportsCod: true,
      sortOrder: 3,
    },
    {
      name: 'Koombiyo',
      code: 'KOOMBIYO',
      integrationType: IntegrationType.MANUAL,
      connectorKey: null,
      isActive: false,
      isDefault: false,
      supportsCod: true,
      sortOrder: 4,
    },
    {
      name: 'CityPak',
      code: 'CITYPAK',
      integrationType: IntegrationType.MANUAL,
      connectorKey: null,
      isActive: false,
      isDefault: false,
      supportsCod: true,
      sortOrder: 5,
    },
    {
      name: 'Sri Lanka Post',
      code: 'SL_POST',
      integrationType: IntegrationType.MANUAL,
      connectorKey: null,
      isActive: true,
      isDefault: false,
      supportsCod: true,
      trackingUrlTemplate: '',
      sortOrder: 6,
    },
  ];

  for (const c of couriers) {
    await prisma.courier.upsert({
      where: { code: c.code },
      update: {},
      create: c,
    });
  }
}
