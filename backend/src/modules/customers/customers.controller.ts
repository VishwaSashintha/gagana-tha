import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import {
  RequireAnyPermission,
  RequirePermissions,
} from '../../common/decorators/permissions.decorator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CustomersService } from './customers.service';
import {
  ArchiveCustomerDto,
  ChangeRiskLabelDto,
  CreateCustomerDto,
  CreateCustomerFlagDto,
  CustomerAddressInputDto,
  CustomerLookupQueryDto,
  ExportCustomersQueryDto,
  ListCustomersQueryDto,
  ResolveCustomerFlagDto,
  UpdateCustomerAddressDto,
  UpdateCustomerDto,
} from './dto/customers.dto';

@ApiTags('Customers')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @Get()
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'CUS-01: Search and list customers' })
  list(@Query() query: ListCustomersQueryDto) {
    return this.customersService.list(query);
  }

  @Get('lookup')
  @RequireAnyPermission('customers.view', 'orders.create', 'leads.create')
  @ApiOperation({ summary: 'CUS-05: Fast lookup of matching customers by phone/name' })
  lookup(@Query() query: CustomerLookupQueryDto) {
    return this.customersService.lookup(query);
  }

  @Get('export')
  @RequirePermissions('customers.export')
  @ApiOperation({ summary: 'CUS-16: Export filtered customers as CSV or XLSX' })
  async export(
    @Query() query: ExportCustomersQueryDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.customersService.exportCustomers(query, actor);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Post()
  @Idempotent()
  @RequirePermissions('customers.create')
  @ApiOperation({ summary: 'CUS-02: Create customer with duplicate phone check' })
  create(@Body() dto: CreateCustomerDto, @CurrentUser() actor: AuthUser) {
    return this.customersService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'CUS-03: Get customer profile with stats, flags, addresses' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.customersService.getById(id, actor);
  }

  @Patch(':id')
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'CUS-04: Update customer profile (version locked)' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateCustomerDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.update(id, dto, actor);
  }

  @Get(':id/history')
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'CUS-06: Get customer order, return, and call history' })
  getHistory(
    @Param('id', ParseUuidPipe) id: string,
    @Query() query: PaginationQueryDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.getHistory(id, query, actor);
  }

  @Get(':id/addresses')
  @RequirePermissions('customers.view')
  @ApiOperation({ summary: 'CUS-07: List customer addresses' })
  listAddresses(@Param('id', ParseUuidPipe) id: string) {
    return this.customersService.listAddresses(id);
  }

  @Post(':id/addresses')
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'CUS-08: Add customer address' })
  addAddress(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CustomerAddressInputDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.addAddress(id, dto, actor);
  }

  @Patch(':id/addresses/:aid')
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'CUS-09: Update customer address' })
  updateAddress(
    @Param('id', ParseUuidPipe) id: string,
    @Param('aid', ParseUuidPipe) aid: string,
    @Body() dto: UpdateCustomerAddressDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.updateAddress(id, aid, dto, actor);
  }

  @Delete(':id/addresses/:aid')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('customers.update')
  @ApiOperation({ summary: 'CUS-10: Soft-delete customer address' })
  async removeAddress(
    @Param('id', ParseUuidPipe) id: string,
    @Param('aid', ParseUuidPipe) aid: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.customersService.removeAddress(id, aid, actor);
  }

  @Post(':id/flags')
  @RequirePermissions('customers.flag')
  @ApiOperation({ summary: 'CUS-11: Add flag on customer' })
  addFlag(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CreateCustomerFlagDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.addFlag(id, dto, actor);
  }

  @Post(':id/flags/:flagId/resolve')
  @RequirePermissions('customers.flag')
  @ApiOperation({ summary: 'CUS-12: Resolve an active customer flag' })
  resolveFlag(
    @Param('id', ParseUuidPipe) id: string,
    @Param('flagId', ParseUuidPipe) flagId: string,
    @Body() dto: ResolveCustomerFlagDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.resolveFlag(id, flagId, dto, actor);
  }

  @Put(':id/risk-label')
  @RequirePermissions('customers.risk_manage')
  @ApiOperation({ summary: 'CUS-13: Manually change customer risk label' })
  changeRiskLabel(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ChangeRiskLabelDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.customersService.changeRiskLabel(id, dto, actor);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('customers.archive')
  @ApiOperation({ summary: 'CUS-14: Archive customer' })
  async archive(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ArchiveCustomerDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.customersService.archive(id, dto, actor);
  }

  @Post(':id/restore')
  @RequirePermissions('customers.archive')
  @ApiOperation({ summary: 'CUS-15: Restore archived customer' })
  restore(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.customersService.restore(id, actor);
  }
}
