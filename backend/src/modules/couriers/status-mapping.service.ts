import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { StatusMappingItemDto } from './dto/couriers.dto';

export interface ResolvedCourierStatus {
  mappingId: string;
  courierStatus: string;
  gtStatusCode: string | null;
  isMapped: boolean;
}

@Injectable()
export class StatusMappingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async list(courierId: string) {
    const courier = await this.prisma.courier.findUnique({
      where: { id: courierId },
      select: { id: true },
    });
    if (!courier) {
      throw AppError.notFound(`Courier ${courierId} not found`);
    }

    return this.prisma.courierStatusMapping.findMany({
      where: { courierId },
      orderBy: [
        { isReviewed: 'asc' },
        { occurrenceCount: 'desc' },
        { lastSeenAt: 'desc' },
      ],
      include: {
        gtStatus: { select: { code: true, label: true, stage: true, color: true } },
      },
    });
  }

  async upsertMappings(
    courierId: string,
    mappings: StatusMappingItemDto[],
    actorUserId: string,
  ) {
    const courier = await this.prisma.courier.findUnique({
      where: { id: courierId },
      select: { id: true, name: true },
    });
    if (!courier) {
      throw AppError.notFound(`Courier ${courierId} not found`);
    }

    const requestedCodes = Array.from(
      new Set(
        mappings
          .map((m) => m.gtStatusCode?.trim())
          .filter((code): code is string => Boolean(code)),
      ),
    );

    if (requestedCodes.length > 0) {
      const validStatuses = await this.prisma.orderStatusConfig.findMany({
        where: { code: { in: requestedCodes } },
        select: { code: true },
      });
      const validSet = new Set(validStatuses.map((s) => s.code));
      for (const code of requestedCodes) {
        if (!validSet.has(code)) {
          throw AppError.validation(`Unknown GT status code '${code}'`, [
            { field: 'gtStatusCode', message: `Invalid status code ${code}` },
          ]);
        }
      }
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      for (const item of mappings) {
        const normalizedStatus = item.courierStatus.trim();
        if (!normalizedStatus) continue;
        const gtStatusCode = item.gtStatusCode ? item.gtStatusCode.trim() : null;

        const existing = await tx.courierStatusMapping.findFirst({
          where: {
            courierId,
            courierStatus: { equals: normalizedStatus, mode: 'insensitive' },
          },
        });

        if (existing) {
          await tx.courierStatusMapping.update({
            where: { id: existing.id },
            data: {
              courierStatus: normalizedStatus,
              gtStatusCode,
              isReviewed: true,
            },
          });
        } else {
          await tx.courierStatusMapping.create({
            data: {
              courierId,
              courierStatus: normalizedStatus,
              gtStatusCode,
              isReviewed: true,
              occurrenceCount: 0,
            },
          });
        }
      }

      await this.auditService.log(
        {
          userId: actorUserId,
          action: 'COURIER_STATUS_MAPPINGS_UPDATED',
          entityType: 'Courier',
          entityId: courierId,
          after: { count: mappings.length },
        },
        tx,
      );
    });

    return this.list(courierId);
  }

  async resolveStatus(
    courierId: string,
    rawStatus: string,
    courierName?: string,
    tx?: Prisma.TransactionClient,
  ): Promise<ResolvedCourierStatus> {
    const client = tx ?? this.prisma;
    const trimmed = rawStatus.trim();
    const now = new Date();

    const existing = await client.courierStatusMapping.findFirst({
      where: {
        courierId,
        courierStatus: { equals: trimmed, mode: 'insensitive' },
      },
    });

    if (existing) {
      await client.courierStatusMapping.update({
        where: { id: existing.id },
        data: {
          occurrenceCount: { increment: 1 },
          lastSeenAt: now,
        },
      });

      if (!existing.gtStatusCode) {
        await this.notificationsService.emit(
          'COURIER_STATUS_UNMAPPED',
          { useRule: true },
          {
            title: `Unmapped courier status: ${trimmed}`,
            body: `Courier ${courierName ?? courierId} sent status "${trimmed}" with no GT mapping`,
            entityType: 'Courier',
            entityId: courierId,
            severity: 'WARN',
          },
          `courier-unmapped-${courierId}-${trimmed.toLowerCase()}`,
          tx,
        );
      }

      return {
        mappingId: existing.id,
        courierStatus: existing.courierStatus,
        gtStatusCode: existing.gtStatusCode,
        isMapped: Boolean(existing.gtStatusCode),
      };
    }

    const created = await client.courierStatusMapping.create({
      data: {
        courierId,
        courierStatus: trimmed,
        gtStatusCode: null,
        isReviewed: false,
        occurrenceCount: 1,
        firstSeenAt: now,
        lastSeenAt: now,
      },
    });

    await this.notificationsService.emit(
      'COURIER_STATUS_UNMAPPED',
      { useRule: true },
      {
        title: `New unmapped courier status: ${trimmed}`,
        body: `Courier ${courierName ?? courierId} reported unmapped status "${trimmed}"`,
        entityType: 'Courier',
        entityId: courierId,
        severity: 'WARN',
      },
      `courier-unmapped-${courierId}-${trimmed.toLowerCase()}`,
      tx,
    );

    return {
      mappingId: created.id,
      courierStatus: created.courierStatus,
      gtStatusCode: null,
      isMapped: false,
    };
  }
}
