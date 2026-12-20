import { t } from "@lingui/core/macro";
import type { CoachRoutePoint } from "@rakazo/contracts";
import {
  COACH_ROUTE_MAX_POINTS,
  COACH_RUN_MAX_MS,
  CoachIntervalTarget,
  CoachRoutePoint as RoutePoint,
} from "@rakazo/contracts";
import { coachDate, coachRouteStepMeters, newClientId } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import type { LocationObject } from "expo-location";
import * as Location from "expo-location";
import * as TaskManager from "expo-task-manager";
import * as z from "zod";
import {
  currentSessionGeneration,
  loadVerifiedScope,
  registerSessionDiskCache,
  saveVerifiedScope,
} from "../api/session";
import type { VerifiedScope } from "../api/verified-scope";
import { captureSessionScope, isVerifiedScopeCurrent } from "../api/verified-scope";
import { coachDeviceScope, coachOwnerKey, coachSealedFile } from "./device-seal";
import { supportsCoachRun } from "./run-availability";

const TASK = "coach-route-recording";
const KEY_NAME = "rakazo.coach-route-key";
const RunIntervals = z.object({
  /** The exercise the run is recorded under. */
  id: z.string().min(1).max(120),
  name: z.string().trim().min(1).max(120),
  target: CoachIntervalTarget,
});
export type RunIntervals = z.infer<typeof RunIntervals>;

const RunDraft = z.object({
  owner: z.string(),
  botId: z.string().min(1),
  id: z.uuid(),
  date: z.iso.date(),
  startedAt: z.number().int().positive(),
  activeSince: z.number().int().positive().nullable(),
  activeMs: z.number().int().min(0).max(COACH_RUN_MAX_MS),
  finished: z.boolean(),
  points: z.array(RoutePoint).max(COACH_ROUTE_MAX_POINTS),
  intervals: RunIntervals.optional(),
  /** The planned run this recording completes once it is saved. */
  plannedRunId: z.uuid().optional(),
  walking: z.boolean().optional(),
});
type RunDraft = z.infer<typeof RunDraft>;
type Operation = "start" | "pause" | "resume" | "finish" | "discard";
const listeners = new Set<() => void>();
let revision: RunDraft | null = null;
let recordingScope: VerifiedScope | undefined;
let queue: Promise<unknown> = Promise.resolve();

function serialize<T>(work: () => Promise<T>): Promise<T> {
  const next = queue.then(work, work);
  queue = next;
  return next;
}

const store = coachSealedFile("coach-run", KEY_NAME, RunDraft);

function publish(draft: RunDraft | null) {
  if (!draft) recordingScope = undefined;
  revision = draft;
  for (const listener of listeners) listener();
}

function readDraft() {
  return store.read();
}

async function persist(draft: RunDraft) {
  await store.write(draft);
  publish(draft);
}

async function stopTracking() {
  if (await Location.hasStartedLocationUpdatesAsync(TASK))
    await Location.stopLocationUpdatesAsync(TASK);
}

async function erase() {
  await store.erase();
  publish(null);
}

export function subscribeCoachRun(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function currentCoachRun() {
  return recordingIdentity() ? revision : null;
}

export function coachRunActiveMs(draft: RunDraft, now: number) {
  return Math.min(
    COACH_RUN_MAX_MS,
    draft.activeMs + (draft.activeSince === null ? 0 : Math.max(0, now - draft.activeSince)),
  );
}

function paused(draft: RunDraft, at: number) {
  return { ...draft, activeSince: null, activeMs: coachRunActiveMs(draft, at) };
}

function recordingIdentity() {
  return recordingScope && isVerifiedScopeCurrent(recordingScope) ? recordingScope : undefined;
}

export async function openCoachRun() {
  const scope = recordingIdentity() ?? (await coachDeviceScope());
  return readRecording(scope);
}

// Restoring the shortcut must not make a network request or start a new recording.
export async function restoreCoachRun(selectionId: string | null) {
  const sessionGeneration = currentSessionGeneration();
  const saved = await loadVerifiedScope();
  if (saved && saved.selectionId === selectionId)
    await readRecording({ ...saved, sessionGeneration });
}

async function readRecording(scope: VerifiedScope) {
  const owner = await coachOwnerKey(scope);
  await serialize(async () => {
    if (!isVerifiedScopeCurrent(scope)) return;
    const found = await readDraft();
    if (!isVerifiedScopeCurrent(scope)) return;
    if (!found || found.owner !== owner) {
      publish(null);
      return;
    }
    recordingScope = scope;
    if (found.activeSince !== null && !(await Location.hasStartedLocationUpdatesAsync(TASK))) {
      await persist(paused(found, found.points.at(-1)?.timestamp ?? found.activeSince));
    } else publish(found);
  });
  return owner;
}

async function startTracking() {
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: Location.Accuracy.High,
    activityType: Location.ActivityType.Fitness,
    timeInterval: 3000,
    distanceInterval: 5,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: t`Coach is recording your route`,
      notificationBody: t`Open Coach to pause or finish.`,
    },
  });
}

