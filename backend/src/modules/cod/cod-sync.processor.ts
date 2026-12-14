import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { IntegrationType } from '@prisma/client';
import { Job } from 'bullmq';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { CouriersService } from '../couriers/couriers.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { CodService } from './cod.service';

export interface CodSyncJobPayload {
  courierId?: string;
  triggeredBy?: string;
  since?: string;
}

@Injectable()
export class CodSyncWorkerService {
  private readonly logger = new Logger(CodSyncWorkerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly couriersService: CouriersService,
    private readonly codService: CodService,
  ) {}

  async syncSettlements(payload: CodSyncJobPayload): Promise<{
    couriersChecked: number;
    settlementsImported: number;
  }> {
    const couriers = await this.prisma.courier.findMany({
      where: {
        isActive: true,
        integrationType: IntegrationType.API,
        connectorKey: { not: null },
        ...(payload.courierId ? { id: payload.courierId } : {}),
      },
    });

    const systemActor = await this.resolveSystemActor(payload.triggeredBy);
    const since = payload.since
      ? new Date(payload.since)
      : new Date(Date.now() - 14 * 86_400_000);

    let couriersChecked = 0;
    let settlementsImported = 0;

    for (const courier of couriers) {
      if (!courier.connectorKey) continue;
      if (!courier.credentialsEnc) continue;
      const connector = this.registry.find(courier.connectorKey);
      if (!connector) continue;
      if (!connector.capabilities.codSettlement) continue;

      couriersChecked += 1;
      try {
        const creds = this.couriersService.decryptCredentials(courier);
        const rows = await connector.getCodSettlements(creds, since);
        if (rows.length === 0) continue;

        const grouped = new Map<
          string,
          { settlementDate: string; items: Array<{ waybill: string; amount: string }> }
        >();
        for (const row of rows) {
          const existingGroup = grouped.get(row.settlementRef) ?? {
            settlementDate: row.settlementDate.slice(0, 10),
            items: [],
          };
          existingGroup.items.push({
            waybill: row.waybill,
            amount: row.settled,
          });
          grouped.set(row.settlementRef, existingGroup);
        }

        for (const [settlementRef, group] of grouped.entries()) {
          const existingSettlement = await this.prisma.codSettlement.findFirst({
            where: { courierId: courier.id, settlementRef },
            select: { id: true },
          });
          if (existingSettlement) continue;

          if (!systemActor) continue;
          await this.codService.createSettlement(
            {
              courierId: courier.id,
              settlementRef,
              settlementDate: group.settlementDate,
              items: group.items,
              notes: `Auto-synced via ${courier.connectorKey}`,
            },
            systemActor,
          );
          settlementsImported += 1;
        }
      } catch (err) {
        this.logger.warn(
          `COD sync failed for courier ${courier.code}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return { couriersChecked, settlementsImported };
  }

  private async resolveSystemActor(triggeredBy?: string): Promise<AuthUser | null> {
    const user = triggeredBy
      ? await this.prisma.user.findUnique({
          where: { id: triggeredBy },
          select: { id: true, email: true, fullName: true, roleId: true, branchId: true },
        })
      : await this.prisma.user.findFirst({
          where: { isActive: true, deletedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { id: true, email: true, fullName: true, roleId: true, branchId: true },
        });
    if (!user) return null;

    return {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      roleId: user.roleId,
      roleName: 'System',
      isSystemAdmin: true,
      branchId: user.branchId,
      tokenVersion: 1,
      permissions: ['*'],
    };
  }
}

@Processor(QUEUE_NAMES.COD_SYNC)
export class CodSyncProcessor extends WorkerHost {
  constructor(private readonly workerService: CodSyncWorkerService) {
    super();
  }

  async process(job: Job<CodSyncJobPayload>): Promise<unknown> {
    if (process.env.WORKER !== 'true') {
      return { skipped: true };
    }
    return this.workerService.syncSettlements(job.data ?? {});
  }
}
