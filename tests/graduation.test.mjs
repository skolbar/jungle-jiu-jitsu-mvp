import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGraduationProgress } from '../lib/domain/graduation.ts';

for (const [belt, target] of Object.entries({ white: 40, blue: 65, purple: 75, brown: 85 })) {
  test(belt + ': grade and belt thresholds depend only on classes', () => {
    for (const degree of [0, 1, 2, 3, 4]) {
      for (const count of [0, 35, target - 1, target, target + 3]) {
        const result = computeGraduationProgress({ belt, degree, cycle_classes: count });
        assert.equal(result.classesNeeded, Math.max(0, target - count));
        assert.equal(result.progressPct, Math.min(100, Math.round(count / target * 100)));
        assert.equal(result.canPromoteGrade, degree < 4 && count >= target);
        assert.equal(result.canPromoteBelt, degree === 4 && count >= target);
      }
    }
  });
}

test('black belt stays manual', () => {
  const result = computeGraduationProgress({ belt: 'black', degree: 4, cycle_classes: 200 });
  assert.equal(result.classesNeeded, null);
  assert.equal(result.canPromoteGrade || result.canPromoteBelt, false);
});
