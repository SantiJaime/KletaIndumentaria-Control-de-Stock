import {
  BadGatewayException,
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { v2 as cloudinary } from 'cloudinary';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CloudinaryService,
  MAX_IMAGE_BYTES,
} from '../../../src/cloudinary/cloudinary.service.js';
import {
  cloudinaryMocks,
  mockCloudinaryDeleteFailure,
  mockCloudinaryDeleteSuccess,
  mockCloudinaryUploadFailure,
  resetCloudinaryFakes,
  uploadedFiles,
} from '../../helpers/fakes.js';

function makeConfig(values: Record<string, string | undefined>): ConfigService {
  return {
    get: vi.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}

const fullConfig = {
  CLOUDINARY_CLOUD_NAME: 'demo',
  CLOUDINARY_API_KEY: 'key',
  CLOUDINARY_API_SECRET: 'secret',
  CLOUDINARY_FOLDER: 'test-folder',
};

describe('CloudinaryService', () => {
  beforeEach(() => {
    resetCloudinaryFakes();
    vi.spyOn(cloudinary, 'config').mockImplementation(cloudinaryMocks.config);
    vi.spyOn(cloudinary.uploader, 'upload_stream').mockImplementation(
      cloudinaryMocks.uploadStream,
    );
    vi.spyOn(cloudinary.uploader, 'destroy').mockImplementation(
      cloudinaryMocks.destroy,
    );
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('responde 503 al subir o borrar si faltan credenciales', async () => {
    const service = new CloudinaryService(makeConfig({}));

    await expect(
      service.uploadProductImage(1, {
        buffer: Buffer.from('img'),
        mimetype: 'image/jpeg',
        size: 3,
      }),
    ).rejects.toThrow(ServiceUnavailableException);

    await expect(service.deleteProductImage(1)).rejects.toThrow(
      ServiceUnavailableException,
    );
  });

  it('valida mimetype y tamaño máximo antes de subir', async () => {
    const service = new CloudinaryService(makeConfig(fullConfig));

    await expect(
      service.uploadProductImage(1, {
        buffer: Buffer.from('pdf'),
        mimetype: 'application/pdf',
        size: 3,
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.uploadProductImage(1, {
        buffer: Buffer.from('img'),
        mimetype: 'image/png',
        size: MAX_IMAGE_BYTES + 1,
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('sube el buffer real con public_id y transformación de 1200px', async () => {
    const service = new CloudinaryService(makeConfig(fullConfig));
    const buffer = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

    const url = await service.uploadProductImage(42, {
      buffer,
      mimetype: 'image/jpeg',
      size: buffer.length,
    });

    expect(url).toContain('test-folder/42');
    expect(uploadedFiles).toHaveLength(1);
    expect(uploadedFiles[0].buffer.equals(buffer)).toBe(true);
    expect(uploadedFiles[0].options).toMatchObject({
      public_id: 'test-folder/42',
      overwrite: true,
      invalidate: true,
      resource_type: 'image',
      transformation: [{ width: 1200, height: 1200, crop: 'limit' }],
    });
  });

  it('traduce fallas de upload_stream (con error o sin respuesta) a BadGatewayException (502)', async () => {
    const service = new CloudinaryService(makeConfig(fullConfig));

    mockCloudinaryUploadFailure(new Error('network down'));
    await expect(
      service.uploadProductImage(1, {
        buffer: Buffer.from('img'),
        mimetype: 'image/jpeg',
        size: 3,
      }),
    ).rejects.toThrow(BadGatewayException);

    mockCloudinaryUploadFailure(null);
    await expect(
      service.uploadProductImage(1, {
        buffer: Buffer.from('img'),
        mimetype: 'image/jpeg',
        size: 3,
      }),
    ).rejects.toThrow(BadGatewayException);
  });

  it('borra por public_id y traduce errores de destroy a BadGatewayException (502)', async () => {
    const service = new CloudinaryService(makeConfig(fullConfig));

    mockCloudinaryDeleteSuccess();
    await service.deleteProductImage(7);
    expect(cloudinaryMocks.destroy).toHaveBeenCalledWith('test-folder/7', {
      resource_type: 'image',
      invalidate: true,
    });

    mockCloudinaryDeleteFailure(new Error('destroy failed'));
    await expect(service.deleteProductImage(7)).rejects.toThrow(
      BadGatewayException,
    );
  });
});
