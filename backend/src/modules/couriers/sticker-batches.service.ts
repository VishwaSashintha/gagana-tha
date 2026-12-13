import { HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { CreateStickerBatchDto, UpdateStickerBatchDto } from './dto/sticker-batches.dto';

const MAX_STICKER_NUMBER = 9_223_372_036_854_775_806n;

@Injectable()
export class StickerBatchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async list() {
    const batches = await this.prisma.stickerBatch.findMany({
      include: { courier: { select: { id: true, name: true, code: true } } },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
    return batches.map((batch) => ({
      id: batch.id,
      courierId: batch.courierId,
      courier: batch.courier,
      startNumber: batch.startNumber.toString(),
      endNumber: batch.endNumber.toString(),
      nextNumber: batch.nextNumber.toString(),
      remaining: (batch.endNumber - batch.nextNumber + 1n > 0n
        ? batch.endNumber - batch.nextNumber + 1n
        : 0n
      ).toString(),
      isActive: batch.isActive,
      createdAt: batch.createdAt.toISOString(),
    }));
  }

  async getStatus() {
    const couriers = await this.prisma.courier.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        stickerBatches: {
          where: { isActive: true },
          select: { nextNumber: true, endNumber: true },
        },
      },
    });
    const courierStatus = couriers.map((courier) => {
      const activeBatch = courier.stickerBatches[0];
      return {
        courierId: courier.id,
        courierName: courier.name,
        hasActiveBatch: Boolean(activeBatch),
        hasUsableBatch: Boolean(
          activeBatch && activeBatch.nextNumber <= activeBatch.endNumber,
        ),
      };
    });
    const hasUsableBatch = courierStatus.some((courier) => courier.hasUsableBatch);
    return {
      hasActiveBatch: courierStatus.some((courier) => courier.hasActiveBatch),
      hasUsableBatch,
      warning: !hasUsableBatch,
      activeBatchCount: courierStatus.filter((courier) => courier.hasActiveBatch).length,
      exhaustedBatchCount: courierStatus.filter(
        (courier) => courier.hasActiveBatch && !courier.hasUsableBatch,
      ).length,
      couriers: courierStatus,
    };
  }

  async create(dto: CreateStickerBatchDto, actor: AuthUser) {
    const startNumber = this.parseNumber(dto.startNumber, 'startNumber');
    const endNumber = this.parseNumber(dto.endNumber, 'endNumber');
    if (endNumber < startNumber) {
      throw AppError.validation('Sticker batch end must be at least its start number', [
        { field: 'endNumber', message: 'Must be greater than or equal to startNumber' },
      ]);
    }

    return this.prisma.$transactionWithRetry(async (tx) => {
      const courier = await tx.courier.findUnique({
        where: { id: dto.courierId },
        select: { id: true, isActive: true },
      });
      if (!courier || !courier.isActive) {
        throw new AppError(
          ErrorCodes.NOT_FOUND,
          'An active courier is required for a sticker batch',
          HttpStatus.NOT_FOUND,
        );
      }

      await tx.stickerBatch.updateMany({
        where: { courierId: courier.id, isActive: true },
        data: { isActive: false },
      });
      const batch = await tx.stickerBatch.create({
        data: {
          courierId: courier.id,
          startNumber,
          endNumber,
          nextNumber: startNumber,
          isActive: true,
          createdBy: actor.id,
        },
      });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STICKER_BATCH_CREATED',
          entityType: 'StickerBatch',
          entityId: batch.id,
          after: {
            courierId: courier.id,
            startNumber: startNumber.toString(),
            endNumber: endNumber.toString(),
          },
        },
        tx,
      );
      return this.serialize(batch);
    });
  }

  async update(id: string, dto: UpdateStickerBatchDto, actor: AuthUser) {
    return this.prisma.$transactionWithRetry(async (tx) => {
      const existing = await tx.stickerBatch.findUnique({ where: { id } });
      if (!existing) {
        throw new AppError(
          ErrorCodes.NOT_FOUND,
          'Sticker batch not found',
          HttpStatus.NOT_FOUND,
        );
      }

      if (dto.isActive === true) {
        if (existing.nextNumber > existing.endNumber) {
          throw AppError.conflict(
            ErrorCodes.INVALID_TRANSITION,
            'An exhausted sticker batch cannot be activated; create a new range',
          );
        }
        await tx.stickerBatch.updateMany({
          where: { courierId: existing.courierId, isActive: true, id: { not: id } },
          data: { isActive: false },
        });
      }
      const updated = await tx.stickerBatch.update({
        where: { id },
        data: dto.isActive === undefined ? {} : { isActive: dto.isActive },
      });
      await this.auditService.log(
        {
          userId: actor.id,
          action: 'STICKER_BATCH_UPDATED',
          entityType: 'StickerBatch',
          entityId: id,
          before: { isActive: existing.isActive },
          after: { isActive: updated.isActive },
        },
        tx,
      );
      return this.serialize(updated);
    });
  }

  async allocateNext(
    tx: Prisma.TransactionClient,
    courierId: string,
  ): Promise<string | null> {
    const batches = await tx.$queryRaw<
      Array<{ id: string; next_number: bigint; end_number: bigint }>
    >`
      SELECT id, next_number, end_number
      FROM sticker_batches
      WHERE courier_id = ${courierId}::uuid AND is_active = TRUE
      FOR UPDATE
    `;
    const batch = batches[0];
    if (!batch || batch.next_number > batch.end_number) return null;

    const stickerNumber = batch.next_number.toString();
    await tx.stickerBatch.update({
      where: { id: batch.id },
      data: { nextNumber: batch.next_number + 1n },
    });
    return stickerNumber;
  }

  private parseNumber(value: string, field: string): bigint {
    let number: bigint;
    try {
      number = BigInt(value);
    } catch {
      throw AppError.validation(`${field} must be a positive whole number`, [
        { field, message: 'Must be a positive whole number' },
      ]);
    }
    if (number < 1n || number > MAX_STICKER_NUMBER) {
      throw AppError.validation(`${field} is outside the supported range`, [
        { field, message: 'Must be between 1 and 9223372036854775806' },
      ]);
    }
    return number;
  }

  private serialize(batch: {
    id: string;
    courierId: string;
    startNumber: bigint;
    endNumber: bigint;
    nextNumber: bigint;
    isActive: boolean;
    createdAt: Date;
  }) {
    const remaining = batch.endNumber - batch.nextNumber + 1n;
    return {
      id: batch.id,
      courierId: batch.courierId,
      startNumber: batch.startNumber.toString(),
      endNumber: batch.endNumber.toString(),
      nextNumber: batch.nextNumber.toString(),
      remaining: (remaining > 0n ? remaining : 0n).toString(),
      isActive: batch.isActive,
      createdAt: batch.createdAt.toISOString(),
    };
  }
}
