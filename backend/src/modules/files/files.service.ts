import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { fromBuffer } from 'file-type';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ListFilesQueryDto, UploadFileBodyDto } from './dto/files.dto';
import { StorageService } from './storage.service';

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const ENTITY_VIEW_PERMS: Record<string, string[]> = {
  order: ['orders.view'],
  payment: ['payments.view', 'orders.view'],
  expense: ['expenses.view'],
  return: ['returns.view'],
  shipment: ['deliveries.view'],
  tracking_entry: ['deliveries.view'],
  supplier: ['suppliers.view'],
  supplier_payment: ['supplier_payments.view'],
  cash_movement: ['pos.open_shift', 'pos.view_discrepancies'],
  product: ['products.view'],
  business: ['settings.view'],
};

const ENTITY_WRITE_PERMS: Record<string, string[]> = {
  order: ['orders.create', 'orders.update', 'orders.verify', 'leads.update'],
  payment: ['payments.record', 'payments.verify'],
  expense: ['expenses.create', 'expenses.update'],
  return: ['returns.create', 'returns.inspect'],
  shipment: ['deliveries.manual_dispatch', 'deliveries.manual_status'],
  tracking_entry: ['deliveries.manual_status'],
  supplier: ['suppliers.manage'],
  supplier_payment: ['supplier_payments.create'],
  cash_movement: ['pos.cash_movement'],
  product: ['products.create', 'products.update'],
  business: ['settings.manage'],
};

