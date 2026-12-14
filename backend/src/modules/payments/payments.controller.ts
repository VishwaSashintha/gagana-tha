import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ListPaymentsQueryDto,
  RecordOrderPaymentDto,
  RefundOrderDto,
  VerifyPaymentDto,
} from './dto/payments.dto';
import { PaymentsService } from './payments.service';

@ApiTags('Payments')
@Controller()
export class PaymentsController {
  constructor(private readonly paymentsService: PaymentsService) {}

  @Get('payments')
  @RequirePermissions('payments.view')
  @ApiOperation({ summary: 'PAY-01: List payments across orders & store sales' })
  list(@Query() query: ListPaymentsQueryDto) {
    return this.paymentsService.list(query);
  }

  @Post('orders/:id/payments')
  @Idempotent()
  @RequirePermissions('payments.record')
  @ApiOperation({ summary: 'PAY-02: Record payment against an order' })
  recordForOrder(
    @Param('id', ParseUuidPipe) orderId: string,
    @Body() dto: RecordOrderPaymentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.paymentsService.recordForOrder(orderId, dto, actor);
  }

  @Post('payments/:id/verify')
  @RequirePermissions('payments.verify')
  @ApiOperation({ summary: 'PAY-03: Confirm or reject awaiting bank transfer payment' })
  verify(
    @Param('id', ParseUuidPipe) paymentId: string,
    @Body() dto: VerifyPaymentDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.paymentsService.verify(paymentId, dto, actor);
  }

  @Get('payments/:id')
  @RequirePermissions('payments.view')
  @ApiOperation({ summary: 'PAY-04: Get payment details' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.paymentsService.getById(id, actor);
  }

  @Post('orders/:id/refunds')
  @RequirePermissions('payments.refund')
  @ApiOperation({ summary: 'PAY-05: Record refund payment against an order' })
  refundOrder(
    @Param('id', ParseUuidPipe) orderId: string,
    @Body() dto: RefundOrderDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.paymentsService.refundOrder(orderId, dto, actor);
  }
}
