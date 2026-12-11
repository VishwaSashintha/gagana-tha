import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CodService } from './cod.service';
import {
  CodSummaryQueryDto,
  CreateCodSettlementDto,
  ImportCodSettlementsDto,
  ListCodQueryDto,
  ListCodSettlementsQueryDto,
  UpdateCodCollectionDto,
} from './dto/cod.dto';

@ApiTags('COD')
@Controller('cod')
export class CodController {
  constructor(private readonly codService: CodService) {}

  @Get()
  @RequirePermissions('cod.view')
  @ApiOperation({ summary: 'COD-01: List COD records' })
  list(@Query() query: ListCodQueryDto) {
    return this.codService.list(query);
  }

  @Get('settlements')
  @RequirePermissions('cod.view')
  @ApiOperation({ summary: 'COD-07: List COD settlement batches' })
  listSettlements(@Query() query: ListCodSettlementsQueryDto) {
    return this.codService.listSettlements(query);
  }

  @Get('summary')
  @RequirePermissions('cod.view')
  @ApiOperation({ summary: 'COD-08: COD reconciliation summary' })
  getSummary(@Query() query: CodSummaryQueryDto) {
    return this.codService.getSummary(query);
  }

  @Post('settlements')
  @Idempotent()
  @RequirePermissions('cod.reconcile')
  @ApiOperation({ summary: 'COD-04: Create COD settlement batch' })
  createSettlement(@Body() dto: CreateCodSettlementDto, @CurrentUser() actor: AuthUser) {
    return this.codService.createSettlement(dto, actor);
  }

  @Post('settlements/import')
  @RequirePermissions('cod.reconcile')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 4 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'COD-05: Preview or commit COD settlements CSV import' })
  importSettlements(
    @Body() dto: ImportCodSettlementsDto,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.codService.importSettlements(dto.courierId, dto.mode, file, actor);
  }

  @Post('sync/:courierId')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('cod.reconcile')
  @ApiOperation({ summary: 'COD-06: Trigger COD settlement sync job' })
  triggerSync(
    @Param('courierId', ParseUuidPipe) courierId: string,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.codService.triggerSync(courierId, actor);
  }

  @Get(':id')
  @RequirePermissions('cod.view')
  @ApiOperation({ summary: 'COD-02: Get COD record with settlement history' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.codService.getById(id);
  }

  @Patch(':id')
  @Idempotent()
  @RequirePermissions('cod.reconcile')
  @ApiOperation({ summary: 'COD-03: Update manual COD collection amount/status' })
  updateCollection(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateCodCollectionDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.codService.updateCollection(id, dto, actor);
  }
}
