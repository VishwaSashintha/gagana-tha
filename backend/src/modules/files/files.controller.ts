import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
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
import { ParseUuidPipe } from '../../common/pipes/parse-uuid.pipe';
import { ListFilesQueryDto, UploadFileBodyDto } from './dto/files.dto';
import { FilesService } from './files.service';

@ApiTags('Files')
@Controller('files')
export class FilesController {
  constructor(private readonly filesService: FilesService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 4 * 1024 * 1024 },
    }),
  )
  @ApiOperation({ summary: 'FILE-01: Upload file attachment (max 4 MB)' })
  upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() body: UploadFileBodyDto,
    @CurrentUser() actor: AuthUser,
  ) {
    return this.filesService.upload(file, body, actor);
  }

  @Get()
  @ApiOperation({ summary: 'FILE-04: List attachments for an entity' })
  listByEntity(@Query() query: ListFilesQueryDto, @CurrentUser() actor: AuthUser) {
    return this.filesService.listByEntity(query, actor);
  }

  @Get(':id')
  @ApiOperation({ summary: 'FILE-02: Redirect to signed download URL' })
  async downloadRedirect(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
    @Res() res: Response,
  ): Promise<void> {
    const url = await this.filesService.getSignedRedirectUrl(id, actor);
    res.redirect(HttpStatus.FOUND, url);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'FILE-03: Delete file attachment' })
  async delete(
    @Param('id', ParseUuidPipe) id: string,
    @CurrentUser() actor: AuthUser,
  ): Promise<void> {
    await this.filesService.delete(id, actor);
  }
}
