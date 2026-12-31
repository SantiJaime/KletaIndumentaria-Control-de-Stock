import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dateRangeFilter,
  startOfDay,
  todayInArgentina,
} from '../../../src/operations/operations.service.js';

describe('Helpers de rango de fechas (horario Argentina UTC-3)', () => {
  const originalTz = process.env.TZ;

  afterEach(() => {
    vi.useRealTimers();
    process.env.TZ = originalTz;
  });

  it('startOfDay convierte yyyy-mm-dd a 00:00:00-03:00 (03:00:00Z)', () => {
    expect(startOfDay('2026-06-15').toISOString()).toBe(
      '2026-06-15T03:00:00.000Z',
    );
  });

  describe.each(['UTC', 'Asia/Tokyo', 'America/Los_Angeles'])(
    'bajo TZ=%s',
    (tz) => {
      it('todayInArgentina devuelve el día correcto en el borde de medianoche argentina', () => {
        process.env.TZ = tz;
        vi.useFakeTimers();

        // 2026-06-15T02:59:59Z todavía es 2026-06-14 en Argentina (23:59:59 ART)
        vi.setSystemTime(new Date('2026-06-15T02:59:59Z'));
        expect(todayInArgentina()).toBe('2026-06-14');

        // 2026-06-15T03:00:00Z ya es 2026-06-15 en Argentina (00:00:00 ART)
        vi.setSystemTime(new Date('2026-06-15T03:00:00Z'));
        expect(todayInArgentina()).toBe('2026-06-15');
      });

      it('dateRangeFilter arma el intervalo inclusivo [00:00 ART, 00:00 ART del día siguiente)', () => {
        process.env.TZ = tz;
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-06-20T12:00:00Z'));

        const range = dateRangeFilter('2026-06-14', '2026-06-15');
        expect(range.gte.toISOString()).toBe('2026-06-14T03:00:00.000Z');
        expect(range.lt.toISOString()).toBe('2026-06-16T03:00:00.000Z');
      });
    },
  );

  it('rechaza cuando toDate < fromDate', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-20T12:00:00Z'));

    expect(() => dateRangeFilter('2026-06-15', '2026-06-14')).toThrow(
      BadRequestException,
    );
  });

  it('rechaza cuando fromDate y/o toDate son futuros en horario argentino', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-15T02:30:00Z')); // aún 2026-06-14 en ART

    expect(() => dateRangeFilter('2026-06-15', '2026-06-15')).toThrow(
      BadRequestException,
    );
    expect(() => dateRangeFilter('2026-06-14', '2026-06-15')).toThrow(
      BadRequestException,
    );
  });
});
