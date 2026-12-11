import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CreateSupplierDto,
  ListSuppliersQueryDto,
  PayablesAgingQueryDto,
  SupplierStatementQueryDto,
  UpdateSupplierDto,
  UpdateSupplierProductsDto,
} from './dto/suppliers.dto';
import { SupplierLedgerService } from './supplier-ledger.service';
import { SuppliersService } from './suppliers.service';

@ApiTags('Suppliers')
@Controller('suppliers')
export class SuppliersController {
  constructor(
    private readonly suppliersService: SuppliersService,
    private readonly supplierLedgerService: SupplierLedgerService,
  ) {}

  @Get()
  @RequirePermissions('suppliers.view')
  @ApiOperation({ summary: 'SUP-01: List suppliers with outstanding balance (gated)' })
  list(@Query() query: ListSuppliersQueryDto, @CurrentUser() actor: AuthUser) {
    return this.suppliersService.list(query, actor);
  }

  @Post()
  @RequirePermissions('suppliers.manage')
  @ApiOperation({
    summary: 'SUP-02: Create supplier with encrypted bank & optional opening balance',
  })
  create(@Body() dto: CreateSupplierDto, @CurrentUser() actor: AuthUser) {
    return this.suppliersService.create(dto, actor);
  }

  @Get('payables')
  @RequirePermissions('supplier_payments.view')
  @ApiOperation({ summary: 'SPAY-05: Get supplier payables aging buckets and balances' })
  getPayablesAging(@Query() query: PayablesAgingQueryDto) {
    return this.supplierLedgerService.getPayablesAging({
      supplierId: query.supplierId,
      overdueOnly: query.overdueOnly === 'true',
    });
  }

  @Get(':id')
  @RequirePermissions('suppliers.view')
  @ApiOperation({ summary: 'SUP-03: Get supplier details, mapped products, and summary' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.suppliersService.getById(id, actor);
  }

  @Patch(':id')
  @RequirePermissions('suppliers.manage')
  @ApiOperation({ summary: 'SUP-04: Update supplier profile and bank details' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateSupplierDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.suppliersService.update(id, dto, actor);
  }

  @Post(':id/deactivate')
  @RequirePermissions('suppliers.manage')
  @ApiOperation({ summary: 'SUP-05: Deactivate supplier (history preserved)' })
  deactivate(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.suppliersService.setActiveStatus(id, 'INACTIVE', actor);
  }

  @Post(':id/activate')
  @RequirePermissions('suppliers.manage')
  @ApiOperation({ summary: 'SUP-06: Reactivate supplier' })
  activate(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.suppliersService.setActiveStatus(id, 'ACTIVE', actor);
  }

  @Get(':id/statement')
  @RequirePermissions('supplier_payments.view')
  @ApiOperation({
    summary: 'SUP-07: Get supplier ledger statement as JSON, PDF, or XLSX',
  })
  async statement(
    @Param('id', ParseUuidPipe) id: string,
    @Query() query: SupplierStatementQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const out = await this.suppliersService.exportStatement(id, query);
    if (out.format === 'json') {
      return out.data;
    }
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
    res.send(out.buffer);
    return undefined;
  }

  @Put(':id/products')
  @RequirePermissions('suppliers.manage')
  @ApiOperation({ summary: 'SUP-08: Replace supplier-product SKU mappings' })
  replaceProducts(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateSupplierProductsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.suppliersService.replaceProducts(id, dto, actor);
  }
}
