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
  Res,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Idempotent } from '../../common/decorators/idempotent.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import {
  ApproveExpenseDto,
  ArchiveExpenseDto,
  CreateExpenseDto,
  ExportExpensesQueryDto,
  ListExpensesQueryDto,
  RejectExpenseDto,
  UpdateExpenseDto,
} from './dto/expenses.dto';
import { ExpensesService } from './expenses.service';

@ApiTags('Expenses')
@Controller('expenses')
export class ExpensesController {
  constructor(private readonly expensesService: ExpensesService) {}

  @Get()
  @RequirePermissions('expenses.view')
  @ApiOperation({ summary: 'EXP-01: List expenses with filters' })
  list(@Query() query: ListExpensesQueryDto) {
    return this.expensesService.list(query);
  }

  @Get('export')
  @RequirePermissions('expenses.view', 'reports.export')
  @ApiOperation({ summary: 'EXP-08: Export filtered expenses as CSV or XLSX' })
  async export(
    @Query() query: ExportExpensesQueryDto,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.expensesService.exportExpenses(query, actor);
    res.setHeader('Content-Type', file.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.send(file.buffer);
  }

  @Post()
  @Idempotent()
  @RequirePermissions('expenses.create')
  @ApiOperation({
    summary: 'EXP-02: Create expense with approval threshold & drawer CASH_OUT hook',
  })
  create(@Body() dto: CreateExpenseDto, @CurrentUser() actor: AuthUser) {
    return this.expensesService.create(dto, actor);
  }

  @Get(':id')
  @RequirePermissions('expenses.view')
  @ApiOperation({ summary: 'EXP-03: Get expense details' })
  getById(@Param('id', ParseUuidPipe) id: string) {
    return this.expensesService.getById(id);
  }

  @Patch(':id')
  @RequirePermissions('expenses.update')
  @ApiOperation({
    summary: 'EXP-04: Update expense (blocked when period closed unless override)',
  })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expensesService.update(id, dto, actor);
  }

  @Post(':id/approve')
  @RequirePermissions('expenses.approve')
  @ApiOperation({ summary: 'EXP-05: Approve pending expense' })
  approve(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ApproveExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expensesService.approve(id, dto, actor);
  }

  @Post(':id/reject')
  @RequirePermissions('expenses.approve')
  @ApiOperation({ summary: 'EXP-06: Reject pending expense' })
  reject(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: RejectExpenseDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.expensesService.reject(id, dto, actor);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('expenses.archive')
  @ApiOperation({
    summary: 'EXP-07: Soft-archive expense and reverse closed shift cash movement',
  })
  async archive(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: ArchiveExpenseDto,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.expensesService.archive(id, dto, actor);
  }
}
