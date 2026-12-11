import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { withMeta } from '../../common/interceptors/response-envelope.interceptor';
import { ReportExporterService } from './report-exporter.service';
import { ReportRegistryService } from './report-registry.service';

@ApiTags('Reports')
@Controller('reports')
export class ReportsController {
  constructor(
    private readonly registry: ReportRegistryService,
    private readonly exporter: ReportExporterService,
  ) {}

  @Get()
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'RPT-01: List available reports permitted for caller' })
  listReports(@CurrentUser() actor: AuthUser) {
    return this.registry.listForUser(actor);
  }

  @Get(':key')
  @RequirePermissions('reports.view')
  @ApiOperation({ summary: 'RPT-02: Execute report in json, pdf, xlsx, or csv format' })
  async runReport(
    @Param('key') key: string,
    @Query() rawQuery: Record<string, string | undefined>,
    @CurrentUser() actor: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ) {
    const { format, result } = await this.registry.execute(key, rawQuery, actor);

    if (format !== 'json') {
      await this.exporter.streamResponse(res, format, result);
      return;
    }

    const payload = {
      title: result.title,
      params: result.params,
      columns: result.columns,
      rows: result.rows,
      ...(result.totals ? { totals: result.totals } : {}),
    };

    return result.meta ? withMeta(payload, result.meta) : payload;
  }
}
