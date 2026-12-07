interface AttendanceTarget {
  sessionId?: string | null;
  scheduleId?: string | null;
  classId?: string | null;
}

export function getAttendanceHref({ date, sessionId, scheduleId, classId }: AttendanceTarget & { date?: string }) {
  const params = new URLSearchParams();
  if (date) params.set('date', date);
  if (sessionId) params.set('sessionId', sessionId);
  else if (scheduleId) params.set('scheduleId', scheduleId);
  if (classId) params.set('classId', classId);
  return params.size ? `/attendance?${params}` : '/attendance';
}

export function getAttendanceSessionKey(session: AttendanceTarget) {
  return session.sessionId ? `session:${session.sessionId}` : `schedule:${session.scheduleId}`;
}

export function findAttendanceSession<T extends AttendanceTarget>(sessions: readonly T[], target: AttendanceTarget, selectOnlySession = false): T | undefined {
  const { sessionId, scheduleId, classId } = target;
  const matches = sessions.filter(session => {
    if (classId && session.classId !== classId) return false;
    if (sessionId) return session.sessionId === sessionId;
    if (scheduleId) return session.scheduleId === scheduleId;
    return !!classId || selectOnlySession;
  });
  return matches.length === 1 ? matches[0] : undefined;
}
