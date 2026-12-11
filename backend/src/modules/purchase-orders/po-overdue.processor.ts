import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { GrnStatus, PoStatus } from '@prisma/client';
import { Job } from 'bullmq';
import { formatMoney, toDecimal } from '../../common/utils/money';
import { colomboDateString, parseDateOnly } from '../../common/utils/time';
import { PrismaService } from '../../prisma/prisma.service';
import { QUEUE_NAMES } from '../jobs/queues';
import { NotificationsService } from '../notifications/notifications.service';

@Injectable()
export class PoOverdueService {
  private readonly logger = new Logger(PoOverdueService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
  ) {}

  async scanAndNotify(): Promise<{ overduePos: number; overduePayables: number }> {
    const todayStr = colomboDateString();
    const todayDate = parseDateOnly(todayStr);

    const overduePos = await this.prisma.purchaseOrder.findMany({
      where: {
        expectedDate: { lt: todayDate },
        status: {
          in: [PoStatus.APPROVED, PoStatus.SENT, PoStatus.PARTIALLY_RECEIVED],
        },
      },
      include: { supplier: { select: { name: true } } },
    });

    for (const po of overduePos) {
      await this.notificationsService.emit(
        'PO_OVERDUE',
        { useRule: true },
        {
          title: `Purchase order ${po.poNumber} is overdue`,
          body: `Supplier: ${po.supplier.name}, expected ${po.expectedDate?.toISOString().slice(0, 10) ?? ''}`,
          entityType: 'purchase_order',
          entityId: po.id,
          severity: 'WARN',
        },
        `po-overdue:${po.id}:${todayStr}`,
      );
    }

    const postedGrns = await this.prisma.grn.findMany({
      where: { status: GrnStatus.POSTED },
      include: {
        supplier: {
          select: {
            id: true,
            name: true,
            paymentTerms: { select: { days: true } },
          },
        },
        paymentAllocations: { select: { amount: true } },
      },
    });

    let overduePayables = 0;
    const todayMs = todayDate.getTime();
    for (const grn of postedGrns) {
      const termDays = grn.supplier.paymentTerms?.days ?? 0;
      const dueMs = grn.receivedDate.getTime() + termDays * 86_400_000;
      if (dueMs >= todayMs) continue;

      const paid = grn.paymentAllocations.reduce(
        (acc, a) => acc.plus(toDecimal(a.amount)),
        toDecimal(0),
      );
      const outstanding = toDecimal(grn.payableAmount).minus(paid);
      if (outstanding.lte(0)) continue;

      overduePayables += 1;
      await this.notificationsService.emit(
        'SUPPLIER_PAYMENT_DUE',
        { useRule: true },
        {
          title: `Supplier payment due for ${grn.grnNumber}`,
          body: `Supplier ${grn.supplier.name} has LKR ${formatMoney(outstanding)} overdue`,
          entityType: 'grn',
          entityId: grn.id,
          severity: 'WARN',
        },
        `supplier-due:${grn.id}:${todayStr}`,
      );
    }

    if (overduePos.length > 0 || overduePayables > 0) {
      this.logger.log(
        `PO/Payable overdue scan: ${overduePos.length} POs, ${overduePayables} GRNs`,
      );
    }

    return { overduePos: overduePos.length, overduePayables };
  }
}

@Processor(QUEUE_NAMES.PO_OVERDUE)
export class PoOverdueProcessor extends WorkerHost {
  constructor(private readonly poOverdueService: PoOverdueService) {
    super();
  }

  async process(_job: Job): Promise<unknown> {
    return this.poOverdueService.scanAndNotify();
  }
}
