interface ScheduleIdentity {
  id: string;
  class_id: string | null;
  effective_from?: string | null;
  effective_until?: string | null;
}

interface SessionIdentity {
  schedule_id: string | null;
  class_id: string | null;
}

export function isScheduleEffective(schedule: ScheduleIdentity, date: string): boolean {
  return (!schedule.effective_from || schedule.effective_from <= date)
    && (!schedule.effective_until || schedule.effective_until >= date);
}

export function belongsToSchedule(schedule: ScheduleIdentity, session: SessionIdentity): boolean {
  return session.schedule_id === schedule.id && session.class_id === schedule.class_id;
}
