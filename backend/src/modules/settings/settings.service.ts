import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { createHash, timingSafeEqual } from 'node:crypto';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { buildColomboDateRangeFilter } from '../../common/dto/date-range.dto';
import { normalizePagination, paginatedResult } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AppConfiguration } from '../../config/configuration';
import { AuditService } from '../audit/audit.service';
import {
  SettingsHistoryQueryDto,
  UpdateBusinessSettingsDto,
  UpdateNumberSequenceDto,
  UpdateSystemSettingsDto,
} from './dto/settings.dto';
import {
  getDefaultSettingsMap,
  isKnownSettingKey,
  SYSTEM_SETTINGS_REGISTRY,
  SystemSettingKey,
  SystemSettingValueMap,
} from './settings.registry';

const PROTECTED_BUSINESS_SETTING_KEYS = new Set([
  'business.name',
  'business.email',
  'business.phone',
  'business.address',
  'business.website',
  'business.logo_url',
  'business.receipt_footer',
]);

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
    private readonly configService: ConfigService<AppConfiguration, true>,
  ) {}

  async getSystemSettings(): Promise<Record<string, unknown>> {
    const defaults = getDefaultSettingsMap();
    const rows = await this.prisma.systemSetting.findMany();
    for (const row of rows) {
      defaults[row.key] = row.value;
    }
    return defaults;
  }

  async getValue<K extends SystemSettingKey>(
    key: K,
    tx?: Prisma.TransactionClient,
  ): Promise<SystemSettingValueMap[K]> {
    const client = tx ?? this.prisma;
    const row = await client.systemSetting.findUnique({ where: { key } });
    const def = SYSTEM_SETTINGS_REGISTRY[key];
    if (!row) {
      return def.defaultValue as SystemSettingValueMap[K];
    }
    const parsed = def.schema.safeParse(row.value);
    return (parsed.success ? parsed.data : def.defaultValue) as SystemSettingValueMap[K];
  }

  async updateSystemSettings(
    dto: UpdateSystemSettingsDto,
    actor: AuthUser,
  ): Promise<Record<string, unknown>> {
    const protectedKeys = Object.keys(dto.values).filter((key) =>
      PROTECTED_BUSINESS_SETTING_KEYS.has(key),
    );
    if (protectedKeys.length > 0) {
      throw AppError.forbidden(
        'Protected business profile fields must be changed through business settings',
      );
    }

    return this.persistSystemSettings(dto, actor);
  }

  private async persistSystemSettings(
    dto: UpdateSystemSettingsDto,
    actor: AuthUser,
    superAdminPasscode?: string,
  ): Promise<Record<string, unknown>> {
    const entries = Object.entries(dto.values);
    if (entries.length === 0) {
      return this.getSystemSettings();
    }

    const validatedEntries: Array<{
      key: SystemSettingKey;
      value: unknown;
      description: string;
    }> = [];
    const errors: Array<{ field: string; message: string }> = [];

    for (const [key, rawValue] of entries) {
      if (!isKnownSettingKey(key)) {
        errors.push({ field: key, message: `Unknown system setting key '${key}'` });
        continue;
      }
      const def = SYSTEM_SETTINGS_REGISTRY[key];
      const parsed = def.schema.safeParse(rawValue);
      if (!parsed.success) {
        errors.push({
          field: key,
          message: parsed.error.issues[0]?.message ?? 'Invalid setting value',
        });
        continue;
      }
      validatedEntries.push({
        key,
        value: parsed.data,
        description: def.description,
      });
    }

    if (errors.length > 0) {
      throw AppError.validation('Invalid system settings payload', errors);
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const existingRows = await tx.systemSetting.findMany({
        where: { key: { in: validatedEntries.map((e) => e.key) } },
      });
      const existingMap = new Map(existingRows.map((r) => [r.key, r.value]));

      const protectedChange = validatedEntries.some((item) => {
        if (!PROTECTED_BUSINESS_SETTING_KEYS.has(item.key)) {
          return false;
        }
        const previousValue = existingMap.has(item.key)
          ? existingMap.get(item.key)
          : SYSTEM_SETTINGS_REGISTRY[item.key].defaultValue;
        return JSON.stringify(previousValue) !== JSON.stringify(item.value);
      });
      if (protectedChange) {
        this.verifySuperAdminPasscode(superAdminPasscode);
      }

      for (const item of validatedEntries) {
        const previousValue =
          existingMap.get(item.key) ?? SYSTEM_SETTINGS_REGISTRY[item.key].defaultValue;

        if (JSON.stringify(previousValue) === JSON.stringify(item.value)) {
          continue;
        }

        await tx.systemSetting.upsert({
          where: { key: item.key },
          update: {
            value: item.value as Prisma.InputJsonValue,
            updatedBy: actor.id,
          },
          create: {
            key: item.key,
            value: item.value as Prisma.InputJsonValue,
            description: item.description,
            updatedBy: actor.id,
          },
        });

        await tx.settingsHistory.create({
          data: {
            entity: 'system_settings',
            key: item.key,
            previousValue: previousValue as Prisma.InputJsonValue,
            newValue: item.value as Prisma.InputJsonValue,
            changedBy: actor.id,
          },
        });
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'settings.system_update',
          entityType: 'system_settings',
          after: dto.values,
        },
        tx,
      );
    });

    return this.getSystemSettings();
  }

  async getHistory(query: SettingsHistoryQueryDto) {
    const { page, limit, skip, take } = normalizePagination(query);
    const dateRange = buildColomboDateRangeFilter(query.from, query.to);

    const where: Prisma.SettingsHistoryWhereInput = {
      ...(query.entity ? { entity: query.entity } : {}),
      ...(query.key ? { key: { contains: query.key, mode: 'insensitive' } } : {}),
      ...(dateRange ? { changedAt: dateRange } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.settingsHistory.findMany({
        where,
        include: {
          changedByUser: { select: { id: true, fullName: true } },
        },
        orderBy: { changedAt: 'desc' },
        skip,
        take,
      }),
      this.prisma.settingsHistory.count({ where }),
    ]);

    return paginatedResult(
      rows.map((r) => ({
        id: r.id,
        entity: r.entity,
        entityId: r.entityId,
        key: r.key,
        previous: r.previousValue,
        new: r.newValue,
        changedBy: { id: r.changedByUser.id, name: r.changedByUser.fullName },
        changedAt: r.changedAt.toISOString(),
      })),
      total,
      page,
      limit,
    );
  }

  async getNumbering() {
    const rows = await this.prisma.numberSequence.findMany({
      orderBy: { key: 'asc' },
    });
    return rows.map((r) => ({
      key: r.key,
      prefix: r.prefix,
      padding: r.padding,
      nextValue: Number(r.nextValue),
      includeYear: r.includeYear,
    }));
  }

  async updateNumbering(key: string, dto: UpdateNumberSequenceDto, actor: AuthUser) {
    const existing = await this.prisma.numberSequence.findUnique({
      where: { key },
    });
    if (!existing) {
      throw AppError.notFound(`Number sequence '${key}' not found`);
    }

    if (dto.nextValue !== undefined && BigInt(dto.nextValue) < existing.nextValue) {
      throw AppError.validation(
        'Sequence nextValue can only be increased to prevent duplicate numbers',
        [
          {
            field: 'nextValue',
            message: `nextValue must be >= ${existing.nextValue.toString()}`,
          },
        ],
      );
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const row = await tx.numberSequence.update({
        where: { key },
        data: {
          ...(dto.prefix !== undefined ? { prefix: dto.prefix.trim() } : {}),
          ...(dto.padding !== undefined ? { padding: dto.padding } : {}),
          ...(dto.nextValue !== undefined ? { nextValue: BigInt(dto.nextValue) } : {}),
        },
      });

      const prevJson = {
        prefix: existing.prefix,
        padding: existing.padding,
        nextValue: Number(existing.nextValue),
      };
      const nextJson = {
        prefix: row.prefix,
        padding: row.padding,
        nextValue: Number(row.nextValue),
      };

      await tx.settingsHistory.create({
        data: {
          entity: 'number_sequences',
          key,
          previousValue: prevJson,
          newValue: nextJson,
          changedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'settings.numbering_update',
          entityType: 'number_sequences',
          entityId: key,
          before: prevJson,
          after: nextJson,
        },
        tx,
      );

      return row;
    });

    return {
      key: updated.key,
      prefix: updated.prefix,
      padding: updated.padding,
      nextValue: Number(updated.nextValue),
      includeYear: updated.includeYear,
    };
  }

  async getBusinessSettings() {
    const all = await this.getSystemSettings();
    return {
      name: String(all['business.name'] ?? 'Gagana Tharu'),
      address: String(all['business.address'] ?? ''),
      phone: String(all['business.phone'] ?? ''),
      email: String(all['business.email'] ?? ''),
      website: String(all['business.website'] ?? ''),
      logoFileId: String(all['business.logo_url'] ?? '') || null,
      receiptFooter: String(all['business.receipt_footer'] ?? ''),
    };
  }

  async updateBusinessSettings(dto: UpdateBusinessSettingsDto, actor: AuthUser) {
    const values: Record<string, unknown> = {};
    if (dto.name !== undefined) values['business.name'] = dto.name;
    if (dto.address !== undefined) values['business.address'] = dto.address;
    if (dto.phone !== undefined) values['business.phone'] = dto.phone;
    if (dto.email !== undefined) values['business.email'] = dto.email;
    if (dto.website !== undefined) values['business.website'] = dto.website;
    if (dto.logoFileId !== undefined) values['business.logo_url'] = dto.logoFileId ?? '';
    if (dto.receiptFooter !== undefined) {
      values['business.receipt_footer'] = dto.receiptFooter;
    }

    await this.persistSystemSettings({ values }, actor, dto.superAdminPasscode);
    return this.getBusinessSettings();
  }

  private verifySuperAdminPasscode(passcode?: string): void {
    const configuredPasscode = this.configService.get('superAdminPasscode', {
      infer: true,
    });
    const submittedHash = createHash('sha256')
      .update(passcode ?? '')
      .digest();
    const configuredHash = createHash('sha256').update(configuredPasscode).digest();
    if (!timingSafeEqual(submittedHash, configuredHash)) {
      throw AppError.forbidden('A valid super admin passcode is required');
    }
  }
}
