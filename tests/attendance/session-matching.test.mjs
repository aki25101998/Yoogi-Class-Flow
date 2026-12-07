import assert from 'node:assert/strict';
import test from 'node:test';
import { belongsToSchedule, isScheduleEffective } from '../../utils/session-matching.ts';

test('same-class sessions keep their schedule identity', () => {
  const morning = { id: 'schedule-morning', class_id: 'class-1' };
  const evening = { id: 'schedule-evening', class_id: 'class-1' };
  const savedEvening = { schedule_id: evening.id, class_id: evening.class_id };
  const extra = { schedule_id: null, class_id: evening.class_id };

  assert.equal(belongsToSchedule(morning, savedEvening), false);
  assert.equal(belongsToSchedule(evening, savedEvening), true);
  assert.equal(belongsToSchedule(evening, extra), false);
});

test('the date range of an active schedule is inclusive', () => {
  const schedule = {
    id: 'schedule-1',
    class_id: 'class-1',
    effective_from: '2026-12-01',
    effective_until: '2026-12-07',
  };

  assert.equal(isScheduleEffective(schedule, '2026-11-30'), false);
  assert.equal(isScheduleEffective(schedule, '2026-12-01'), true);
  assert.equal(isScheduleEffective(schedule, '2026-12-07'), true);
  assert.equal(isScheduleEffective(schedule, '2026-12-08'), false);
  assert.equal(isScheduleEffective({ id: 'schedule-2', class_id: 'class-1' }, '2026-12-08'), true);
});
