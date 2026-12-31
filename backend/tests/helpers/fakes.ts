import { PassThrough } from 'node:stream';
import type { UploadApiOptions, UploadApiResponse } from 'cloudinary';
import { vi } from 'vitest';

export interface UploadedFileCall {
  options: UploadApiOptions;
  buffer: Buffer;
}

export const uploadedFiles: UploadedFileCall[] = [];

export const cloudinaryMocks = {
  config: vi.fn(),
  uploadStream: vi.fn(),
  destroy: vi.fn(),
};

function defaultUploadUrl(options: UploadApiOptions) {
  const publicId = options.public_id ?? 'kleta-test/products/unknown';
  return `https://res.cloudinary.com/test-cloud/image/upload/v1/${publicId}.jpg`;
}

/** Configura respuestas de camino feliz en el borde de red de Cloudinary. */
export function setupCloudinaryHappyPath() {
  mockCloudinaryUploadSuccess();
  mockCloudinaryDeleteSuccess();
}

export function mockCloudinaryUploadSuccess(url?: string) {
  cloudinaryMocks.uploadStream.mockImplementation(
    (
      options: UploadApiOptions,
      callback: (error: unknown, result?: UploadApiResponse) => void,
    ) => {
      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      stream.on('finish', () => {
        const buffer = Buffer.concat(chunks);
        uploadedFiles.push({ options, buffer });
        callback(null, {
          secure_url: url ?? defaultUploadUrl(options),
        } as UploadApiResponse);
      });
      return stream;
    },
  );
}

export function mockCloudinaryUploadFailure(error: Error | null = new Error('Cloudinary upload error')) {
  cloudinaryMocks.uploadStream.mockImplementation(
    (
      options: UploadApiOptions,
      callback: (err: unknown, result?: UploadApiResponse) => void,
    ) => {
      const stream = new PassThrough();
      const chunks: Buffer[] = [];
      stream.on('data', (chunk: Buffer | string) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      stream.on('finish', () => {
        uploadedFiles.push({ options, buffer: Buffer.concat(chunks) });
        callback(error, undefined);
      });
      return stream;
    },
  );
}

export function mockCloudinaryDeleteSuccess() {
  cloudinaryMocks.destroy.mockResolvedValue({ result: 'ok' });
}

export function mockCloudinaryDeleteFailure(error = new Error('Cloudinary delete error')) {
  cloudinaryMocks.destroy.mockRejectedValue(error);
}

export function resetCloudinaryFakes() {
  uploadedFiles.length = 0;
  cloudinaryMocks.config.mockReset();
  cloudinaryMocks.uploadStream.mockReset();
  cloudinaryMocks.destroy.mockReset();
  setupCloudinaryHappyPath();
}
