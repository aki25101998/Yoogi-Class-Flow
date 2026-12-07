'use server';

import { archiveRecurringSchedule, saveRecurringSchedule } from '@/services/recurring-schedule.service';

type ScheduleInput = {
  coach_id: string;
  venue_id: string;
  class_id: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  coach_ids?: string[];
};

function saveSchedule(data: ScheduleInput, scheduleId?: string) {
  return saveRecurringSchedule({
    scheduleId,
    classId: data.class_id,
    venueId: data.venue_id,
    days: [data.day_of_week],
    start: data.start_time,
    end: data.end_time,
    coaches: data.coach_ids?.length ? data.coach_ids : [data.coach_id],
    keepDates: true,
  });
}

export async function addScheduleAction(data: ScheduleInput) {
  return saveSchedule(data);
}

export async function updateScheduleAction(id: string, data: ScheduleInput) {
  return saveSchedule(data, id);
}

export async function deleteScheduleAction(id: string) {
  return archiveRecurringSchedule(id);
}
