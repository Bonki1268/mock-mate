import { createReadStream } from 'node:fs';
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from '@aws-sdk/client-s3';
import { getSetting } from '@/server/settings/service';

/** 異地備份的存放處；只有備份流程會用到，換成別家物件儲存時只需要換這個實作。 */
export interface OffsiteStore {
  put(key: string, filePath: string, sizeBytes: number): Promise<void>;
  /** 物件不存在也算成功。 */
  delete(key: string): Promise<void>;
}

export type OffsiteConfig = {
  endpoint: string;
  bucket: string;
  accessKey: string;
  secretKey: string;
};

// 物件儲存服務通常不看區域，但 SDK 簽章一定要有一個。
const REGION = 'us-east-1';

export class S3OffsiteStore implements OffsiteStore {
  private readonly client: S3Client;

  constructor(
    private readonly config: OffsiteConfig,
    extra: Partial<S3ClientConfig> = {},
  ) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKey, secretAccessKey: config.secretKey },
      // 較舊的 S3 相容服務不認得 SDK 預設附加的校驗欄位。
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      ...extra,
    });
  }

  async put(key: string, filePath: string, sizeBytes: number): Promise<void> {
    const body = createReadStream(filePath);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.config.bucket,
          Key: key,
          Body: body,
          ContentLength: sizeBytes,
        }),
      );
    } finally {
      body.destroy();
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.bucket, Key: key }));
  }
}

/**
 * 依後台設定建出異地存放處：網址留空是沒有設定（回傳 null）；填了網址卻缺少其他欄位是設定不完整，
 * 要讓備份失敗並通知，不能默默當成沒設定。
 */
export async function loadOffsiteStore(
  make: (config: OffsiteConfig) => OffsiteStore = (c) => new S3OffsiteStore(c),
): Promise<OffsiteStore | null> {
  const [endpoint, bucket, accessKey, secretKey] = await Promise.all([
    getSetting('backup_offsite_endpoint'),
    getSetting('backup_offsite_bucket'),
    getSetting('backup_offsite_access_key'),
    getSetting('backup_offsite_secret_key'),
  ]);
  if (endpoint.trim() === '') return null;
  if (!bucket || !accessKey || !secretKey) {
    throw new Error('異地備份的設定不完整：請填寫儲存桶、存取代號與密鑰，或清空網址關閉異地備份。');
  }
  return make({ endpoint: endpoint.trim(), bucket, accessKey, secretKey });
}
