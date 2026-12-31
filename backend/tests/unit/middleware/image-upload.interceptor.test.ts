import {
  BadRequestException,
  type CallHandler,
  type ExecutionContext,
  PayloadTooLargeException,
} from '@nestjs/common';
import multer from 'multer';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ImageUploadInterceptor } from '../../../src/uploads/image-upload.interceptor.js';

const hoisted = vi.hoisted(() => ({
  singleMiddleware: vi.fn(),
  lastFileFilter: undefined as
    | ((
        req: unknown,
        file: { mimetype: string },
        cb: (err: unknown, accept?: boolean) => void,
      ) => void)
    | undefined,
}));

vi.mock('multer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('multer')>();
  const mockMulter = Object.assign(
    (opts: {
      fileFilter?: (
        req: unknown,
        file: { mimetype: string },
        cb: (err: unknown, accept?: boolean) => void,
      ) => void;
    }) => {
      hoisted.lastFileFilter = opts.fileFilter;
      return {
        single: () => hoisted.singleMiddleware,
      };
    },
    actual.default,
    {
      memoryStorage: actual.default.memoryStorage,
      MulterError: actual.default.MulterError,
    },
  );
  return { ...actual, default: mockMulter };
});

function makeContext() {
  return {
    switchToHttp: () => ({
      getRequest: () => ({}),
      getResponse: () => ({}),
    }),
  } as unknown as ExecutionContext;
}

const next: CallHandler = { handle: () => of('ok') };

describe('ImageUploadInterceptor', () => {
  const interceptor = new ImageUploadInterceptor();

  it('deja pasar el pedido cuando multer termina sin error', async () => {
    hoisted.singleMiddleware.mockImplementationOnce(
      (_req: unknown, _res: unknown, cb: (err?: unknown) => void) => cb(),
    );

    const obs = await interceptor.intercept(makeContext(), next);
    expect(obs).toBeDefined();
  });

  it('traduce LIMIT_FILE_SIZE a PayloadTooLargeException (413)', async () => {
    hoisted.singleMiddleware.mockImplementationOnce(
      (_req: unknown, _res: unknown, cb: (err?: unknown) => void) =>
        cb(new multer.MulterError('LIMIT_FILE_SIZE')),
    );

    await expect(interceptor.intercept(makeContext(), next)).rejects.toThrow(
      PayloadTooLargeException,
    );
  });

  it.each(['LIMIT_FILE_COUNT', 'LIMIT_UNEXPECTED_FILE', 'LIMIT_FIELD_COUNT'] as const)(
    'traduce MulterError %s a BadRequestException (400)',
    async (code) => {
      hoisted.singleMiddleware.mockImplementationOnce(
        (_req: unknown, _res: unknown, cb: (err?: unknown) => void) =>
          cb(new multer.MulterError(code)),
      );

      await expect(interceptor.intercept(makeContext(), next)).rejects.toThrow(
        BadRequestException,
      );
    },
  );

  it('propaga errores que no son MulterError sin transformarlos', async () => {
    const customError = new BadRequestException('La foto debe ser JPG, PNG o WEBP');
    hoisted.singleMiddleware.mockImplementationOnce(
      (_req: unknown, _res: unknown, cb: (err?: unknown) => void) =>
        cb(customError),
    );

    await expect(interceptor.intercept(makeContext(), next)).rejects.toBe(
      customError,
    );
  });

  it('filtra mimetypes permitidos y rechaza los inválidos en fileFilter', () => {
    const filter = hoisted.lastFileFilter!;

    const okCb = vi.fn();
    filter({}, { mimetype: 'image/webp' }, okCb);
    expect(okCb).toHaveBeenCalledWith(null, true);

    const badCb = vi.fn();
    filter({}, { mimetype: 'application/pdf' }, badCb);
    expect(badCb.mock.calls[0][0]).toBeInstanceOf(BadRequestException);
  });
});