export async function changeCoachRun(
  botId: string,
  operation: Operation,
  intervals?: RunIntervals,
  plannedRunId?: string,
  walking = false,
) {
  const scope =
    (operation === "start" ? undefined : recordingIdentity()) ?? (await coachDeviceScope());
  const owner = await coachOwnerKey(scope);
  if (operation === "start" || operation === "resume") {
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted)
      throw new Error(t`Allow location access in Settings to record a run or walk.`);
    if (!(await Location.hasServicesEnabledAsync()))
      throw new Error(t`Turn on location services to record a run or walk.`);
    await saveVerifiedScope(scope.sessionGeneration, scope);
  }
  return serialize(async () => {
    if (!isVerifiedScopeCurrent(scope)) throw new Error(t`Open Coach again to continue.`);
    const existing = await readDraft();
    if (existing && (existing.owner !== owner || existing.botId !== botId)) {
      throw new Error(t`A recording is already stored for another Coach.`);
    }
    if (!isVerifiedScopeCurrent(scope)) throw new Error(t`Open Coach again to continue.`);
    recordingScope = scope;
    if (operation === "discard") {
      await stopTracking();
      await erase();
      return;
    }
    if (operation === "start" && existing) return;
    if (operation !== "start" && !existing)
      throw new Error(t`This recording is no longer on this device.`);
    const now = Date.now();
    if (existing && (operation === "pause" || operation === "finish")) {
      await persist({ ...paused(existing, now), finished: operation === "finish" });
      await stopTracking();
      return;
    }
    if (existing?.finished || existing?.activeSince) return;
    if (existing && now - existing.startedAt >= COACH_RUN_MAX_MS) {
      throw new Error(t`Finish this recording before starting another one.`);
    }
    const draft = existing ?? {
      owner,
      botId,
      id: newClientId(),
      date: coachDate(new Date(now)),
      startedAt: now,
      activeMs: 0,
      finished: false,
      points: [],
      intervals,
      plannedRunId,
      walking: walking && !plannedRunId && !intervals,
    };
    await persist({ ...draft, activeSince: now });
    try {
      await startTracking();
    } catch {
      await persist({ ...draft, activeSince: null });
      throw new Error(t`Could not start GPS recording. Check location settings and try again.`);
    }
  });
}

function appendLocations(draft: RunDraft, locations: LocationObject[]) {
  const points = [...draft.points];
  for (const { coords, timestamp } of locations) {
    if (points.length >= COACH_ROUTE_MAX_POINTS) break;
    if (coords.accuracy === null || coords.accuracy < 0 || coords.accuracy > 40) continue;
    if (
      timestamp < (draft.activeSince ?? draft.startedAt) ||
      timestamp - draft.startedAt > COACH_RUN_MAX_MS
    )
      continue;
    const previous = points.at(-1);
    const elapsed = previous ? timestamp - previous.timestamp : 0;
    if (previous && elapsed <= 0) continue;
    const startsSegment =
      !previous || previous.timestamp < (draft.activeSince ?? 0) || elapsed > 90_000;
    const next: CoachRoutePoint = {
      latitude: Math.round(coords.latitude * 1e6) / 1e6,
      longitude: Math.round(coords.longitude * 1e6) / 1e6,
      timestamp: Math.round(timestamp),
      startsSegment,
    };
    if (!RoutePoint.safeParse(next).success) continue;
    if (previous && !startsSegment) {
      const distance = coachRouteStepMeters(previous, next);
      if (distance < 4 || distance > (elapsed / 1000) * 14 + 12) continue;
    }
    points.push(next);
  }
  return points;
}

if (supportsCoachRun()) {
  TaskManager.defineTask<{ locations: LocationObject[] }>(TASK, async ({ data, error }) => {
    if (error || !data?.locations) return;
    const isCurrent = captureSessionScope();
    await bestEffort(
      "record Coach route points",
      serialize(async () => {
        // Session credentials can be unavailable while the screen is locked. Reuse
        // only the identity already verified for this recording and this session.
        const sessionGeneration = currentSessionGeneration();
        const saved = recordingIdentity() ?? (await loadVerifiedScope());
        if (!saved) return;
        const scope = { ...saved, sessionGeneration };
        if (!isCurrent() || !isVerifiedScopeCurrent(scope)) return;
        const draft = await readDraft();
        const owner = await coachOwnerKey(scope);
        if (!isCurrent() || !isVerifiedScopeCurrent(scope)) return;
        if (!draft || draft.owner !== owner || draft.activeSince === null) {
          await stopTracking();
          return;
        }
        recordingScope = scope;
        const points = appendLocations(draft, data.locations);
        const now = Date.now();
        if (points.length >= COACH_ROUTE_MAX_POINTS || now - draft.startedAt >= COACH_RUN_MAX_MS) {
          await persist({ ...paused(draft, now), finished: true, points });
          await stopTracking();
        } else if (points.length !== draft.points.length) await persist({ ...draft, points });
      }),
    );
  });

  registerSessionDiskCache((sameAccount) => {
    if (sameAccount) return;
    publish(null);
    return serialize(async () => {
      await bestEffort("stop Coach route recording", stopTracking());
      await erase();
    });
  });
}
