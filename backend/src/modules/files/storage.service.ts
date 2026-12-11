import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  CopyObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfiguration } from '../../config/configuration';
import { AppError } from '../../common/errors/app-error';

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client | null;
  private readonly bucket: string;
  private readonly defaultTtl: number;

  constructor(private readonly configService: ConfigService<AppConfiguration, true>) {
    const s3 = this.configService.get('s3', { infer: true });
    this.bucket = s3.bucket;
    this.defaultTtl = s3.signedUrlTtlSeconds;

    if (s3.endpoint && s3.accessKeyId && s3.secretAccessKey) {
      this.client = new S3Client({
        endpoint: s3.endpoint,
        region: s3.region,
        forcePathStyle: s3.forcePathStyle,
        credentials: {
          accessKeyId: s3.accessKeyId,
          secretAccessKey: s3.secretAccessKey,
        },
      });
    } else {
      this.client = null;
    }
  }

  private assertClient(): S3Client {
    if (!this.client) {
      throw AppError.badRequest('Object storage (S3/R2) is not configured');
    }
    return this.client;
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    const client = this.assertClient();
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async getObjectBuffer(key: string): Promise<Buffer> {
    const client = this.assertClient();
    const res = await client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    const bytes = await res.Body?.transformToByteArray();
    if (!bytes) {
      throw AppError.notFound('Stored file body not found');
    }
    return Buffer.from(bytes);
  }

  async getSignedDownloadUrl(
    key: string,
    ttlSeconds = this.defaultTtl,
    downloadFilename?: string,
  ): Promise<string> {
    const client = this.assertClient();
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ...(downloadFilename
        ? {
            ResponseContentDisposition: `inline; filename="${downloadFilename.replace(/"/g, '')}"`,
          }
        : {}),
    });
    return getSignedUrl(client, command, { expiresIn: ttlSeconds });
  }

  async deleteObject(key: string): Promise<void> {
    if (!this.client) {
      this.logger.warn(`S3 not configured; skipping delete for ${key}`);
      return;
    }
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
  }

  async listKeys(prefix: string): Promise<string[]> {
    const client = this.assertClient();
    const keys: string[] = [];
    let continuationToken: string | undefined;
    do {
      const res = await client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      for (const item of res.Contents ?? []) {
        if (item.Key) keys.push(item.Key);
      }
      continuationToken = res.NextContinuationToken;
    } while (continuationToken);
    return keys;
  }

  async copyObject(sourceKey: string, destKey: string): Promise<void> {
    const client = this.assertClient();
    await client.send(
      new CopyObjectCommand({
        Bucket: this.bucket,
        CopySource: `${this.bucket}/${sourceKey}`,
        Key: destKey,
      }),
    );
  }
}
