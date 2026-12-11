import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CreateSupplierPaymentDto,
  ListSupplierPaymentsQueryDto,
  VoidSupplierPaymentDto,
} from './dto/supplier-payments.dto';
import { SupplierPaymentsService } from './supplier-payments.service';

@ApiTags('Supplier Payments')
@Controller('supplier-payments')
export class SupplierPaymentsController {
  constructor(private readonly supplierPaymentsService: SupplierPaymentsService) {}

  @Get()
  @RequirePermissions('supplier_payments.view')
  @ApiOperation({ summary: 'SPAY-01: List supplier payments' })
  list(@Query() query: ListSupplierPaymentsQueryDto) {
    return this.supplierPaymentsService.list(query);
  }

  @Post()
  @Idempotent()
  @RequirePermissions('supplier_payments.create')
  @ApiOperation({
    summary:
      'SPAY-02: Record supplier payment (GRN allocations, advances, CASH_OUT without expense)',
  })
  create(@Body() dto: CreateSupplierPaymentDto, @CurrentUser() actor: AuthUser) {
    return this.supplierPaymentsService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('supplier_payments.view')
  @ApiOperation({ summary: 'SPAY-03: Get supplier payment details' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.supplierPaymentsService.getById(id);
  }

  @Post(':id/void')
  @RequirePermissions('supplier_payments.create', 'accounts.financial')
  @ApiOperation({
    summary: 'SPAY-04: Void supplier payment and reverse ledger & drawer movement',
  })
  voidPayment(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: VoidSupplierPaymentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.supplierPaymentsService.voidPayment(id, dto, actor);
  }
}
