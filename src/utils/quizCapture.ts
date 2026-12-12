import type { QuizCaptureCommand, QuizSessionEntry } from '../services/accessService';

export const CAPTURE_COMMAND_ACTIVE_WINDOW_MS = 30_000;
export const SESSION_STALE_WINDOW_MS = 45_000;

export type SupportedRecordingMimeType = 'video/webm' | 'audio/webm' | 'video/mp4';

export function normalizeRecordingMimeType(
  rawMimeType: string | null | undefined,
  hasVideoTrack = true,
): SupportedRecordingMimeType {
  const base = (rawMimeType || '').split(';')[0].trim().toLowerCase();
  if (base === 'video/mp4' || base === 'audio/mp4') {
    return 'video/mp4';
  }
  if (base === 'audio/webm' || (!hasVideoTrack && base.startsWith('audio/'))) {
    return 'audio/webm';
  }
  return 'video/webm';
}

export function clampCaptureDurationSeconds(durationSeconds: number | null | undefined): number {
  const num = Number(durationSeconds);
  if (!Number.isFinite(num)) return 5;
  return Math.max(2, Math.min(15, Math.round(num)));
}

export function buildMediaRecorderOptionCandidates(
  isTypeSupported: (mime: string) => boolean,
  hasAudio: boolean,
): Array<{ mimeType?: string; videoBitsPerSecond?: number; audioBitsPerSecond?: number }> {
  const mimeCandidates = hasAudio
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4']
    : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm', 'video/mp4'];

  const supportedMime = mimeCandidates.find((candidate) => {
    try {
      return isTypeSupported(candidate);
    } catch {
      return false;
    }
  });

  const candidates: Array<{
    mimeType?: string;
    videoBitsPerSecond?: number;
    audioBitsPerSecond?: number;
  }> = [];

  if (supportedMime) {
    if (hasAudio) {
      candidates.push({
        mimeType: supportedMime,
        videoBitsPerSecond: 300_000,
        audioBitsPerSecond: 64_000,
      });
    }
    candidates.push({
      mimeType: supportedMime,
      videoBitsPerSecond: 300_000,
    });
    candidates.push({ mimeType: supportedMime });
  }

  candidates.push({ videoBitsPerSecond: 300_000 });
  candidates.push({});
  return candidates;
}

export function isCaptureCommandActive(
  cmd: Pick<QuizCaptureCommand, 'status' | 'createdAt'> | null | undefined,
  nowMs = Date.now(),
  activeWindowMs = CAPTURE_COMMAND_ACTIVE_WINDOW_MS,
): boolean {
  if (!cmd) return false;
  if (cmd.status !== 'pending' && cmd.status !== 'capturing') return false;
  const createdMs = Date.parse(cmd.createdAt);
  if (!Number.isFinite(createdMs)) return false;
  return nowMs - createdMs < activeWindowMs;
}

export interface UserCaptureSummary {
  latestAny: QuizCaptureCommand | null;
  activeCommand: QuizCaptureCommand | null;
  latestCompletedPhoto: QuizCaptureCommand | null;
  latestCompletedRecording: QuizCaptureCommand | null;
  recentHistory: QuizCaptureCommand[];
}

export function partitionUserCaptureCommands(
  commands: QuizCaptureCommand[],
  targetUid: string,
  nowMs = Date.now(),
): UserCaptureSummary {
  const userCommands = commands
    .filter((cmd) => cmd.targetUid === targetUid)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  const latestAny = userCommands[0] ?? null;
  const activeCommand =
    userCommands.find((cmd) => isCaptureCommandActive(cmd, nowMs)) ?? null;
  const latestCompletedPhoto =
    userCommands.find(
      (cmd) =>
        cmd.commandType === 'photo' &&
        cmd.status === 'completed' &&
        Boolean(cmd.resultMediaUrl),
    ) ?? null;
  const latestCompletedRecording =
    userCommands.find(
      (cmd) =>
        cmd.commandType === 'video' &&
        cmd.status === 'completed' &&
        Boolean(cmd.resultMediaUrl),
    ) ?? null;

  return {
    latestAny,
    activeCommand,
    latestCompletedPhoto,
    latestCompletedRecording,
    recentHistory: userCommands,
  };
}

export type QuizSessionStage =
  | 'taking_quiz'
  | 'selecting_paper'
  | 'completed'
  | 'timed_out'
  | 'blocked';

export function classifyQuizSessionStage(
  session: Pick<QuizSessionEntry, 'status' | 'totalQuestions' | 'lastSeenAt'>,
  nowMs = Date.now(),
): { stage: QuizSessionStage; isStale: boolean; isActivelyInQuiz: boolean } {
  const lastSeenMs = Date.parse(session.lastSeenAt);
  const isStale = Number.isFinite(lastSeenMs) ? nowMs - lastSeenMs > SESSION_STALE_WINDOW_MS : false;

  if (session.status === 'blocked') {
    return { stage: 'blocked', isStale, isActivelyInQuiz: false };
  }
  if (session.status === 'timed_out') {
    return { stage: 'timed_out', isStale, isActivelyInQuiz: false };
  }
  if (session.status === 'completed') {
    return { stage: 'completed', isStale, isActivelyInQuiz: false };
  }
  if (session.totalQuestions > 0) {
    return { stage: 'taking_quiz', isStale, isActivelyInQuiz: !isStale };
  }
  return { stage: 'selecting_paper', isStale, isActivelyInQuiz: false };
}

export interface UserCaptureAvailability {
  hasLiveSession: boolean;
  isCameraLive: boolean;
  canTriggerCapture: boolean;
  disabledReason: string | null;
}

export function getUserCaptureAvailability(
  session: Pick<QuizSessionEntry, 'cameraReady' | 'status' | 'lastSeenAt'> | null | undefined,
  isBlocked: boolean,
  activeCommand: QuizCaptureCommand | null | undefined,
  nowMs = Date.now(),
): UserCaptureAvailability {
  if (isBlocked || session?.status === 'blocked') {
    return {
      hasLiveSession: false,
      isCameraLive: false,
      canTriggerCapture: false,
      disabledReason: 'User is blocked.',
    };
  }

  if (activeCommand) {
    return {
      hasLiveSession: Boolean(session),
      isCameraLive: Boolean(session?.cameraReady),
      canTriggerCapture: false,
      disabledReason: 'Capture already in progress.',
    };
  }

  if (!session) {
    return {
      hasLiveSession: false,
      isCameraLive: false,
      canTriggerCapture: false,
      disabledReason: 'Camera is offline until user opens the quiz.',
    };
  }

  const lastSeenMs = Date.parse(session.lastSeenAt);
  const isStale = Number.isFinite(lastSeenMs)
    ? nowMs - lastSeenMs > SESSION_STALE_WINDOW_MS
    : false;
  const isCameraLive = Boolean(session.cameraReady) && !isStale;

  if (!isCameraLive) {
    return {
      hasLiveSession: true,
      isCameraLive: false,
      canTriggerCapture: false,
      disabledReason: isStale
        ? 'User quiz session is currently offline.'
        : 'Waiting for user camera permission.',
    };
  }

  return {
    hasLiveSession: true,
    isCameraLive: true,
    canTriggerCapture: true,
    disabledReason: null,
  };
}

