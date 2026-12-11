import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { BookingStatus, IntegrationType } from '@prisma/client';
import { Job } from 'bullmq';
import { PrismaService } from '../../prisma/prisma.service';
import { ConnectorRegistry } from '../couriers/connectors/registry';
import { QUEUE_NAMES } from '../jobs/queues';
import { TrackingSyncService } from './tracking-sync.service';

@Injectable()
export class TrackingPollService {
  private readonly logger = new Logger(TrackingPollService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly trackingSyncService: TrackingSyncService,
  ) {}

  @Cron('*/15 * * * *')
  async runPollCron(): Promise<void> {
    if (process.env.WORKER !== 'true') {
      return;
    }
    await this.pollActiveShipments();
  }

  async pollActiveShipments(): Promise<{
    polled: number;
    eventsAdded: number;
    errors: number;
  }> {
    const shipments = await this.prisma.shipment.findMany({
      where: {
        isActive: true,
        dispatchType: IntegrationType.API,
        bookingStatus: BookingStatus.CONFIRMED,
        waybillNumber: { not: null },
        courier: { isActive: true, connectorKey: { not: null } },
        order: {
          deletedAt: null,
          status: { notIn: ['DELIVERED', 'RETURNED', 'CANCELLED'] },
        },
      },
      include: {
        courier: { select: { connectorKey: true } },
      },
      take: 250,
    });

    let polled = 0;
    let eventsAdded = 0;
    let errors = 0;

    for (const s of shipments) {
      const connector = this.registry.find(s.courier.connectorKey);
      if (!connector || !connector.capabilities.tracking) {
        continue;
      }

      try {
        const res = await this.trackingSyncService.syncShipmentTracking(s.id, null);
        polled += 1;
        eventsAdded += res.added;
      } catch (err) {
        errors += 1;
        this.logger.warn(
          `Tracking poll failed for shipment ${s.id}: ${(err as Error).message}`,
        );
      }
    }

    return { polled, eventsAdded, errors };
  }
}

@Processor(QUEUE_NAMES.TRACKING_POLL)
export class TrackingPollProcessor extends WorkerHost {
  constructor(private readonly trackingPollService: TrackingPollService) {
    super();
  }

  async process(_job: Job): Promise<{
    polled: number;
    eventsAdded: number;
    errors: number;
  }> {
    if (process.env.WORKER !== 'true') {
      return { polled: 0, eventsAdded: 0, errors: 0 };
    }
    return this.trackingPollService.pollActiveShipments();
  }
}
