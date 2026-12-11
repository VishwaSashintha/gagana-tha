import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { AppError } from '../../common/errors/app-error';
import { ErrorCodes } from '../../common/errors/error-codes';
import { tryNormalizeSlPhone } from '../../common/utils/phone';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  CustomerMatchDto,
  CustomersService,
} from '../customers/customers.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { CreateRiskReviewDto, RiskCheckQueryDto } from './dto/risk.dto';

export type RiskIndicatorSeverity = 'INFO' | 'WARN' | 'HIGH';

export type RiskIndicatorCode =
  | 'COD_REFUSAL'
  | 'FAILED_DELIVERY'
  | 'FREQUENT_CANCEL'
  | 'HIGH_RETURN'
  | 'INVALID_PHONE'
  | 'INCOMPLETE_ADDRESS'
  | 'CONFLICTING_INFO'
  | 'SIMILAR_CUSTOMER'
  | 'CALL_UNANSWERED';

export interface RiskIndicatorDto {
  code: RiskIndicatorCode;
  severity: RiskIndicatorSeverity;
  message: string;
  count?: number;
  ratio?: number;
  threshold?: number;
}

export interface RiskCheckResultDto {
  customerId: string | null;
  currentRiskLabel: CustomerMatchDto['riskLabel'] | null;
  bookingBlocked: boolean;
  suggestedLabel: 'NORMAL' | 'REVIEW_REQUIRED' | 'SUSPICIOUS';
  indicators: RiskIndicatorDto[];
  matches: CustomerMatchDto[];
  metrics: {
    totalOrders: number;
    cancelledOrders: number;
    returnedOrders: number;
    codRefusals: number;
    failedDeliveries: number;
    unansweredCalls30d: number;
  };
}

