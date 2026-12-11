import { IsDateString, IsIn, IsOptional } from 'class-validator';
import { DatePreset } from '../../../common/utils/time';

export const DASHBOARD_PRESETS: readonly DatePreset[] = [
  'today',
  'yesterday',
  'this_week',
  'this_month',
  'last_month',
  'this_year',
  'custom',
] as const;

export class DashboardQueryDto {
  @IsOptional()
  @IsIn(DASHBOARD_PRESETS)
  preset?: DatePreset = 'today';

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}
