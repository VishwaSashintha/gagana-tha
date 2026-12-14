import { ConfigService } from '@nestjs/config';
import { AuthUser } from '../../common/decorators/current-user.decorator';
import { ErrorCodes } from '../../common/errors/error-codes';
import { PeriodGuardService } from '../../common/utils/period-guard.service';
import { AppConfiguration } from '../../config/configuration';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { FilesService } from './files.service';
import { StorageService } from './storage.service';

describe('FilesService (FILE-01..04)', () => {
  const actor: AuthUser = {
    id: 'user-1',
    email: 'staff@gt.lk',
    fullName: 'Staff',
    roleId: 'r1',
    roleName: 'Data Entry',
    isSystemAdmin: false,
    branchId: null,
    tokenVersion: 1,
    permissions: ['orders.view', 'orders.create'],
  };

  const config = {
    get: jest.fn().mockReturnValue({ uploadMaxBytes: 4 * 1024 * 1024 }),
  } as unknown as ConfigService<AppConfiguration, true>;

  it('rejects files over 4 MB and unsupported magic bytes', async () => {
    const service = new FilesService(
      {} as PrismaService,
      {} as StorageService,
      config,
      { log: jest.fn() } as unknown as AuditService,
      {} as PeriodGuardService,
    );

    const bigFile = {
      size: 5 * 1024 * 1024,
      mimetype: 'image/png',
      originalname: 'big.png',
      buffer: Buffer.alloc(10),
    } as Express.Multer.File;

    await expect(service.upload(bigFile, {}, actor)).rejects.toMatchObject({
      code: ErrorCodes.FILE_TOO_LARGE,
    });

    const fakePng = {
      size: 100,
      mimetype: 'image/png',
      originalname: 'evil.png',
      buffer: Buffer.from('#!/bin/sh\necho hi'),
    } as Express.Multer.File;

    await expect(service.upload(fakePng, {}, actor)).rejects.toMatchObject({
      code: ErrorCodes.UNSUPPORTED_FILE,
    });
  });

  it('uploads valid PNG magic bytes and returns signed URL when permitted', async () => {
    const putObject = jest.fn().mockResolvedValue(undefined);
    const getSignedDownloadUrl = jest
      .fn()
      .mockResolvedValue('https://r2.example.com/signed');

    const attachmentRow = {
      id: 'att-1',
      entityType: 'order',
      entityId: '11111111-1111-4111-8111-111111111111',
      fileKey: 'uploads/2026-12/test.png',
      originalName: 'slip.png',
      mime: 'image/png',
      sizeBytes: 68,
      kind: 'RECEIPT',
      uploadedBy: 'user-1',
      createdAt: new Date(),
      uploadedByUser: { id: 'user-1', fullName: 'Staff' },
    };

    const prisma = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: attachmentRow.entityId,
          createdBy: actor.id,
          assignedTo: null,
        }),
      },
      attachment: {
        create: jest.fn().mockResolvedValue(attachmentRow),
        findUnique: jest.fn().mockResolvedValue(attachmentRow),
      },
    } as unknown as PrismaService;

    const service = new FilesService(
      prisma,
      { putObject, getSignedDownloadUrl } as unknown as StorageService,
      config,
      { log: jest.fn().mockResolvedValue(undefined) } as unknown as AuditService,
      {} as PeriodGuardService,
    );

    const pngBuffer = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    );

    const dto = await service.upload(
      {
        size: pngBuffer.length,
        mimetype: 'image/png',
        originalname: 'slip.png',
        buffer: pngBuffer,
      } as Express.Multer.File,
      { entityType: 'order', entityId: attachmentRow.entityId, kind: 'RECEIPT' },
      actor,
    );

    expect(dto.mime).toBe('image/png');
    expect(putObject).toHaveBeenCalledWith(
      expect.stringMatching(/^uploads\/.*\.png$/),
      pngBuffer,
      'image/png',
    );

    const url = await service.getSignedRedirectUrl('att-1', actor);
    expect(url).toBe('https://r2.example.com/signed');
  });

  it('rejects attachment access outside the linked-order scope', async () => {
    const attachmentRow = {
      id: 'att-2',
      entityType: 'order',
      entityId: '11111111-1111-4111-8111-111111111111',
      fileKey: 'uploads/2026-12/private.png',
      originalName: 'private.png',
      mime: 'image/png',
      sizeBytes: 68,
      kind: 'RECEIPT',
      uploadedBy: 'other-user',
      createdAt: new Date(),
    };
    const prisma = {
      order: {
        findUnique: jest.fn().mockResolvedValue({
          id: attachmentRow.entityId,
          createdBy: 'other-user',
          assignedTo: null,
        }),
      },
      attachment: {
        findUnique: jest.fn().mockResolvedValue(attachmentRow),
      },
    } as unknown as PrismaService;
    const getSignedDownloadUrl = jest.fn();
    const service = new FilesService(
      prisma,
      { getSignedDownloadUrl } as unknown as StorageService,
      config,
      { log: jest.fn() } as unknown as AuditService,
      {} as PeriodGuardService,
    );

    await expect(service.getSignedRedirectUrl('att-2', actor)).rejects.toMatchObject({
      code: ErrorCodes.FORBIDDEN,
    });
    expect(getSignedDownloadUrl).not.toHaveBeenCalled();
  });
});
