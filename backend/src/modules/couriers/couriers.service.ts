import { HttpStatus, Injectable } from '@nestjs/common';
import { IntegrationType, Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { RedisService } from '../../common/redis/redis.service';
import { CryptoService } from '../../common/utils/crypto';
import { formatMoney, moneyRound2 } from '../../common/utils/money';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../settings/settings.service';
import {
  CourierCapabilities,
  CourierCity,
  CourierCredentials,
} from './connectors/connector.interface';
import { ConnectorRegistry } from './connectors/registry';
import {
  CourierCitiesQueryDto,
  CreateCourierDto,
  ListCouriersQueryDto,
  SetCourierCredentialsDto,
  SuggestCourierQueryDto,
  UpdateCourierDto,
} from './dto/couriers.dto';

interface SuggestionRule {
  district?: string;
  districts?: string[];
  courierId?: string;
  courierCode?: string;
  reason?: string;
}

const DEFAULT_CAPABILITIES: CourierCapabilities = {
  booking: false,
  label: false,
  tracking: false,
  webhook: false,
  codSettlement: false,
  cities: false,
  cancel: false,
};

const CITIES_CACHE_TTL_SECONDS = 86_400; // 24 hours

@Injectable()
export class CouriersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: ConnectorRegistry,
    private readonly cryptoService: CryptoService,
    private readonly redisService: RedisService,
    private readonly settingsService: SettingsService,
    private readonly auditService: AuditService,
  ) {}

  async list(query: ListCouriersQueryDto) {
    const where: Prisma.CourierWhereInput = query.includeInactive
      ? {}
      : { isActive: true };

    const couriers = await this.prisma.courier.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: {
        defaultLabelTemplate: {
          select: { id: true, name: true, kind: true, paper: true },
        },
      },
    });

    return couriers.map((c) => this.serializeCourier(c));
  }

  async getById(id: string) {
    const courier = await this.prisma.courier.findUnique({
      where: { id },
      include: {
        defaultLabelTemplate: {
          select: { id: true, name: true, kind: true, paper: true },
        },
      },
    });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }
    return this.serializeCourier(courier);
  }

  async create(dto: CreateCourierDto, actor: AuthUser) {
    const name = dto.name.trim();
    const code = dto.code.trim().toUpperCase();
    const connectorKey = dto.connectorKey?.trim() || null;

    this.validateIntegrationRules(dto.integrationType, connectorKey);

    const existing = await this.prisma.courier.findFirst({
      where: { OR: [{ name }, { code }] },
      select: { id: true, name: true, code: true },
    });
    if (existing) {
      throw AppError.conflict(
        ErrorCodes.DUPLICATE_RECORD,
        existing.code === code
          ? `Courier code '${code}' already exists`
          : `Courier name '${name}' already exists`,
      );
    }

    if (dto.labelTemplateId) {
      const tpl = await this.prisma.labelTemplate.findUnique({
        where: { id: dto.labelTemplateId },
        select: { id: true },
      });
      if (!tpl) {
        throw AppError.validation('Invalid labelTemplateId', [
          { field: 'labelTemplateId', message: 'Label template not found' },
        ]);
      }
    }

    const contactPhone = this.normalizeOptionalPhone(dto.contactPhone);
    const defaultCharge =
      dto.defaultCharge !== undefined ? moneyRound2(dto.defaultCharge) : null;
    if (defaultCharge && defaultCharge.lessThan(0)) {
      throw AppError.validation('defaultCharge cannot be negative', [
        { field: 'defaultCharge', message: 'Must be >= 0' },
      ]);
    }

    // API couriers start inactive until credentials are configured and test-connection succeeds (CRR-05)
    const isActive = dto.integrationType === IntegrationType.MANUAL;
    const isDefault = Boolean(dto.isDefault && isActive);

    const created = await this.prisma.$transactionWithRetry(async (tx) => {
      if (isDefault) {
        await tx.courier.updateMany({
          where: { isDefault: true },
          data: { isDefault: false },
        });
      }

      const courier = await tx.courier.create({
        data: {
          name,
          code,
          integrationType: dto.integrationType,
          connectorKey: dto.integrationType === IntegrationType.API ? connectorKey : null,
          isActive,
          isDefault,
          contactName: dto.contactName?.trim() || null,
          contactPhone,
          contactEmail: dto.contactEmail?.trim() || null,
          merchantRef: dto.merchantRef?.trim() || null,
          supportsCod: dto.supportsCod ?? true,
          coverageNotes: dto.coverageNotes?.trim() || null,
          defaultCharge,
          rateNotes: dto.rateNotes?.trim() || null,
          trackingUrlTemplate: dto.trackingUrlTemplate?.trim() || null,
          labelTemplateId: dto.labelTemplateId ?? null,
          notes: dto.notes?.trim() || null,
          sortOrder: dto.sortOrder ?? 0,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: {
          defaultLabelTemplate: {
            select: { id: true, name: true, kind: true, paper: true },
          },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_CREATED',
          entityType: 'Courier',
          entityId: courier.id,
          after: { name, code, integrationType: dto.integrationType, connectorKey },
        },
        tx,
      );

      return courier;
    });

    return this.serializeCourier(created);
  }

  async update(id: string, dto: UpdateCourierDto, actor: AuthUser) {
    const existing = await this.prisma.courier.findUnique({ where: { id } });
    if (!existing) {
      throw AppError.notFound(`Courier ${id} not found`);
    }

    if (existing.version !== dto.version) {
      throw AppError.conflict(
        ErrorCodes.VERSION_CONFLICT,
        `Courier version mismatch (expected ${existing.version}, got ${dto.version})`,
      );
    }

    const nextIntegrationType = dto.integrationType ?? existing.integrationType;
    const nextConnectorKey =
      dto.connectorKey !== undefined
        ? dto.connectorKey?.trim() || null
        : existing.connectorKey;

    if (
      dto.integrationType !== undefined &&
      dto.integrationType !== existing.integrationType
    ) {
      const activeShipments = await this.prisma.shipment.count({
        where: { courierId: id, isActive: true },
      });
      if (activeShipments > 0) {
        throw AppError.conflict(
          ErrorCodes.SHIPMENT_ACTIVE,
          'Cannot change integrationType while courier has active shipments',
        );
      }
    }

    this.validateIntegrationRules(nextIntegrationType, nextConnectorKey);

    const nextName = dto.name !== undefined ? dto.name.trim() : existing.name;
    const nextCode =
      dto.code !== undefined ? dto.code.trim().toUpperCase() : existing.code;

    if (nextName !== existing.name || nextCode !== existing.code) {
      const dup = await this.prisma.courier.findFirst({
        where: {
          id: { not: id },
          OR: [{ name: nextName }, { code: nextCode }],
        },
      });
      if (dup) {
        throw AppError.conflict(
          ErrorCodes.DUPLICATE_RECORD,
          'Another courier already uses this name or code',
        );
      }
    }

    const contactPhone =
      dto.contactPhone !== undefined
        ? this.normalizeOptionalPhone(dto.contactPhone)
        : existing.contactPhone;

    const defaultCharge =
      dto.defaultCharge !== undefined
        ? dto.defaultCharge === null
          ? null
          : moneyRound2(dto.defaultCharge)
        : existing.defaultCharge;

    if (defaultCharge && defaultCharge.lessThan(0)) {
      throw AppError.validation('defaultCharge cannot be negative', [
        { field: 'defaultCharge', message: 'Must be >= 0' },
      ]);
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const courier = await tx.courier.update({
        where: { id },
        data: {
          name: nextName,
          code: nextCode,
          integrationType: nextIntegrationType,
          connectorKey:
            nextIntegrationType === IntegrationType.API ? nextConnectorKey : null,
          contactName:
            dto.contactName !== undefined
              ? dto.contactName?.trim() || null
              : existing.contactName,
          contactPhone,
          contactEmail:
            dto.contactEmail !== undefined
              ? dto.contactEmail?.trim() || null
              : existing.contactEmail,
          merchantRef:
            dto.merchantRef !== undefined
              ? dto.merchantRef?.trim() || null
              : existing.merchantRef,
          supportsCod: dto.supportsCod ?? existing.supportsCod,
          coverageNotes:
            dto.coverageNotes !== undefined
              ? dto.coverageNotes?.trim() || null
              : existing.coverageNotes,
          defaultCharge,
          rateNotes:
            dto.rateNotes !== undefined
              ? dto.rateNotes?.trim() || null
              : existing.rateNotes,
          trackingUrlTemplate:
            dto.trackingUrlTemplate !== undefined
              ? dto.trackingUrlTemplate?.trim() || null
              : existing.trackingUrlTemplate,
          labelTemplateId:
            dto.labelTemplateId !== undefined
              ? dto.labelTemplateId
              : existing.labelTemplateId,
          notes: dto.notes !== undefined ? dto.notes?.trim() || null : existing.notes,
          sortOrder: dto.sortOrder ?? existing.sortOrder,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: {
          defaultLabelTemplate: {
            select: { id: true, name: true, kind: true, paper: true },
          },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_UPDATED',
          entityType: 'Courier',
          entityId: id,
          before: {
            name: existing.name,
            code: existing.code,
            integrationType: existing.integrationType,
          },
          after: { name: nextName, code: nextCode, integrationType: nextIntegrationType },
        },
        tx,
      );

      return courier;
    });

    return this.serializeCourier(updated);
  }

  async activate(id: string, actor: AuthUser) {
    const courier = await this.prisma.courier.findUnique({ where: { id } });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }

    if (courier.integrationType === IntegrationType.API) {
      if (!courier.credentialsEnc || courier.lastConnectionOk !== true) {
        throw AppError.conflict(
          ErrorCodes.DEPENDENCY_FAILED,
          'API courier requires configured credentials and a successful connection test before activation',
        );
      }
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const c = await tx.courier.update({
        where: { id },
        data: {
          isActive: true,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: {
          defaultLabelTemplate: {
            select: { id: true, name: true, kind: true, paper: true },
          },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_ACTIVATED',
          entityType: 'Courier',
          entityId: id,
        },
        tx,
      );
      return c;
    });

    return this.serializeCourier(updated);
  }

  async deactivate(id: string, actor: AuthUser) {
    const courier = await this.prisma.courier.findUnique({ where: { id } });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }
    if (courier.isDefault) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Cannot deactivate the default courier',
      );
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      const c = await tx.courier.update({
        where: { id },
        data: {
          isActive: false,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: {
          defaultLabelTemplate: {
            select: { id: true, name: true, kind: true, paper: true },
          },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_DEACTIVATED',
          entityType: 'Courier',
          entityId: id,
        },
        tx,
      );
      return c;
    });

    return this.serializeCourier(updated);
  }

  async setDefault(id: string, actor: AuthUser) {
    const courier = await this.prisma.courier.findUnique({ where: { id } });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }
    if (!courier.isActive) {
      throw AppError.conflict(
        ErrorCodes.CONFLICT,
        'Courier must be active before setting as default',
      );
    }

    const updated = await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.courier.updateMany({
        where: { isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });

      const c = await tx.courier.update({
        where: { id },
        data: {
          isDefault: true,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
        include: {
          defaultLabelTemplate: {
            select: { id: true, name: true, kind: true, paper: true },
          },
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_SET_DEFAULT',
          entityType: 'Courier',
          entityId: id,
        },
        tx,
      );
      return c;
    });

    return this.serializeCourier(updated);
  }

  async setCredentials(id: string, dto: SetCourierCredentialsDto, actor: AuthUser) {
    const courier = await this.prisma.courier.findUnique({ where: { id } });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }
    if (courier.integrationType !== IntegrationType.API) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        'Credentials can only be configured for API couriers',
        HttpStatus.BAD_REQUEST,
      );
    }

    const credentialsEnc = this.cryptoService.encryptJson(dto.credentials);
    const webhookSecretEnc = dto.webhookSecret?.trim()
      ? this.cryptoService.encrypt(dto.webhookSecret.trim())
      : courier.webhookSecretEnc;

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.courier.update({
        where: { id },
        data: {
          credentialsEnc,
          webhookSecretEnc,
          lastConnectionOk: null,
          lastConnectionTestAt: null,
          version: { increment: 1 },
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_CREDENTIALS_UPDATED',
          entityType: 'Courier',
          entityId: id,
          // Never store raw secrets in audit logs
          after: {
            hasCredentials: true,
            hasWebhookSecret: Boolean(webhookSecretEnc),
          },
        },
        tx,
      );
    });

    await this.redisService.del(`courier:cities:${id}`);

    return {
      hasCredentials: true,
      hasWebhookSecret: Boolean(webhookSecretEnc),
    };
  }

  async testConnection(id: string, actor: AuthUser) {
    const courier = await this.prisma.courier.findUnique({ where: { id } });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }
    if (courier.integrationType !== IntegrationType.API || !courier.connectorKey) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        'Connection test is only available for API couriers',
        HttpStatus.BAD_REQUEST,
      );
    }
    if (!courier.credentialsEnc) {
      throw AppError.validation('Configure credentials before testing connection', [
        { field: 'credentials', message: 'Missing courier credentials' },
      ]);
    }

    const connector = this.registry.get(courier.connectorKey);
    const creds = this.decryptCredentials(courier);
    const result = await connector.testConnection(creds);

    await this.prisma.$transactionWithRetry(async (tx) => {
      await tx.courier.update({
        where: { id },
        data: {
          lastConnectionOk: result.ok,
          lastConnectionTestAt: new Date(),
          updatedBy: actor.id,
        },
      });

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'COURIER_CONNECTION_TESTED',
          entityType: 'Courier',
          entityId: id,
          after: { ok: result.ok, message: result.message },
        },
        tx,
      );
    });

    return result;
  }

  listConnectors() {
    return this.registry.listDescriptors();
  }

  async listCities(id: string, query: CourierCitiesQueryDto): Promise<CourierCity[]> {
    const courier = await this.prisma.courier.findUnique({ where: { id } });
    if (!courier) {
      throw AppError.notFound(`Courier ${id} not found`);
    }
    if (courier.integrationType !== IntegrationType.API || !courier.connectorKey) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Courier ${courier.name} is not an API courier`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const connector = this.registry.get(courier.connectorKey);
    if (!connector.capabilities.cities) {
      throw new AppError(
        ErrorCodes.NOT_SUPPORTED,
        `Connector '${courier.connectorKey}' does not support listing cities`,
        HttpStatus.BAD_REQUEST,
      );
    }

    const cacheKey = `courier:cities:${id}`;
    let cities: CourierCity[] | null = null;
    const cached = await this.redisService.get(cacheKey);
    if (cached) {
      try {
        cities = JSON.parse(cached) as CourierCity[];
      } catch {
        cities = null;
      }
    }

    if (!cities) {
      const creds = this.decryptCredentials(courier);
      cities = await connector.listCities(creds);
      await this.redisService.set(
        cacheKey,
        JSON.stringify(cities),
        CITIES_CACHE_TTL_SECONDS,
      );
    }

    const q = query.q?.trim().toLowerCase();
    if (!q) return cities;

    return cities.filter(
      (city) =>
        city.name.toLowerCase().includes(q) ||
        (city.district?.toLowerCase().includes(q) ?? false),
    );
  }

  async suggestForDistrict(query: SuggestCourierQueryDto) {
    const district = query.district.trim().toLowerCase();
    if (!district) return null;

    const rawRules = await this.settingsService.getValue('courier.suggestion_rules');
    const rules = Array.isArray(rawRules) ? (rawRules as SuggestionRule[]) : [];
    if (rules.length === 0) return null;

    const matchedRule = rules.find((rule) => {
      if (rule.district && rule.district.trim().toLowerCase() === district) {
        return true;
      }
      if (
        Array.isArray(rule.districts) &&
        rule.districts.some((d) => String(d).trim().toLowerCase() === district)
      ) {
        return true;
      }
      return false;
    });

    if (!matchedRule) return null;

    const courier = matchedRule.courierId
      ? await this.prisma.courier.findFirst({
          where: { id: matchedRule.courierId, isActive: true },
          select: { id: true, name: true, code: true },
        })
      : matchedRule.courierCode
        ? await this.prisma.courier.findFirst({
            where: {
              code: matchedRule.courierCode.trim().toUpperCase(),
              isActive: true,
            },
            select: { id: true, name: true, code: true },
          })
        : null;

    if (!courier) return null;

    return {
      courierId: courier.id,
      courierName: courier.name,
      courierCode: courier.code,
      reason:
        matchedRule.reason?.trim() || `Suggested for district ${query.district.trim()}`,
    };
  }

  decryptCredentials(courier: { credentialsEnc: string | null }): CourierCredentials {
    if (!courier.credentialsEnc) return {};
    return this.cryptoService.decryptJson<CourierCredentials>(courier.credentialsEnc);
  }

  decryptWebhookSecret(courier: { webhookSecretEnc: string | null }): string | null {
    if (!courier.webhookSecretEnc) return null;
    return this.cryptoService.decrypt(courier.webhookSecretEnc);
  }

  private validateIntegrationRules(
    integrationType: IntegrationType,
    connectorKey: string | null,
  ): void {
    if (integrationType === IntegrationType.API) {
      if (!connectorKey) {
        throw AppError.validation('API couriers require a valid connectorKey', [
          { field: 'connectorKey', message: 'Select a connector key' },
        ]);
      }
      if (!this.registry.has(connectorKey)) {
        throw AppError.validation(`Unknown connectorKey '${connectorKey}'`, [
          { field: 'connectorKey', message: 'Connector not registered' },
        ]);
      }
    } else if (connectorKey) {
      throw AppError.validation('MANUAL couriers cannot specify connectorKey', [
        { field: 'connectorKey', message: 'Omit connectorKey for MANUAL couriers' },
      ]);
    }
  }

  private normalizeOptionalPhone(raw?: string | null): string | null {
    if (!raw || !raw.trim()) return null;
    const normalized = tryNormalizeSlPhone(raw);
    if (!normalized) {
      throw AppError.validation(`Invalid Sri Lankan phone number: ${raw}`, [
        { field: 'contactPhone', message: 'Invalid phone format' },
      ]);
    }
    return normalized;
  }

  private serializeCourier(
    c: Prisma.CourierGetPayload<{
      include: {
        defaultLabelTemplate: {
          select: { id: true; name: true; kind: true; paper: true };
        };
      };
    }>,
  ) {
    const connector =
      c.integrationType === IntegrationType.API
        ? this.registry.find(c.connectorKey)
        : null;

    return {
      id: c.id,
      name: c.name,
      code: c.code,
      integrationType: c.integrationType,
      connectorKey: c.connectorKey,
      isActive: c.isActive,
      isDefault: c.isDefault,
      supportsCod: c.supportsCod,
      contactName: c.contactName,
      contactPhone: c.contactPhone,
      contactEmail: c.contactEmail,
      merchantRef: c.merchantRef,
      coverageNotes: c.coverageNotes,
      defaultCharge: c.defaultCharge !== null ? formatMoney(c.defaultCharge) : null,
      rateNotes: c.rateNotes,
      capabilities: connector
        ? { ...connector.capabilities }
        : { ...DEFAULT_CAPABILITIES },
      trackingUrlTemplate: c.trackingUrlTemplate,
      hasCredentials: Boolean(c.credentialsEnc),
      hasWebhookSecret: Boolean(c.webhookSecretEnc),
      labelTemplate: c.defaultLabelTemplate,
      notes: c.notes,
      lastConnectionTestAt: c.lastConnectionTestAt?.toISOString() ?? null,
      lastConnectionOk: c.lastConnectionOk,
      sortOrder: c.sortOrder,
      version: c.version,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
    };
  }
}
