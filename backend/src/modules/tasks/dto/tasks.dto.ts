import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationQueryDto } from '../../../common/dto/pagination.dto';

export class ListTasksQueryDto extends PaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  mine?: boolean = true;

  @IsOptional()
  @IsIn(['OPEN', 'DONE', 'CANCELLED'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  type?: string;
}

export class CreateTaskDto {
  @IsString()
  @MaxLength(30)
  taskType!: string;

  @IsString()
  @MaxLength(150)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  entityType?: string;

  @IsOptional()
  @IsUUID()
  entityId?: string;

  @IsUUID()
  assignedTo!: string;

  @IsOptional()
  @IsDateString()
  dueAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class UpdateTaskDto {
  @IsOptional()
  @IsIn(['OPEN', 'DONE', 'CANCELLED'])
  status?: 'OPEN' | 'DONE' | 'CANCELLED';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
