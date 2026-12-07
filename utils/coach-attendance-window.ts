const minute = 60_000;
const day = 24 * 60 * minute;

export function getCoachAttendanceWindow(date: string, startTime: string, endTime: string) {
  const start = Date.parse(`${date}T${startTime.slice(0, 5)}:00+07:00`);
  let end = Date.parse(`${date}T${endTime.slice(0, 5)}:00+07:00`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start === end) return;
  if (end < start) end += day;
  return { start, end, checkInOpens: start - 30 * minute, checkOutCloses: end + 60 * minute };
}
