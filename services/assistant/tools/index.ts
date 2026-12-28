import { createToolRegistry } from '../tool-registry';
import { attendanceTools } from './attendance';
import { coachesBeltsTools } from './coaches-belts';
import { financeTools } from './finance';
import { payrollTools } from './payroll';
import { queryTools } from './query';
import { scheduleTools } from './schedules';
import { settingsTeamTools } from './settings-team';
import { studentTools } from './students';
import { tuitionTools } from './tuition';
import { venuesClassesTools } from './venues-classes';

export const assistantToolRegistry = createToolRegistry([
  ...queryTools,
  ...venuesClassesTools,
  ...scheduleTools,
  ...studentTools,
  ...coachesBeltsTools,
  ...attendanceTools,
  ...tuitionTools,
  ...financeTools,
  ...payrollTools,
  ...settingsTeamTools,
]);
