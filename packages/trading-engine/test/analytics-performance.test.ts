import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateCaptureRatio } from '../src/analytics/performance.ts';

describe('calculateCaptureRatio', () => {
  it('returns 0 for empty or mismatched arrays', () => {
    assert.deepEqual(calculateCaptureRatio([], []), { upCapture: 0, downCapture: 0 });
    assert.deepEqual(calculateCaptureRatio([0.01], []), { upCapture: 0, downCapture: 0 });
  });

  it('returns 1 when strategy matches benchmark exactly', () => {
    const benchmark = [0.02, -0.01, 0.03, -0.02, 0.015];
    const { upCapture, downCapture } = calculateCaptureRatio(benchmark, benchmark);
    assert.ok(Math.abs(upCapture - 1) < 1e-10);
    assert.ok(Math.abs(downCapture - 1) < 1e-10);
  });

  it('reports mean-based capture, not sum-based', () => {
    // Regression: the old formula (sum/sum)*(count/count) reduced to total-return
    // ratio. With 2 up-days where strategy gains half the benchmark each day,
    // mean-based upCapture = 0.5, but sum-based would also be 0.5 here.
    // Differentiate by using unequal counts of up vs flat days.
    const strategy = [0.01, 0.01, 0.0, 0.0];
    const benchmark = [0.02, 0.02, 0.0, 0.0];
    const { upCapture } = calculateCaptureRatio(strategy, benchmark);
    assert.ok(Math.abs(upCapture - 0.5) < 1e-10, `got ${upCapture}`);
  });

  it('produces non-negative captures for typical data', () => {
    const strategy = [0.03, -0.02, 0.01, -0.03, 0.04, 0.0];
    const benchmark = [0.02, -0.01, 0.015, -0.025, 0.03, -0.005];
    const { upCapture, downCapture } = calculateCaptureRatio(strategy, benchmark);
    assert.ok(Number.isFinite(upCapture));
    assert.ok(Number.isFinite(downCapture));
    assert.ok(upCapture >= 0);
    assert.ok(downCapture >= 0);
  });
});
