import { describe, expect, it } from 'vitest';
import {
  sanitizeBarcode,
  sanitizeBarcodes,
} from '../../../src/products/barcode.util.js';

describe('barcode.util', () => {
  describe('sanitizeBarcode', () => {
    it.each([
      ['ABC123', 'ABC123'],
      [' c-123 45! ', 'c12345'],
      ['áéíóúñ-77', '77'],
      ['---!!!   ', ''],
      ['', ''],
    ])('limpia %j → %j', (input, expected) => {
      expect(sanitizeBarcode(input)).toBe(expected);
    });
  });

  describe('sanitizeBarcodes', () => {
    it('limpia, descarta vacíos y deduplica ignorando mayúsculas conservando el primero', () => {
      expect(
        sanitizeBarcodes(['C-123', 'c123', '!!!', '  ab_9 ', 'AB9', 'Z-1']),
      ).toEqual(['C123', 'ab9', 'Z1']);
    });

    it.each([
      ['string suelto', 'ABC123'],
      ['número', 123],
      ['null', null],
      ['undefined', undefined],
      ['objeto', { a: 1 }],
      ['array con no-string', ['ABC', 42]],
    ])('devuelve sin modificar cuando recibe %s', (_label, input) => {
      expect(sanitizeBarcodes(input)).toBe(input);
    });
  });
});
