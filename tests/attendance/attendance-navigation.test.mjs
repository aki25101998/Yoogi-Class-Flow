import assert from 'node:assert/strict';
import test from 'node:test';
import { findAttendanceSession, getAttendanceHref, getAttendanceSessionKey } from '../../utils/attendance-navigation.ts';
import { getCoachAttendanceWindow } from '../../utils/coach-attendance-window.ts';

const early = { sessionId: 'session-early', scheduleId: 'schedule-early', classId: 'class-a' };
const late = { scheduleId: 'schedule-late', classId: 'class-a' };

test('a recurring shift link preserves the selected date and distinguishes same-class shifts', () => {
  const url = new URL(getAttendanceHref({ ...late, date: '2026-12-09' }), 'https://yoogi.example');
  const target = Object.fromEntries(url.searchParams);
  assert.equal(target.date, '2026-12-09');
  assert.equal(findAttendanceSession([early, late], target), late);
  assert.equal(findAttendanceSession([late, early], target), late);
  assert.notEqual(getAttendanceSessionKey(early), getAttendanceSessionKey(late));
});

test('missing precise shifts and ambiguous class links never select another shift', () => {
  assert.equal(findAttendanceSession([early, late], { classId: 'class-a' }, true), undefined);
  assert.equal(findAttendanceSession([early], { sessionId: 'missing', classId: 'class-a' }, true), undefined);
  assert.equal(findAttendanceSession([early], { scheduleId: 'missing', classId: 'class-a' }, true), undefined);
  assert.equal(findAttendanceSession([early], { scheduleId: early.scheduleId, classId: 'other-class' }), undefined);
  assert.equal(findAttendanceSession([early], { classId: 'class-a' }), early);
  assert.equal(findAttendanceSession([early], {}, true), early);
});

test('the saved occurrence takes precedence over its recurring schedule in links', () => {
  const url = new URL(getAttendanceHref({ ...early, date: '2026-12-07' }), 'https://yoogi.example');
  assert.equal(url.searchParams.get('sessionId'), early.sessionId);
  assert.equal(url.searchParams.has('scheduleId'), false);
});

test('a shift crossing midnight retains its business date and check-in/out windows', () => {
  const window = getCoachAttendanceWindow('2026-12-07', '23:30:00', '00:30:00');
  assert.deepEqual(Object.fromEntries(Object.entries(window).map(([key, value]) => [key, new Date(value).toISOString()])), {
    start: '2026-12-07T16:30:00.000Z', end: '2026-12-07T17:30:00.000Z',
    checkInOpens: '2026-12-07T16:00:00.000Z', checkOutCloses: '2026-12-07T18:30:00.000Z',
  });
  assert.equal(getCoachAttendanceWindow('2026-12-07', '17:00', '17:00'), undefined);
  assert.equal(getCoachAttendanceWindow('2026-12-07', '', '17:00'), undefined);
});
