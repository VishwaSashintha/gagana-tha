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
  Query,
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  CreateGrnDto,
  ListGrnsQueryDto,
  PostGrnDto,
  ReverseGrnDto,
  UpdateGrnDto,
} from './dto/grns.dto';
import { GrnsService } from './grns.service';

@ApiTags('GRNs')
@Controller('grns')
export class GrnsController {
  constructor(private readonly grnsService: GrnsService) {}

  @Get()
  @RequirePermissions('purchasing.view')
  @ApiOperation({ summary: 'GRN-01: List goods received notes' })
  list(@Query() query: ListGrnsQueryDto, @CurrentUser() actor: AuthUser) {
    return this.grnsService.list(query, actor);
  }

  @Post()
  @Idempotent()
  @RequirePermissions('purchasing.receive_grn')
  @ApiOperation({ summary: 'GRN-02: Create draft GRN (from PO or direct)' })
  create(@Body() dto: CreateGrnDto, @CurrentUser() actor: AuthUser) {
    return this.grnsService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('purchasing.view')
  @ApiOperation({ summary: 'GRN-03: Get GRN details with variances' })
  getById(@Param('id', ParseUuidPipe) id: string, @CurrentUser() actor: AuthUser) {
    return this.grnsService.getById(id, actor);
  }

  @Patch(':id')
  @RequirePermissions('purchasing.receive_grn')
  @ApiOperation({ summary: 'GRN-04: Update draft GRN (409 if already posted)' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateGrnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.grnsService.update(id, dto, actor);
  }

  @Post(':id/post')
  @RequirePermissions('purchasing.post_grn')
  @ApiOperation({
    summary: 'GRN-05: Atomically post GRN (landed costs, stock, WAC, PO, ledger)',
  })
  post(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: PostGrnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.grnsService.post(id, dto, actor);
  }

  @Post(':id/reverse')
  @RequirePermissions('purchasing.reverse_grn')
  @ApiOperation({
    summary: 'GRN-06: Reverse posted GRN (stock, WAC, PO progress, ledger)',
  })
  reverse(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ReverseGrnDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.grnsService.reverse(id, dto, actor);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('purchasing.receive_grn')
  @ApiOperation({ summary: 'GRN-07: Delete draft GRN' })
  async deleteDraft(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.grnsService.deleteDraft(id, actor);
  }

  @Get(':id/pdf')
  @RequirePermissions('purchasing.view')
  @ApiOperation({ summary: 'GRN-08: Download GRN PDF' })
  async pdf(@Param('id', ParseUuidPipe) id: string, @Res() res: Response): Promise<void> {
    const file = await this.grnsService.renderPdf(id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${file.filename}"`);
    res.send(file.buffer);
  }
}
