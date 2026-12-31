import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { SanitizeBarcodePipe } from '../../../src/products/pipes/sanitize-barcode.pipe.js';

describe('SanitizeBarcodePipe', () => {
  const pipe = new SanitizeBarcodePipe();

  it('limpia caracteres no alfanuméricos y devuelve el código', () => {
    expect(pipe.transform(' C-123 45! ')).toBe('C12345');
  });

  it('lanza BadRequestException cuando no quedan letras ni números', () => {
    expect(() => pipe.transform('---!!!   ')).toThrow(BadRequestException);
  });
});
