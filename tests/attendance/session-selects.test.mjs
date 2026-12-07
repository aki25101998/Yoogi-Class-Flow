import assert from 'node:assert/strict';
import test from 'node:test';
import { recordedSessionSelect, recurringScheduleSelect, sessionCoachNameSelect } from '../../utils/session-selects.ts';

function topLevelColumns(select) {
  const columns = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < select.length; index += 1) {
    const character = select[index];
    if (character === '(') depth += 1;
    if (character === ')') depth -= 1;
    assert.ok(depth >= 0, 'Unexpected closing parenthesis in the select');
    if (character !== ',' || depth !== 0) continue;
    columns.push(select.slice(start, index).trim().split('(')[0]);
    start = index + 1;
  }
  assert.equal(depth, 0, 'Unclosed relationship in the select');
  columns.push(select.slice(start).trim().split('(')[0]);
  return columns;
}

test('recurring schedules embed the class, venue and assignments at the correct levels', () => {
  assert.deepEqual(topLevelColumns(recurringScheduleSelect).slice(-4), ['venue_classes', 'coaches', 'venues', 'schedule_coaches']);
  assert.match(recurringScheduleSelect, /venue_classes\(\s*name,\s*class_coaches\(/);
});

test('recorded sessions use assignment and venue relationships independent of historical coach foreign-key names', () => {
  const columns = topLevelColumns(recordedSessionSelect);
  assert.deepEqual(columns.slice(-2), ['venue_classes', 'session_coaches']);
  assert.ok(columns.includes('coach_id') && columns.includes('original_coach_id'));
  assert.doesNotMatch(recordedSessionSelect, /coaches!|_fkey/);
  assert.deepEqual(topLevelColumns(sessionCoachNameSelect), ['id', 'organization_members']);
});
