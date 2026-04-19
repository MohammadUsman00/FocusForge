import { describe, it, expect } from 'vitest';
import { baseSlotType, calibratedSlotType, hourlyEnergyScores } from './rhythm.js';

describe('baseSlotType', () => {
  it('marks typical morning peak as peak', () => {
    expect(baseSlotType(10)).toBe('peak');
  });
  it('defaults late night to low', () => {
    expect(baseSlotType(23)).toBe('low');
  });
});

describe('hourlyEnergyScores', () => {
  it('returns null median when no check-ins', () => {
    const { median } = hourlyEnergyScores([]);
    expect(median).toBeNull();
  });
  it('aggregates recent check-ins by hour', () => {
    const noon = new Date();
    noon.setHours(12, 0, 0, 0);
    const c = [{ level: 'high', timestamp: noon.getTime() }];
    const { smooth, median } = hourlyEnergyScores(c);
    expect(smooth[12]).toBe(3);
    expect(median).not.toBeNull();
  });
});

describe('calibratedSlotType', () => {
  it('falls back to base when no data', () => {
    expect(calibratedSlotType(10, [])).toBe(baseSlotType(10));
  });
});
