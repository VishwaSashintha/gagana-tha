import { Body, Controller, Get, Param, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CouriersService } from './couriers.service';
import {
  CourierCitiesQueryDto,
  CreateCourierDto,
  ListCouriersQueryDto,
  SetCourierCredentialsDto,
  SuggestCourierQueryDto,
  UpdateCourierDto,
  UpdateStatusMappingsDto,
} from './dto/couriers.dto';
import { StatusMappingService } from './status-mapping.service';

@ApiTags('Couriers')
@Controller('couriers')
export class CouriersController {
  constructor(
    private readonly couriersService: CouriersService,
    private readonly statusMappingService: StatusMappingService,
  ) {}

  @Get('connectors')
  @RequirePermissions('couriers.manage')
  @ApiOperation({ summary: 'CRR-12: List available courier API connectors' })
  listConnectors() {
    return this.couriersService.listConnectors();
  }

  @Get('suggest')
  @RequirePermissions('orders.create')
  @ApiOperation({ summary: 'CRR-14: Suggest advisory courier for district' })
  suggest(@Query() query: SuggestCourierQueryDto) {
    return this.couriersService.suggestForDistrict(query);
  }

  @Get()
  @RequirePermissions('couriers.view', 'orders.create', 'deliveries.view')
  @ApiOperation({ summary: 'CRR-01: List couriers' })
  list(@Query() query: ListCouriersQueryDto) {
    return this.couriersService.list(query);
  }

  @Post()
  @RequirePermissions('couriers.manage')
  @ApiOperation({ summary: 'CRR-02: Create courier' })
  create(@Body() dto: CreateCourierDto, @CurrentUser() actor: AuthUser) {
    return this.couriersService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('couriers.view')
  @ApiOperation({ summary: 'CRR-03: Get courier details' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.couriersService.getById(id);
  }

  @Patch(':id')
  @RequirePermissions('couriers.manage')
  @ApiOperation({ summary: 'CRR-04: Update courier' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateCourierDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.couriersService.update(id, dto, actor);
  }

  @Post(':id/activate')
  @RequirePermissions('couriers.manage')
  @ApiOperation({ summary: 'CRR-05: Activate courier' })
  activate(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.couriersService.activate(id, actor);
  }

  @Post(':id/deactivate')
  @RequirePermissions('couriers.manage')
  @ApiOperation({ summary: 'CRR-06: Deactivate courier' })
  deactivate(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.couriersService.deactivate(id, actor);
  }

  @Post(':id/set-default')
  @RequirePermissions('couriers.manage')
  @ApiOperation({ summary: 'CRR-07: Set default courier' })
  setDefault(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.couriersService.setDefault(id, actor);
  }

  @Put(':id/credentials')
  @RequirePermissions('couriers.credentials')
  @ApiOperation({ summary: 'CRR-08: Set encrypted courier credentials' })
  setCredentials(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: SetCourierCredentialsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.couriersService.setCredentials(id, dto, actor);
  }

  @Post(':id/test-connection')
  @RequirePermissions('couriers.credentials')
  @ApiOperation({ summary: 'CRR-09: Test API courier connection' })
  testConnection(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.couriersService.testConnection(id, actor);
  }

  @Get(':id/status-mappings')
  @RequirePermissions('couriers.mappings', 'couriers.view')
  @ApiOperation({ summary: 'CRR-10: List courier status mappings' })
  listStatusMappings(@Param('id', ParseUuidPipe) id: string) {
    return this.statusMappingService.list(id);
  }

  @Put(':id/status-mappings')
  @RequirePermissions('couriers.mappings')
  @ApiOperation({ summary: 'CRR-11: Upsert courier status mappings' })
  upsertStatusMappings(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateStatusMappingsDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.statusMappingService.upsertMappings(id, dto.mappings, actor.id);
  }

  @Get(':id/cities')
  @RequirePermissions('orders.create', 'couriers.view')
  @ApiOperation({ summary: 'CRR-13: List courier cities (cached 24h)' })
  listCities(
    @Param('id', ParseUuidPipe) id: string,
    @Query() query: CourierCitiesQueryDto,
  ) {
    return this.couriersService.listCities(id, query);
  }
}
