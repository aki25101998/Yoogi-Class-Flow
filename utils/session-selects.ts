export const recurringScheduleSelect = `
  id, class_id, coach_id, venue_id, start_time, end_time, effective_from, effective_until, day_of_week,
  venue_classes(
    name,
    class_coaches(
      coach_id,
      coaches(organization_members(profiles(name)))
    )
  ),
  coaches(organization_members(profiles(name))),
  venues(name),
  schedule_coaches(coach_id, coaches(organization_members(profiles(name))))
`;

export const recordedSessionSelect = `
  id, date, class_id, coach_id, original_coach_id, schedule_id, start_time, end_time,
  status, check_in_time, attendance_revision,
  venue_classes(name, venue_id, venues(name)),
  session_coaches(
    id, coach_id, status, is_substitute, removed_at, check_in_at, check_out_at,
    approval_status, revision, late_minutes, early_leave_minutes, request_reason,
    coaches(organization_members(profiles(name)))
  )
`;

export const sessionCoachNameSelect = 'id, organization_members(profiles(name))';
