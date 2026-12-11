import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator';
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { CreateTaskDto, ListTasksQueryDto, UpdateTaskDto } from './dto/tasks.dto';
import { TasksService } from './tasks.service';

@ApiTags('Tasks')
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasksService: TasksService) {}

  @Get()
  @ApiOperation({ summary: 'TSK-01: List tasks' })
  list(@Query() query: ListTasksQueryDto, @CurrentUser() actor: AuthUser) {
    return this.tasksService.list(query, actor);
  }

  @Get('counts')
  @ApiOperation({ summary: 'TSK-04: Get open and overdue task counts' })
  getCounts(@CurrentUser() actor: AuthUser) {
    return this.tasksService.getCounts(actor);
  }

  @Post()
  @RequirePermissions('tasks.assign')
  @ApiOperation({ summary: 'TSK-02: Create and assign task' })
  create(@Body() dto: CreateTaskDto, @CurrentUser() actor: AuthUser) {
    return this.tasksService.create(dto, actor);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'TSK-03: Update task status or note' })
  update(
    @Param('id', ParseUuidPipe) id: string,
    @Body() dto: UpdateTaskDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.tasksService.update(id, dto, actor);
  }
}