@Injectable()
export class RiskService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settingsService: SettingsService,
    private readonly customersService: CustomersService,
    private readonly notificationsService: NotificationsService,
    private readonly auditService: AuditService,
  ) {}

  async isBookingBlocked(
    customerId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<{ blocked: boolean; labelCode: string; labelName: string }> {
    const customer = await client.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      include: { riskLabel: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    if (!customer.riskLabel.blocksBooking) {
      return {
        blocked: false,
        labelCode: customer.riskLabel.code,
        labelName: customer.riskLabel.name,
      };
    }

    const latestLabelChange = await client.customerRiskLabelHistory.findFirst({
      where: { customerId, newLabelId: customer.riskLabelId },
      orderBy: { changedAt: 'desc' },
    });

    const latestProceedReview = await client.customerRiskReview.findFirst({
      where: {
        customerId,
        decision: 'PROCEED',
        ...(latestLabelChange
          ? { reviewedAt: { gt: latestLabelChange.changedAt } }
          : {}),
      },
      orderBy: { reviewedAt: 'desc' },
    });

    return {
      blocked: !latestProceedReview,
      labelCode: customer.riskLabel.code,
      labelName: customer.riskLabel.name,
    };
  }

  async assertBookingAllowed(
    customerId: string,
    client: Prisma.TransactionClient | PrismaService = this.prisma,
  ): Promise<void> {
    const status = await this.isBookingBlocked(customerId, client);
    if (status.blocked) {
      throw AppError.conflict(
        ErrorCodes.CUSTOMER_RESTRICTED,
        `Booking is blocked because customer risk label is ${status.labelName}`,
        { labelCode: status.labelCode },
      );
    }
  }

  async check(query: RiskCheckQueryDto): Promise<RiskCheckResultDto> {
    if (
      !query.phone?.trim() &&
      !query.customerId &&
      !query.addressLine?.trim() &&
      !query.city?.trim()
    ) {
      throw AppError.validation(
        'At least one of phone, customerId, addressLine, or city is required',
        [
          {
            field: 'phone',
            message: 'Provide phone, customerId, addressLine, or city',
          },
        ],
      );
    }

    const [
      codRefusalWarn,
      codRefusalHigh,
      failedDeliveryWarn,
      cancelRatioThreshold,
      returnRatioThreshold,
      minOrdersForRatio,
      unansweredCalls30dThreshold,
    ] = await Promise.all([
      this.settingsService.getValue('risk.cod_refusal_warn'),
      this.settingsService.getValue('risk.cod_refusal_high'),
      this.settingsService.getValue('risk.failed_delivery_warn'),
      this.settingsService.getValue('risk.cancel_ratio'),
      this.settingsService.getValue('risk.return_ratio'),
      this.settingsService.getValue('risk.min_orders_for_ratio'),
      this.settingsService.getValue('risk.unanswered_calls_30d'),
    ]);

    const indicators: RiskIndicatorDto[] = [];
    const targetCustomer = query.customerId
      ? await this.prisma.customer.findFirst({
          where: { id: query.customerId, deletedAt: null },
          include: {
            riskLabel: {
              select: {
                id: true,
                name: true,
                code: true,
                severity: true,
                color: true,
                blocksBooking: true,
              },
            },
            addresses: {
              where: { deletedAt: null },
              orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
              take: 1,
            },
          },
        })
      : null;

    if (query.customerId && !targetCustomer) {
      throw AppError.notFound(`Customer ${query.customerId} not found`);
    }

    const phonesToCheck: string[] = [];
    if (query.phone?.trim()) phonesToCheck.push(query.phone.trim());
    if (targetCustomer?.phonePrimary) {
      phonesToCheck.push(targetCustomer.phonePrimary);
    }
    if (targetCustomer?.phoneSecondary) {
      phonesToCheck.push(targetCustomer.phoneSecondary);
    }

    if (query.phone?.trim() && !tryNormalizeSlPhone(query.phone.trim())) {
      indicators.push({
        code: 'INVALID_PHONE',
        severity: 'HIGH',
        message: 'Phone number failed Sri Lankan phone validation',
      });
    } else if (
      targetCustomer &&
      !tryNormalizeSlPhone(targetCustomer.phonePrimary)
    ) {
      indicators.push({
        code: 'INVALID_PHONE',
        severity: 'HIGH',
        message: 'Customer primary phone failed Sri Lankan phone validation',
      });
    }

    const addressToInspect =
      query.addressLine !== undefined || query.city !== undefined
        ? {
            addressLine: query.addressLine?.trim() ?? '',
            city: query.city?.trim() ?? '',
          }
        : targetCustomer?.addresses[0]
          ? {
              addressLine: targetCustomer.addresses[0].addressLine,
              city: targetCustomer.addresses[0].city,
              district: targetCustomer.addresses[0].district,
            }
          : null;

    if (addressToInspect) {
      const missingCityOrDistrict =
        !addressToInspect.city ||
        ('district' in addressToInspect && !addressToInspect.district);
      if (
        addressToInspect.addressLine.trim().length < 10 ||
        missingCityOrDistrict
      ) {
        indicators.push({
          code: 'INCOMPLETE_ADDRESS',
          severity: 'WARN',
          message:
            'Address is under 10 characters or missing city/district information',
        });
      }
    }

    const matches =
      phonesToCheck.length > 0
        ? await this.customersService.findMatchingCustomers({
            phones: phonesToCheck,
          })
        : [];

    const relatedCustomerIds = Array.from(
      new Set([
        ...(targetCustomer ? [targetCustomer.id] : []),
        ...matches.map((m) => m.id),
      ]),
    );

    const distinctNames = new Set(
      matches.map((m) => m.fullName.trim().toLowerCase()),
    );
    let addressPhoneConflict = false;
    if (query.addressLine && query.addressLine.trim().length >= 5) {
      const matchingAddresses = await this.prisma.customerAddress.findMany({
        where: {
          deletedAt: null,
          addressLine: {
            equals: query.addressLine.trim(),
            mode: 'insensitive',
          },
        },
        select: {
          customer: {
            select: { id: true, phonePrimary: true, phoneSecondary: true },
          },
        },
        take: 10,
      });
      const distinctAddressPhones = new Set<string>();
      for (const addr of matchingAddresses) {
        distinctAddressPhones.add(addr.customer.phonePrimary);
      }
      const normalizedIncomingPhone = query.phone?.trim()
        ? tryNormalizeSlPhone(query.phone.trim())
        : null;
      if (
        distinctAddressPhones.size > 1 ||
        (normalizedIncomingPhone &&
          distinctAddressPhones.size === 1 &&
          !distinctAddressPhones.has(normalizedIncomingPhone))
      ) {
        addressPhoneConflict = true;
      }
    }

    if (distinctNames.size > 1 || addressPhoneConflict) {
      indicators.push({
        code: 'CONFLICTING_INFO',
        severity: 'WARN',
        message:
          distinctNames.size > 1
            ? 'Same phone number appears across multiple customer names'
            : 'Same delivery address is associated with different phone numbers',
      });
    }

    const similarOthers = targetCustomer
      ? matches.filter((m) => m.id !== targetCustomer.id)
      : matches;
    if (similarOthers.length > 0) {
      indicators.push({
        code: 'SIMILAR_CUSTOMER',
        severity: 'INFO',
        message: `Found ${similarOthers.length} existing customer record(s) sharing phone number`,
        count: similarOthers.length,
      });
    }

    let totalOrders = 0;
    let cancelledOrders = 0;
    let returnedOrders = 0;
    let codRefusals = 0;
    let failedDeliveries = 0;
    let unansweredCalls30d = 0;

    if (relatedCustomerIds.length > 0) {
      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

      const [orders, codRefusalCount, failedShipmentCount, unansweredCount] =
        await Promise.all([
          this.prisma.order.findMany({
            where: {
              customerId: { in: relatedCustomerIds },
              deletedAt: null,
            },
            select: { id: true, status: true },
          }),
          this.prisma.return.count({
            where: {
              customerId: { in: relatedCustomerIds },
              reason: { isCustomerRefusal: true },
              order: { paymentMethod: { kind: 'COD' } },
            },
          }),
          this.prisma.shipment.count({
            where: {
              order: { customerId: { in: relatedCustomerIds }, deletedAt: null },
              OR: [
                { deliveryFailureReason: { not: null } },
                { shipmentStatus: 'DELIVERY_FAILED' },
              ],
            },
          }),
          this.prisma.callAttempt.count({
            where: {
              order: { customerId: { in: relatedCustomerIds }, deletedAt: null },
              attemptedAt: { gte: thirtyDaysAgo },
              outcome: { countsAsUnanswered: true },
            },
          }),
        ]);

      totalOrders = orders.length;
      cancelledOrders = orders.filter((o) => o.status === 'CANCELLED').length;
      returnedOrders = orders.filter(
        (o) => o.status === 'RETURNED' || o.status === 'RETURN_REQUESTED',
      ).length;
      codRefusals = codRefusalCount;
      failedDeliveries = failedShipmentCount;
      unansweredCalls30d = unansweredCount;
    }

    if (codRefusals >= codRefusalHigh) {
      indicators.push({
        code: 'COD_REFUSAL',
        severity: 'HIGH',
        message: `${codRefusals} COD customer refusal return(s) recorded`,
        count: codRefusals,
        threshold: codRefusalHigh,
      });
    } else if (codRefusals >= codRefusalWarn) {
      indicators.push({
        code: 'COD_REFUSAL',
        severity: 'WARN',
        message: `${codRefusals} COD customer refusal return(s) recorded`,
        count: codRefusals,
        threshold: codRefusalWarn,
      });
    } else if (codRefusals === 1) {
      indicators.push({
        code: 'COD_REFUSAL',
        severity: 'INFO',
        message: '1 prior COD customer refusal return recorded',
        count: 1,
        threshold: 1,
      });
    }

    if (failedDeliveries >= failedDeliveryWarn) {
      indicators.push({
        code: 'FAILED_DELIVERY',
        severity: 'WARN',
        message: `${failedDeliveries} failed delivery shipment(s) recorded`,
        count: failedDeliveries,
        threshold: failedDeliveryWarn,
      });
    }

    if (totalOrders >= minOrdersForRatio && totalOrders > 0) {
      const cancelRatio = cancelledOrders / totalOrders;
      if (cancelRatio >= cancelRatioThreshold) {
        indicators.push({
          code: 'FREQUENT_CANCEL',
          severity: 'WARN',
          message: `Cancellation rate is ${Math.round(cancelRatio * 100)}% (${cancelledOrders}/${totalOrders})`,
          count: cancelledOrders,
          ratio: Number(cancelRatio.toFixed(4)),
          threshold: cancelRatioThreshold,
        });
      }

      const returnRatio = returnedOrders / totalOrders;
      if (returnRatio >= returnRatioThreshold) {
        indicators.push({
          code: 'HIGH_RETURN',
          severity: 'WARN',
          message: `Return rate is ${Math.round(returnRatio * 100)}% (${returnedOrders}/${totalOrders})`,
          count: returnedOrders,
          ratio: Number(returnRatio.toFixed(4)),
          threshold: returnRatioThreshold,
        });
      }
    }

    if (unansweredCalls30d >= unansweredCalls30dThreshold) {
      indicators.push({
        code: 'CALL_UNANSWERED',
        severity: 'INFO',
        message: `${unansweredCalls30d} unanswered/wrong-number call attempts in the last 30 days`,
        count: unansweredCalls30d,
        threshold: unansweredCalls30dThreshold,
      });
    }

    const hasHigh = indicators.some((i) => i.severity === 'HIGH');
    const warnCount = indicators.filter((i) => i.severity === 'WARN').length;
    const suggestedLabel: RiskCheckResultDto['suggestedLabel'] = hasHigh
      ? 'SUSPICIOUS'
      : warnCount >= 2
        ? 'REVIEW_REQUIRED'
        : 'NORMAL';

    const bookingBlocked = targetCustomer
      ? (await this.isBookingBlocked(targetCustomer.id)).blocked
      : false;

    return {
      customerId: targetCustomer?.id ?? null,
      currentRiskLabel: targetCustomer?.riskLabel ?? null,
      bookingBlocked,
      suggestedLabel,
      indicators,
      matches,
      metrics: {
        totalOrders,
        cancelledOrders,
        returnedOrders,
        codRefusals,
        failedDeliveries,
        unansweredCalls30d,
      },
    };
  }

  async createReview(
    customerId: string,
    dto: CreateRiskReviewDto,
    actor: AuthUser,
  ) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: { id: true, customerCode: true, fullName: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    if (dto.orderId) {
      const order = await this.prisma.order.findFirst({
        where: { id: dto.orderId, deletedAt: null },
        select: { id: true },
      });
      if (!order) {
        throw AppError.notFound(`Order ${dto.orderId} not found`);
      }
    }

    const riskSnapshot = await this.check({ customerId });

    return this.prisma.$transactionWithRetry(async (tx) => {
      const review = await tx.customerRiskReview.create({
        data: {
          customerId,
          orderId: dto.orderId ?? null,
          decision: dto.decision,
          reason: dto.reason.trim(),
          notes: dto.notes?.trim() || null,
          indicatorsSnapshot: riskSnapshot as unknown as Prisma.InputJsonValue,
          reviewedBy: actor.id,
          createdBy: actor.id,
          updatedBy: actor.id,
        },
        include: {
          reviewedByUser: { select: { id: true, fullName: true, email: true } },
        },
      });

      if (dto.decision === 'REFER_TO_MANAGEMENT') {
        const managerUsers = await tx.user.findMany({
          where: {
            isActive: true,
            role: {
              name: { in: ['Manager', 'Administrator'] },
            },
          },
          select: { id: true },
        });

        if (managerUsers.length > 0) {
          await tx.task.createMany({
            data: managerUsers.map((mgr) => ({
              taskType: 'RISK_REVIEW',
              title: `Risk review referred for ${customer.customerCode} (${customer.fullName})`,
              entityType: 'Customer',
              entityId: customerId,
              assignedTo: mgr.id,
              assignedBy: actor.id,
              status: 'OPEN',
              note: dto.reason.trim(),
              createdBy: actor.id,
              updatedBy: actor.id,
            })),
          });
        }

        await this.notificationsService.emit(
          'RISK_REFERRED',
          { useRule: true },
          {
            title: `Customer ${customer.customerCode} referred for risk review`,
            body: dto.reason.trim(),
            entityType: 'Customer',
            entityId: customerId,
            severity: 'HIGH',
          },
          undefined,
          tx,
        );
      }

      await this.auditService.log(
        {
          userId: actor.id,
          action: 'CUSTOMER_RISK_REVIEW',
          entityType: 'CustomerRiskReview',
          entityId: review.id,
          after: {
            customerId,
            decision: dto.decision,
            reason: dto.reason.trim(),
            orderId: dto.orderId ?? null,
          },
          meta: {
            important: dto.decision === 'REFER_TO_MANAGEMENT' || dto.decision === 'DO_NOT_PROCEED',
            summary: `Risk review (${dto.decision}) for ${customer.customerCode}`,
          },
        },
        tx,
      );

      return review;
    });
  }

  async listReviews(customerId: string) {
    const customer = await this.prisma.customer.findFirst({
      where: { id: customerId, deletedAt: null },
      select: { id: true },
    });
    if (!customer) {
      throw AppError.notFound(`Customer ${customerId} not found`);
    }

    return this.prisma.customerRiskReview.findMany({
      where: { customerId },
      orderBy: { reviewedAt: 'desc' },
      include: {
        reviewedByUser: { select: { id: true, fullName: true, email: true } },
        order: { select: { id: true, orderNumber: true, status: true } },
      },
    });
  }
}
