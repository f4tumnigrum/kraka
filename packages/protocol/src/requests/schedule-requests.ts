import {
  ScheduleCreateSchema,
  ScheduleDeleteSchema,
  ScheduleEditSchema,
  ScheduleListSchema,
  SchedulePauseSchema,
  ScheduleReadTriggerSchema,
  ScheduleResumeSchema,
  ScheduleRunNowSchema,
  ScheduleSubscribeSchema,
  scheduleResults,
} from "../scheduled-tasks";
import { type RequestMethodDefinition, defineRequestMethod } from "./define";

export const scheduleMethods = {
  createSchedule: defineRequestMethod(
    "schedule.create",
    "thread.send",
    "authorizationTarget",
    ScheduleCreateSchema,
  ),
  editSchedule: defineRequestMethod(
    "schedule.edit",
    "thread.send",
    "authorizationTarget",
    ScheduleEditSchema,
  ),
  listSchedules: defineRequestMethod(
    "schedule.list",
    "thread.view",
    "authorizationTarget",
    ScheduleListSchema,
  ),
  subscribeSchedules: defineRequestMethod(
    "schedule.subscribe",
    "thread.view",
    "authorizationTarget",
    ScheduleSubscribeSchema,
  ),
  readScheduleTrigger: defineRequestMethod(
    "schedule.readTrigger",
    "thread.view",
    "authorizationTarget",
    ScheduleReadTriggerSchema,
  ),
  pauseSchedule: defineRequestMethod(
    "schedule.pause",
    "thread.send",
    "authorizationTarget",
    SchedulePauseSchema,
  ),
  resumeSchedule: defineRequestMethod(
    "schedule.resume",
    "thread.send",
    "authorizationTarget",
    ScheduleResumeSchema,
  ),
  runScheduleNow: defineRequestMethod(
    "schedule.runNow",
    "thread.send",
    "authorizationTarget",
    ScheduleRunNowSchema,
  ),
  deleteSchedule: defineRequestMethod(
    "schedule.delete",
    "thread.send",
    "authorizationTarget",
    ScheduleDeleteSchema,
  ),
} as const satisfies Readonly<Record<string, RequestMethodDefinition>>;

export const scheduleRequestResults = [...scheduleResults] as const;