export interface AttachmentDto {
  id: string;
  fileName: string;
  mime: string;
  sizeBytes: number;
  kind?: string;
  uploadedBy: { id: string; name: string };
  uploadedAt: string;
}

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);
  private readonly maxBytes: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly configService: ConfigService<AppConfiguration, true>,
    private readonly auditService: AuditService,
    private readonly periodGuard: PeriodGuardService,
  ) {
    this.maxBytes = this.configService.get('s3', {
      infer: true,
    }).uploadMaxBytes;
  }

  async upload(
    file: Express.Multer.File | undefined,
    body: UploadFileBodyDto,
    actor: AuthUser,
  ): Promise<AttachmentDto> {
    if (!file) {
      throw AppError.badRequest('File is required');
    }
    if (file.size > this.maxBytes) {
      throw new AppError(
        ErrorCodes.FILE_TOO_LARGE,
        `File exceeds maximum size of ${this.maxBytes} bytes`,
        HttpStatus.PAYLOAD_TOO_LARGE,
      );
    }

    const detected = await this.sniffMime(file.buffer);
    if (!detected || !ALLOWED_MIMES.has(detected.mime)) {
      throw new AppError(
        ErrorCodes.UNSUPPORTED_FILE,
        'Unsupported file type. Allowed: PDF, JPEG, PNG, WEBP',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }

    const declaredMime = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
    if (
      declaredMime &&
      declaredMime !== 'application/octet-stream' &&
      declaredMime !== detected.mime
    ) {
      throw new AppError(
        ErrorCodes.UNSUPPORTED_FILE,
        'File content does not match declared MIME type',
        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
      );
    }

    const entityType = body.entityType?.trim() || 'ORPHAN';
    const entityId = body.entityId || randomUUID();

    if (entityType !== 'ORPHAN') {
      this.assertEntityPermission(actor, entityType, ENTITY_WRITE_PERMS);
      await this.assertEntityExists(entityType, entityId);
    }

    const now = new Date();
    const ym = now.toISOString().slice(0, 7);
    const fileKey = `uploads/${ym}/${randomUUID()}.${detected.ext}`;

    await this.storage.putObject(fileKey, file.buffer, detected.mime);

    const record = await this.prisma.attachment.create({
      data: {
        entityType,
        entityId,
        fileKey,
        originalName: file.originalname.slice(0, 255),
        mime: detected.mime,
        sizeBytes: file.size,
        kind: body.kind ?? null,
        uploadedBy: actor.id,
        createdBy: actor.id,
        updatedBy: actor.id,
      },
      include: {
        uploadedByUser: { select: { id: true, fullName: true } },
      },
    });

    await this.auditService.log({
      userId: actor.id,
      action: 'file.upload',
      entityType: 'attachment',
      entityId: record.id,
      after: {
        entityType: record.entityType,
        entityId: record.entityId,
        originalName: record.originalName,
        mime: record.mime,
        sizeBytes: record.sizeBytes,
      },
    });

    return this.toDto(record);
  }

  async getSignedRedirectUrl(id: string, actor: AuthUser): Promise<string> {
    const attachment = await this.prisma.attachment.findUnique({
      where: { id },
    });
    if (!attachment) {
      throw AppError.notFound('File attachment not found');
    }

    if (attachment.entityType === 'ORPHAN') {
      if (attachment.uploadedBy !== actor.id && !actor.isSystemAdmin) {
        throw AppError.forbidden('You do not have access to this file');
      }
    } else {
      this.assertEntityPermission(actor, attachment.entityType, ENTITY_VIEW_PERMS);
      await this.assertEntityAccess(attachment.entityType, attachment.entityId, actor);
    }

    return this.storage.getSignedDownloadUrl(
      attachment.fileKey,
      undefined,
      attachment.originalName,
    );
  }

  async listByEntity(query: ListFilesQueryDto, actor: AuthUser) {
    this.assertEntityPermission(actor, query.entityType, ENTITY_VIEW_PERMS);
    await this.assertEntityAccess(query.entityType, query.entityId, actor);

    const rows = await this.prisma.attachment.findMany({
      where: {
        entityType: query.entityType,
        entityId: query.entityId,
      },
      include: {
        uploadedByUser: { select: { id: true, fullName: true } },
      },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((r) => this.toDto(r));
  }

  async delete(id: string, actor: AuthUser): Promise<void> {
    const attachment = await this.prisma.attachment.findUnique({
      where: { id },
    });
    if (!attachment) {
      throw AppError.notFound('File attachment not found');
    }

    const canManage =
      actor.isSystemAdmin || actor.permissions.includes('settings.manage');
    if (attachment.uploadedBy !== actor.id && !canManage) {
      throw AppError.forbidden(
        'Only the uploader or an administrator can delete this file',
      );
    }

    await this.assertEntityPeriodOpen(attachment.entityType, attachment.entityId, actor);

    await this.storage.deleteObject(attachment.fileKey);
    await this.prisma.attachment.delete({ where: { id } });

    await this.auditService.log({
      userId: actor.id,
      action: 'file.delete',
      entityType: 'attachment',
      entityId: id,
      before: {
        entityType: attachment.entityType,
        entityId: attachment.entityId,
        originalName: attachment.originalName,
      },
    });
  }

  async linkOrphanFiles(
    fileIds: string[],
    entityType: string,
    entityId: string,
  ): Promise<void> {
    if (!fileIds || fileIds.length === 0) return;
    await this.prisma.attachment.updateMany({
      where: {
        id: { in: fileIds },
        entityType: 'ORPHAN',
      },
      data: {
        entityType,
        entityId,
      },
    });
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purgeOrphanFiles(): Promise<number> {
    if (process.env.WORKER !== 'true') {
      return 0;
    }
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const orphans = await this.prisma.attachment.findMany({
      where: {
        entityType: 'ORPHAN',
        createdAt: { lt: cutoff },
      },
      take: 200,
    });

    let purged = 0;
    for (const orphan of orphans) {
      try {
        await this.storage.deleteObject(orphan.fileKey);
        await this.prisma.attachment.delete({ where: { id: orphan.id } });
        purged += 1;
      } catch (err) {
        this.logger.warn(
          `Failed to purge orphan file ${orphan.id}: ${(err as Error).message}`,
        );
      }
    }
    return purged;
  }

  protected async sniffMime(
    buffer: Buffer,
  ): Promise<{ mime: string; ext: string } | undefined> {
    return fromBuffer(buffer);
  }

  private assertEntityPermission(
    actor: AuthUser,
    entityType: string,
    permMap: Record<string, string[]>,
  ): void {
    if (actor.isSystemAdmin) return;
    const requiredAny = permMap[entityType];
    if (!requiredAny) {
      throw AppError.badRequest(`Unsupported attachment entityType '${entityType}'`);
    }

    const userPerms = new Set(actor.permissions);
    if (!requiredAny.some((p) => userPerms.has(p))) {
      throw AppError.forbidden(`Missing permission to access ${entityType} attachments`);
    }
  }

  private async assertEntityAccess(
    entityType: string,
    entityId: string,
    actor: AuthUser,
  ): Promise<void> {
    if (
      actor.isSystemAdmin ||
      actor.permissions.includes('*') ||
      actor.permissions.includes('orders.view_all')
    ) {
      return;
    }

    let order: { createdBy: string | null; assignedTo: string | null } | null = null;

    if (entityType === 'order') {
      order = await this.prisma.order.findUnique({
        where: { id: entityId },
        select: { createdBy: true, assignedTo: true },
      });
    } else if (entityType === 'payment') {
      const payment = await this.prisma.payment.findUnique({
        where: { id: entityId },
        select: { payableType: true, payableId: true },
      });
      if (payment?.payableType === 'Order') {
        order = await this.prisma.order.findUnique({
          where: { id: payment.payableId },
          select: { createdBy: true, assignedTo: true },
        });
      }
    } else if (entityType === 'shipment') {
      const shipment = await this.prisma.shipment.findUnique({
        where: { id: entityId },
        select: {
          order: { select: { createdBy: true, assignedTo: true } },
        },
      });
      order = shipment?.order ?? null;
    } else {
      return;
    }

    if (!order) {
      throw AppError.notFound(`Target ${entityType} (${entityId}) not found`);
    }
    if (order.createdBy !== actor.id && order.assignedTo !== actor.id) {
      throw AppError.forbidden(
        'You do not have permission to access orders created by other staff',
      );
    }
  }

  private async assertEntityExists(entityType: string, entityId: string): Promise<void> {
    let exists: boolean;
    switch (entityType) {
      case 'order':
        exists = !!(await this.prisma.order.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'payment':
        exists = !!(await this.prisma.payment.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'expense':
        exists = !!(await this.prisma.expense.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'return':
        exists = !!(await this.prisma.return.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'shipment':
        exists = !!(await this.prisma.shipment.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'tracking_entry':
        exists = !!(await this.prisma.trackingEntry.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'supplier':
        exists = !!(await this.prisma.supplier.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'supplier_payment':
        exists = !!(await this.prisma.supplierPayment.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'cash_movement':
        exists = !!(await this.prisma.cashMovement.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'product':
        exists = !!(await this.prisma.product.findUnique({
          where: { id: entityId },
          select: { id: true },
        }));
        break;
      case 'business':
        exists = true;
        break;
      default:
        exists = false;
    }

    if (!exists) {
      throw AppError.notFound(`Target ${entityType} (${entityId}) not found`);
    }
  }

  private async assertEntityPeriodOpen(
    entityType: string,
    entityId: string,
    actor: AuthUser,
  ): Promise<void> {
    if (entityType === 'expense') {
      const exp = await this.prisma.expense.findUnique({
        where: { id: entityId },
        select: { expenseDate: true },
      });
      if (exp) {
        await this.periodGuard.assertOpen(
          exp.expenseDate.toISOString().slice(0, 10),
          actor,
        );
      }
    } else if (entityType === 'payment') {
      const pay = await this.prisma.payment.findUnique({
        where: { id: entityId },
        select: { createdAt: true },
      });
      if (pay) {
        await this.periodGuard.assertOpen(pay.createdAt, actor);
      }
    } else if (entityType === 'supplier_payment') {
      const sp = await this.prisma.supplierPayment.findUnique({
        where: { id: entityId },
        select: { paymentDate: true },
      });
      if (sp) {
        await this.periodGuard.assertOpen(
          sp.paymentDate.toISOString().slice(0, 10),
          actor,
        );
      }
    }
  }

  private toDto(row: {
    id: string;
    originalName: string;
    mime: string;
    sizeBytes: number;
    kind: string | null;
    createdAt: Date;
    uploadedByUser: { id: string; fullName: string } | null;
  }): AttachmentDto {
    return {
      id: row.id,
      fileName: row.originalName,
      mime: row.mime,
      sizeBytes: row.sizeBytes,
      ...(row.kind ? { kind: row.kind } : {}),
      uploadedBy: row.uploadedByUser
        ? { id: row.uploadedByUser.id, name: row.uploadedByUser.fullName }
        : { id: '', name: 'System' },
      uploadedAt: row.createdAt.toISOString(),
    };
  }
}
