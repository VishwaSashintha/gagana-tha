import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'admin@gaganatharu.lk' })
  @IsString()
  @MinLength(1)
  email!: string;

  @ApiProperty({ example: 'ChangeMeNow!123' })
  @IsString()
  @MinLength(1)
  password!: string;
}
