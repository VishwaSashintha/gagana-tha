import { Body, Controller, Get, Param, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CreateSupplierReturnDto,
  ListSupplierReturnsQueryDto,
} from './dto/supplier-returns.dto';
import { SupplierReturnsService } from './supplier-returns.service';

@ApiTags('Supplier Returns')
@Controller('supplier-returns')
export class SupplierReturnsController {
  constructor(private readonly supplierReturnsService: SupplierReturnsService) {}

  @Get()
  @RequirePermissions('purchasing.view')
  @ApiOperation({ summary: 'SRT-01: List supplier returns' })
  list(@Query() query: ListSupplierReturnsQueryDto) {
    return this.supplierReturnsService.list(query);
  }

  @Post()
  @RequirePermissions('purchasing.supplier_return')
  @ApiOperation({
    summary: 'SRT-02: Create supplier return (stock deduction & debit note ledger entry)',
  })
  create(@Body() dto: CreateSupplierReturnDto, @CurrentUser() actor: AuthUser) {
    return this.supplierReturnsService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('purchasing.view')
  @ApiOperation({ summary: 'SRT-03: Get supplier return details' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.supplierReturnsService.getById(id);
  }
}
