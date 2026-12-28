import { createHash, randomUUID } from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  StoragePartsRejectedError,
  StorageUploadNotFoundError,
} from '../storage/storage.errors';
import type {
  CompletedPart,
  PresignGetOptions,
  StorageService,
  UploadedPart,
} from '../storage/storage.service';

interface StoredObject {
  body: Buffer;
  contentType: string;
}

interface OpenUpload {
  key: string;
  parts: Map<number, { etag: string; body: Buffer }>;
}

const MIN_PART_SIZE_BYTES = 5 * 1024 * 1024;

/**
 * Test double of `StorageService` for machines without a MinIO license. URLs
 * are served by a local HTTP server, so clients and FFmpeg use them for real.
 * It does not prove compatibility with S3: `StorageService` itself is tested
 * only against MinIO.
 */
export class InMemoryStorage implements Pick<
  StorageService,
  keyof StorageService
> {
  readonly objects = new Map<string, StoredObject>();
  private readonly uploads = new Map<string, OpenUpload>();
  private readonly server: Server = createServer((request, response) => {
    this.handle(request, response).catch(() => {
      response.writeHead(500).end();
    });
  });
  private baseUrl = '';

  async start(): Promise<void> {
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    this.baseUrl = `http://127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  clear(): void {
    this.objects.clear();
    this.uploads.clear();
  }

  onApplicationShutdown(): void {}

  createMultipartUpload(key: string): Promise<string> {
    const uploadId = randomUUID();
    this.uploads.set(uploadId, { key, parts: new Map() });
    return Promise.resolve(uploadId);
  }

  presignUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
  ): Promise<string> {
    const url = new URL(key, `${this.baseUrl}/`);
    url.searchParams.set('uploadId', uploadId);
    url.searchParams.set('partNumber', String(partNumber));
    return Promise.resolve(url.toString());
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async listParts(key: string, uploadId: string): Promise<UploadedPart[]> {
    return [...this.getUpload(key, uploadId).parts]
      .map(([partNumber, { etag, body }]) => ({
        partNumber,
        etag,
        sizeBytes: body.length,
      }))
      .sort((a, b) => a.partNumber - b.partNumber);
  }

  // eslint-disable-next-line @typescript-eslint/require-await
  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: CompletedPart[],
  ): Promise<void> {
    const upload = this.getUpload(key, uploadId);
    const ordered = [...parts].sort((a, b) => a.partNumber - b.partNumber);
    const bodies = ordered.map(({ partNumber, etag }, index) => {
      const stored = upload.parts.get(partNumber);
      if (stored?.etag !== etag) {
        throw new StoragePartsRejectedError('InvalidPart');
      }
      const isLast = index === ordered.length - 1;
      if (!isLast && stored.body.length < MIN_PART_SIZE_BYTES) {
        throw new StoragePartsRejectedError('EntityTooSmall');
      }
      return stored.body;
    });
    this.uploads.delete(uploadId);
    this.objects.set(key, {
      body: Buffer.concat(bodies),
      contentType: 'application/octet-stream',
    });
  }

  abortMultipartUpload(_key: string, uploadId: string): Promise<void> {
    this.uploads.delete(uploadId);
    return Promise.resolve();
  }

  findOpenUploadIds(key: string): Promise<string[]> {
    return Promise.resolve(
      [...this.uploads]
        .filter(([, upload]) => upload.key === key)
        .map(([uploadId]) => uploadId),
    );
  }

  getObjectSize(key: string): Promise<number | null> {
    return Promise.resolve(this.objects.get(key)?.body.length ?? null);
  }

  putObject(key: string, body: Buffer, contentType: string): Promise<void> {
    this.objects.set(key, { body, contentType });
    return Promise.resolve();
  }

  deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  presignGetObject(key: string, options: PresignGetOptions): Promise<string> {
    const url = new URL(key, `${this.baseUrl}/`);
    if (options.contentDisposition) {
      url.searchParams.set('disposition', options.contentDisposition);
    }
    if (options.contentType) {
      url.searchParams.set('type', options.contentType);
    }
    return Promise.resolve(url.toString());
  }

  private getUpload(key: string, uploadId: string): OpenUpload {
    const upload = this.uploads.get(uploadId);
    if (upload?.key !== key) throw new StorageUploadNotFoundError();
    return upload;
  }

  private async handle(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? '/', this.baseUrl);
    if (request.method === 'PUT') {
      await this.storePart(url, request, response);
    } else {
      this.sendObject(url, request, response);
    }
  }

  private async storePart(
    url: URL,
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks);
    const upload = this.uploads.get(url.searchParams.get('uploadId') ?? '');
    if (!upload) {
      response.writeHead(404).end();
      return;
    }
    const etag = `"${createHash('sha256').update(body).digest('hex')}"`;
    upload.parts.set(Number(url.searchParams.get('partNumber')), {
      etag,
      body,
    });
    response.writeHead(200, { ETag: etag }).end();
  }

  private sendObject(
    url: URL,
    request: IncomingMessage,
    response: ServerResponse,
  ): void {
    const object = this.objects.get(decodeURIComponent(url.pathname.slice(1)));
    if (!object) {
      response.writeHead(404).end();
      return;
    }
    const total = object.body.length;
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start >= total) {
      response.writeHead(416).end();
      return;
    }
    const disposition = url.searchParams.get('disposition');
    response.writeHead(range ? 206 : 200, {
      'Accept-Ranges': 'bytes',
      'Content-Type': url.searchParams.get('type') ?? object.contentType,
      'Content-Length': end - start + 1,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${total}` }),
      ...(disposition && { 'Content-Disposition': disposition }),
    });
    response.end(object.body.subarray(start, end + 1));
  }
}
