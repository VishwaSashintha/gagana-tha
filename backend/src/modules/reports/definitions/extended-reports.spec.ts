import { REPORT_KEYS } from '../../../common/constants/permissions';
import { AuthUser } from '../../../common/decorators/current-user.decorator';
import { ReportRegistryService } from '../report-registry.service';
import { ExtendedReportsService } from './extended-reports.service';
import { FinancialReportsService } from './financial-reports.service';
import { OperationalReportsService } from './operational-reports.service';

const adminActor: AuthUser = {
  id: 'u-1',
  email: 'admin@gt.lk',
  fullName: 'Admin',
  roleId: 'r-1',
  roleName: 'Administrator',
  isSystemAdmin: true,
  branchId: 'b-1',
  tokenVersion: 1,
  permissions: ['*'],
};

describe('ExtendedReportsService (Batch C) & Full 26-Report Catalog Coverage', () => {
  it('registers all 26 REPORT_KEYS across Batch A, B, and C cleanly', () => {
    const registry = new ReportRegistryService();
    const ops = new OperationalReportsService({} as never, registry);
    const fin = new FinancialReportsService({} as never, registry);
    const ext = new ExtendedReportsService(
      {} as never,
      registry,
      {} as never,
      {} as never,
    );

    ops.onModuleInit();
    fin.onModuleInit();
    ext.onModuleInit();

    const registeredKeys = registry.listForUser(adminActor).map((r) => r.key);
    expect(registeredKeys).toHaveLength(REPORT_KEYS.length);
    for (const key of REPORT_KEYS) {
      expect(registeredKeys).toContain(key);
    }
  });

  it('computes leads conversion and post-call return metrics accurately', async () => {
    const prisma = {
      order: {
        findMany: jest.fn().mockResolvedValue([
          {
            status: 'DELIVERED',
            isLead: true,
            confirmationRecorded: true,
            callAttemptCount: 2,
            leadSource: { name: 'WhatsApp' },
            followupStatus: { code: 'CUSTOMER_CONFIRMED' },
            assignedToUser: { fullName: 'Agent A' },
            callAttempts: [
              { outcome: { countsAsUnanswered: true } },
              { outcome: { countsAsUnanswered: false } },
            ],
            codRecord: { courierCollectionStatus: 'COLLECTED' },
          },
          {
            status: 'CANCELLED',
            isLead: true,
            confirmationRecorded: false,
            callAttemptCount: 1,
            leadSource: { name: 'WhatsApp' },
            followupStatus: { code: 'NOT_INTERESTED' },
            assignedToUser: { fullName: 'Agent A' },
            callAttempts: [{ outcome: { countsAsUnanswered: false } }],
            codRecord: null,
          },
        ]),
      },
    };

    const registry = new ReportRegistryService();
    const ext = new ExtendedReportsService(
      prisma as never,
      registry,
      {} as never,
      {} as never,
    );
    ext.onModuleInit();

    const res = await registry.execute('leads', {}, adminActor);
    expect(res.result.rows[0]).toMatchObject({
      group: 'WhatsApp',
      created: 2,
      confirmed: 1,
      lost: 1,
      conversionRate: 50,
      avgAttemptsToConfirm: 2,
    });
  });
});
