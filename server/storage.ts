import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getConfig } from './config';

let s3Client: S3Client | null = null;

export function getS3Client(): S3Client {
  if (s3Client) return s3Client;
  const cfg = getConfig();
  if (!cfg.s3Endpoint || !cfg.s3Bucket || !cfg.s3AccessKey || !cfg.s3SecretKey) {
    throw new Error('[FAIL-CLOSED] Configuração S3 incompleta (S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY, S3_SECRET_KEY).');
  }
  s3Client = new S3Client({
    endpoint: cfg.s3Endpoint,
    region: cfg.s3Region,
    forcePathStyle: cfg.s3ForcePathStyle,
    credentials: {
      accessKeyId: cfg.s3AccessKey,
      secretAccessKey: cfg.s3SecretKey,
    },
  });
  return s3Client;
}

export async function pingStorage(): Promise<boolean> {
  const cfg = getConfig();
  await getS3Client().send(new HeadBucketCommand({ Bucket: cfg.s3Bucket }));
  return true;
}

export async function putPrivateObject(params: {
  key: string;
  body: Buffer;
  contentType: string;
  metadata?: Record<string, string>;
}): Promise<void> {
  const cfg = getConfig();
  await getS3Client().send(
    new PutObjectCommand({
      Bucket: cfg.s3Bucket,
      Key: params.key,
      Body: params.body,
      ContentType: params.contentType,
      ACL: 'private',
      Metadata: params.metadata,
    })
  );
}

export async function getPrivateObject(key: string): Promise<Buffer> {
  const cfg = getConfig();
  const resp = await getS3Client().send(
    new GetObjectCommand({
      Bucket: cfg.s3Bucket,
      Key: key,
    })
  );
  if (!resp.Body) {
    throw new Error('Objeto vazio ou indisponível no Object Storage.');
  }
  const chunks: Uint8Array[] = [];
  for await (const chunk of resp.Body as AsyncIterable<Uint8Array>) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function deletePrivateObject(key: string): Promise<void> {
  const cfg = getConfig();
  await getS3Client().send(
    new DeleteObjectCommand({
      Bucket: cfg.s3Bucket,
      Key: key,
    })
  );
}
