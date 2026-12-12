import assert from 'node:assert/strict';
import test from 'node:test';
import type { QuizCaptureCommand } from '../services/accessService';
import {
  buildMediaRecorderOptionCandidates,
  clampCaptureDurationSeconds,
  classifyQuizSessionStage,
  getUserCaptureAvailability,
  isCaptureCommandActive,
  normalizeRecordingMimeType,
  partitionUserCaptureCommands,
} from './quizCapture.ts';

test('normalizeRecordingMimeType strips codecs and restricts to upload-supported container types', () => {
  assert.equal(normalizeRecordingMimeType('video/webm;codecs=vp8,opus', true), 'video/webm');
  assert.equal(normalizeRecordingMimeType('video/x-matroska;codecs=avc1', true), 'video/webm');
  assert.equal(normalizeRecordingMimeType('', true), 'video/webm');
  assert.equal(normalizeRecordingMimeType('audio/webm;codecs=opus', false), 'audio/webm');
  assert.equal(normalizeRecordingMimeType('video/mp4;codecs=avc1', true), 'video/mp4');
});

test('clampCaptureDurationSeconds bounds duration within schema constraints (2s to 15s)', () => {
  assert.equal(clampCaptureDurationSeconds(undefined), 5);
  assert.equal(clampCaptureDurationSeconds(1), 2);
  assert.equal(clampCaptureDurationSeconds(10), 10);
  assert.equal(clampCaptureDurationSeconds(40), 15);
});

test('buildMediaRecorderOptionCandidates omits audio bitrates when audio tracks are absent and ends with empty fallback', () => {
  const withoutAudio = buildMediaRecorderOptionCandidates(
    (mime) => mime === 'video/webm;codecs=vp8',
    false,
  );
  assert.equal(withoutAudio[0].mimeType, 'video/webm;codecs=vp8');
  assert.equal(withoutAudio[0].audioBitsPerSecond, undefined);
  assert.deepEqual(withoutAudio[withoutAudio.length - 1], {});

  const withAudio = buildMediaRecorderOptionCandidates(
    (mime) => mime === 'video/webm;codecs=vp8,opus',
    true,
  );
  assert.equal(withAudio[0].audioBitsPerSecond, 64_000);
  assert.deepEqual(withAudio[withAudio.length - 1], {});
});

test('isCaptureCommandActive ignores stale pending or capturing commands past timeout window', () => {
  const now = 1_000_000;
  assert.equal(
    isCaptureCommandActive(
      { status: 'capturing', createdAt: new Date(now - 5_000).toISOString() },
      now,
    ),
    true,
  );
  assert.equal(
    isCaptureCommandActive(
      { status: 'capturing', createdAt: new Date(now - 45_000).toISOString() },
      now,
    ),
    false,
  );
  assert.equal(
    isCaptureCommandActive(
      { status: 'completed', createdAt: new Date(now - 1_000).toISOString() },
      now,
    ),
    false,
  );
});

test('partitionUserCaptureCommands retains both latest completed photo and latest completed recording', () => {
  const now = 2_000_000;
  const commands: QuizCaptureCommand[] = [
    {
      id: 'cmd-rec-1',
      targetUid: 'user-1',
      commandType: 'video',
      durationSeconds: 5,
      status: 'completed',
      requestedBy: 'admin',
      resultMediaUrl: '/api/media/user-1/recording_abc.webm',
      errorMessage: null,
      createdAt: new Date(now - 10_000).toISOString(),
      completedAt: new Date(now - 4_000).toISOString(),
    },
    {
      id: 'cmd-photo-1',
      targetUid: 'user-1',
      commandType: 'photo',
      durationSeconds: 5,
      status: 'completed',
      requestedBy: 'admin',
      resultMediaUrl: '/api/media/user-1/photo_xyz.jpg',
      errorMessage: null,
      createdAt: new Date(now - 20_000).toISOString(),
      completedAt: new Date(now - 19_000).toISOString(),
    },
    {
      id: 'cmd-other-user',
      targetUid: 'user-2',
      commandType: 'photo',
      durationSeconds: 5,
      status: 'completed',
      requestedBy: 'admin',
      resultMediaUrl: '/api/media/user-2/photo_other.jpg',
      errorMessage: null,
      createdAt: new Date(now - 1_000).toISOString(),
      completedAt: new Date(now - 500).toISOString(),
    },
  ];

  const summary = partitionUserCaptureCommands(commands, 'user-1', now);
  assert.equal(summary.latestAny?.id, 'cmd-rec-1');
  assert.equal(summary.latestCompletedPhoto?.id, 'cmd-photo-1');
  assert.equal(summary.latestCompletedRecording?.id, 'cmd-rec-1');
  assert.equal(summary.activeCommand, null);
  assert.equal(summary.recentHistory.length, 2);
});

test('classifyQuizSessionStage distinguishes active quiz takers from pre-start selection and stale sessions', () => {
  const now = 5_000_000;
  assert.deepEqual(
    classifyQuizSessionStage(
      {
        status: 'in_progress',
        totalQuestions: 20,
        lastSeenAt: new Date(now - 3_000).toISOString(),
      },
      now,
    ),
    { stage: 'taking_quiz', isStale: false, isActivelyInQuiz: true },
  );
  assert.deepEqual(
    classifyQuizSessionStage(
      {
        status: 'in_progress',
        totalQuestions: 0,
        lastSeenAt: new Date(now - 3_000).toISOString(),
      },
      now,
    ),
    { stage: 'selecting_paper', isStale: false, isActivelyInQuiz: false },
  );
  assert.deepEqual(
    classifyQuizSessionStage(
      {
        status: 'in_progress',
        totalQuestions: 20,
        lastSeenAt: new Date(now - 60_000).toISOString(),
      },
      now,
    ),
    { stage: 'taking_quiz', isStale: true, isActivelyInQuiz: false },
  );
});

test('getUserCaptureAvailability enables capture only for live unblocked non-busy camera sessions', () => {
  const now = 9_000_000;
  const activeSession = {
    cameraReady: true,
    status: 'in_progress' as const,
    lastSeenAt: new Date(now - 2_000).toISOString(),
  };

  assert.equal(getUserCaptureAvailability(activeSession, false, null, now).canTriggerCapture, true);
  assert.equal(getUserCaptureAvailability(activeSession, true, null, now).canTriggerCapture, false);
  assert.equal(getUserCaptureAvailability(null, false, null, now).canTriggerCapture, false);
  assert.equal(
    getUserCaptureAvailability(
      { cameraReady: false, status: 'in_progress', lastSeenAt: new Date(now - 2_000).toISOString() },
      false,
      null,
      now,
    ).canTriggerCapture,
    false,
  );
  assert.equal(
    getUserCaptureAvailability(
      { cameraReady: true, status: 'in_progress', lastSeenAt: new Date(now - 60_000).toISOString() },
      false,
      null,
      now,
    ).canTriggerCapture,
    false,
  );
  assert.equal(
    getUserCaptureAvailability(
      activeSession,
      false,
      {
        id: 'cmd-1',
        targetUid: 'u1',
        commandType: 'photo',
        durationSeconds: 5,
        status: 'capturing',
        requestedBy: 'admin',
        resultMediaUrl: null,
        errorMessage: null,
        createdAt: new Date(now - 1_000).toISOString(),
        completedAt: null,
      },
      now,
    ).canTriggerCapture,
    false,
  );
});

