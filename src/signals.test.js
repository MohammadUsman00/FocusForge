import { describe, it, expect, beforeEach } from 'vitest';
import { computeBandwidth, signalState } from './signals.js';

describe('computeBandwidth', () => {
  beforeEach(() => {
    signalState.keyTimes = [];
    signalState.lastActivity = performance.now();
    signalState.idleApplied = false;
    signalState.idleRecovery = 1;
    signalState.visibilityDeltaPending = 0;
    signalState.jerkScore = 0;
  });

  it('returns values in 20–98 range', () => {
    for (let i = 0; i < 30; i++) {
      const v = computeBandwidth(50 + (i % 20));
      expect(v).toBeGreaterThanOrEqual(20);
      expect(v).toBeLessThanOrEqual(98);
    }
  });
});
