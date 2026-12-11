import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CommitImportDto,
  ListImportsQueryDto,
  UploadImportBodyDto,
} from './dto/imports.dto';
import { ImportsService } from './imports.service';

@ApiTags('Imports')
@Controller('imports')
@RequireAnyPermission('products.import', 'customers.update')
export class ImportsController {
  constructor(private readonly importsService: ImportsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'IMP-01: Upload CSV/XLSX file and run validation report' })
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: UploadImportBodyDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.importsService.uploadAndValidate(file, body.importType, actor);
  }

  @Get()
  @ApiOperation({ summary: 'IMP-05: List bulk import jobs' })
  list(@Query() query: ListImportsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.importsService.list(query, actor);
  }

  @Get('templates/:type')
  @ApiOperation({ summary: 'IMP-04: Download CSV import template by type' })
  async downloadTemplate(
    @Param('type') type: string,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.importsService.getTemplate(type, actor);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Get(':id')
  @ApiOperation({ summary: 'IMP-02: Get import validation report' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.importsService.getById(id, actor);
  }

  @Post(':id/commit')
  @ApiOperation({ summary: 'IMP-03: Commit validated import rows atomically' })
  commit(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: CommitImportDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.importsService.commit(id, dto, actor);
  }
}
