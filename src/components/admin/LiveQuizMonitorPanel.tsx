import { useMemo, useState } from 'react';
import {
  Ban,
  Camera,
  CheckCircle2,
  Clock,
  Eye,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Video,
  XCircle,
} from 'lucide-react';
import type {
  AccessRequestDoc,
  QuizCaptureCommand,
  QuizSessionEntry,
  UserDirectoryEntry,
} from '../../services/accessService';
import { formatSecondsMMSS } from '../../utils/quizConfig';
import {
  classifyQuizSessionStage,
  partitionUserCaptureCommands,
} from '../../utils/quizCapture';
import { AuthMedia } from '../AuthMedia';

interface LiveQuizMonitorPanelProps {
  sessions: QuizSessionEntry[];
  commands: QuizCaptureCommand[];
  requestsByUid: Map<string, AccessRequestDoc>;
  usersByUid: Map<string, UserDirectoryEntry>;
  busyActionId: string | null;
  blockedUids: Set<string>;
  onTriggerCapture: (
    targetUid: string,
    commandType: 'photo' | 'video',
    durationSeconds?: number,
  ) => Promise<void>;
  onBlockUser: (uid: string, reason?: string) => Promise<void>;
  onUnblockUser: (uid: string) => Promise<void>;
  onRefresh: () => Promise<void>;
}

type SessionFilterTab = 'all' | 'active';

export function LiveQuizMonitorPanel({
  sessions,
  commands,
  requestsByUid,
  usersByUid,
  busyActionId,
  blockedUids,
  onTriggerCapture,
  onBlockUser,
  onUnblockUser,
  onRefresh,
}: LiveQuizMonitorPanelProps) {
  const [confirmBlockUid, setConfirmBlockUid] = useState<string | null>(null);
  const [blockReason, setBlockReason] = useState('');
  const [commandError, setCommandError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [recordingSecondsByUid, setRecordingSecondsByUid] = useState<Record<string, number>>({});
  const [expandedCommandId, setExpandedCommandId] = useState<string | null>(null);
  const [sessionFilter, setSessionFilter] = useState<SessionFilterTab>('all');

  const getRecordingSeconds = (uid: string) => recordingSecondsByUid[uid] ?? 5;

  const handleCaptureClick = async (targetUid: string, type: 'photo' | 'video') => {
    setCommandError(null);
    try {
      const duration = type === 'video' ? getRecordingSeconds(targetUid) : undefined;
      await onTriggerCapture(targetUid, type, duration);
    } catch (err) {
      setCommandError(err instanceof Error ? err.message : 'Unable to send recording request.');
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  const sessionByUid = useMemo(() => {
    const map = new Map<string, QuizSessionEntry>();
    for (const s of sessions) {
      map.set(s.uid, s);
    }
    return map;
  }, [sessions]);

  const enrichedSessions = useMemo(() => {
    const nowMs = Date.now();
    const list = sessions.map((s) => {
      const isBlocked = blockedUids.has(s.uid) || s.status === 'blocked';
      const classification = classifyQuizSessionStage(s, nowMs);
      const rank = isBlocked
        ? 4
        : classification.isActivelyInQuiz
          ? 0
          : classification.stage === 'selecting_paper' && !classification.isStale
            ? 1
            : classification.stage === 'taking_quiz'
              ? 2
              : 3;
      return {
        session: s,
        isBlocked,
        classification,
        rank,
      };
    });

    list.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return Date.parse(b.session.lastSeenAt) - Date.parse(a.session.lastSeenAt);
    });

    return list;
  }, [sessions, blockedUids]);

  const activeTakerCount = enrichedSessions.filter(
    (item) =>
      !item.isBlocked &&
      item.session.status === 'in_progress' &&
      !item.classification.isStale,
  ).length;

  const visibleSessions =
    sessionFilter === 'active'
      ? enrichedSessions.filter(
          (item) =>
            !item.isBlocked &&
            item.session.status === 'in_progress' &&
            !item.classification.isStale,
        )
      : enrichedSessions;

  return (
    <section aria-label="Live quiz camera monitor" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">
            Live Quiz Camera &amp; Recording Monitor
          </h2>
          <p className="text-xs text-neutral-500">
            Take a live verification picture or video/audio recording of each user actively in their quiz sections.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSessionFilter('all')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                sessionFilter === 'all'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              All Sessions ({sessions.length})
            </button>
            <button
              type="button"
              onClick={() => setSessionFilter('active')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                sessionFilter === 'active'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Active Now ({activeTakerCount})
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleRefresh()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 bg-white text-xs font-medium text-neutral-800 hover:bg-neutral-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh Sessions
          </button>
        </div>
      </div>

      {commandError && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {commandError}
        </p>
      )}

      {visibleSessions.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center space-y-2">
          <Video className="w-6 h-6 text-neutral-400 mx-auto" />
          <p className="text-sm font-medium text-neutral-800">
            {sessionFilter === 'active' && sessions.length > 0
              ? 'No users are actively answering questions right now'
              : 'No active quiz sessions right now'}
          </p>
          <p className="text-xs text-neutral-500">
            Once an approved user opens the quiz and enables their camera, their live session will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {visibleSessions.map(({ session: s, isBlocked, classification }) => {
            const isSendingPhoto = busyActionId === `capture:photo:${s.uid}`;
            const isSendingVideo = busyActionId === `capture:video:${s.uid}`;
            const isBlocking = busyActionId === `block:${s.uid}`;

            const captureSummary = partitionUserCaptureCommands(commands, s.uid);
            const activeCmd = captureSummary.activeCommand;
            const latestCmd = captureSummary.latestAny;
            const latestPhoto = captureSummary.latestCompletedPhoto;
            const latestRecording = captureSummary.latestCompletedRecording;

            const isCaptureDisabled =
              isBlocked || !s.cameraReady || isSendingPhoto || isSendingVideo || Boolean(activeCmd);
            const selectedSecs = getRecordingSeconds(s.uid);

            const stageLabel = isBlocked
              ? 'Blocked'
              : classification.stage === 'taking_quiz'
                ? classification.isStale
                  ? 'Paused / Offline'
                  : 'Active in Quiz'
                : classification.stage === 'selecting_paper'
                  ? classification.isStale
                    ? 'Idle on Setup'
                    : 'Choosing Track / Paper'
                  : classification.stage === 'timed_out'
                    ? 'Timed Out'
                    : 'Completed';

            return (
              <article
                key={s.uid}
                className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                      <h3 className="text-base font-semibold text-neutral-900">{s.userName}</h3>
                      <span aria-hidden="true">·</span>
                      <span>{s.userEmail}</span>
                      {s.totalQuestions > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            Q {Math.min(s.currentQuestionIndex + 1, s.totalQuestions)} / {s.totalQuestions}
                          </span>
                        </>
                      )}
                      {s.timerSecondsRemaining !== null && s.totalQuestions > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums inline-flex items-center gap-1 text-neutral-700">
                            <Clock className="w-3 h-3" />
                            {formatSecondsMMSS(s.timerSecondsRemaining)}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-xs font-medium">
                      <span
                        className={
                          isBlocked
                            ? 'text-red-700'
                            : classification.isActivelyInQuiz
                              ? 'text-emerald-700'
                              : classification.stage === 'timed_out'
                                ? 'text-amber-700'
                                : 'text-neutral-600'
                        }
                      >
                        {stageLabel}
                      </span>
                      <span aria-hidden="true" className="text-neutral-300">·</span>
                      <span className={s.cameraReady ? 'text-emerald-700' : 'text-amber-700'}>
                        {s.cameraReady ? 'Live Camera Connected' : 'Camera Waiting'}
                      </span>
                      <span aria-hidden="true" className="text-neutral-300">·</span>
                      <span className="text-neutral-500 font-mono tabular-nums font-normal">
                        Seen {new Date(s.lastSeenAt).toLocaleTimeString()}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isCaptureDisabled}
                      title={!s.cameraReady ? 'Waiting for learner camera permission' : 'Capture a live photo now'}
                      onClick={() => void handleCaptureClick(s.uid, 'photo')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isSendingPhoto || (activeCmd?.commandType === 'photo') ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Camera className="w-3.5 h-3.5" />
                      )}
                      Take Picture
                    </button>

                    <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-white overflow-hidden">
                      <select
                        aria-label={`Recording duration for ${s.userName}`}
                        value={selectedSecs}
                        disabled={isCaptureDisabled}
                        onChange={(e) =>
                          setRecordingSecondsByUid((prev) => ({
                            ...prev,
                            [s.uid]: Number(e.target.value),
                          }))
                        }
                        className="px-2 py-1.5 bg-neutral-50 border-r border-neutral-200 text-xs font-mono tabular-nums text-neutral-800 focus:outline-none disabled:opacity-40 cursor-pointer"
                      >
                        <option value={5}>5s</option>
                        <option value={10}>10s</option>
                        <option value={15}>15s</option>
                      </select>
                      <button
                        type="button"
                        disabled={isCaptureDisabled}
                        title={!s.cameraReady ? 'Waiting for learner camera permission' : `Record a ${selectedSecs}s clip now`}
                        onClick={() => void handleCaptureClick(s.uid, 'video')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-neutral-900 text-xs font-medium hover:bg-neutral-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isSendingVideo || (activeCmd?.commandType === 'video') ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Video className="w-3.5 h-3.5 text-red-600" />
                        )}
                        Request Recording
                      </button>
                    </div>

                    {isBlocked ? (
                      <button
                        type="button"
                        disabled={isBlocking}
                        onClick={() => void onUnblockUser(s.uid)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-medium hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Unblock
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={isBlocking}
                        onClick={() => {
                          setConfirmBlockUid(confirmBlockUid === s.uid ? null : s.uid);
                          setBlockReason('');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Block User
                      </button>
                    )}
                  </div>
                </div>

                {confirmBlockUid === s.uid && !isBlocked && (
                  <div className="rounded-lg bg-red-50 border border-red-200 p-3 flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={blockReason}
                      onChange={(e) => setBlockReason(e.target.value)}
                      placeholder="Optional block reason (e.g. Policy violation)..."
                      maxLength={200}
                      aria-label={`Block reason for ${s.userName}`}
                      className="flex-1 min-w-[200px] px-3 py-1.5 rounded-md border border-red-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                    <button
                      type="button"
                      disabled={isBlocking}
                      onClick={async () => {
                        await onBlockUser(s.uid, blockReason || undefined);
                        setConfirmBlockUid(null);
                        setBlockReason('');
                      }}
                      className="px-3 py-1.5 rounded-md bg-red-700 text-white text-xs font-medium hover:bg-red-800 disabled:opacity-40 cursor-pointer"
                    >
                      {isBlocking ? 'Blocking...' : 'Confirm Block'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBlockUid(null)}
                      className="px-2.5 py-1.5 rounded-md border border-neutral-200 bg-white text-xs text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {latestCmd && (activeCmd || latestCmd.status === 'failed') && (
                  <div
                    className={`rounded-lg border p-3 text-xs flex items-center justify-between gap-3 ${
                      latestCmd.status === 'failed'
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {latestCmd.status === 'failed' ? (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                      ) : (
                        <Loader2 className="w-4 h-4 text-amber-700 animate-spin shrink-0" />
                      )}
                      <span className="truncate">
                        {latestCmd.status === 'failed'
                          ? `${latestCmd.commandType === 'photo' ? 'Picture' : 'Recording'} failed: ${latestCmd.errorMessage || 'Camera capture failed.'}`
                          : `${latestCmd.commandType === 'photo' ? 'Capturing live picture' : `Recording ${latestCmd.durationSeconds}s live clip`}...`}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums text-[11px] shrink-0">
                      {new Date(latestCmd.createdAt).toLocaleTimeString()}
                    </span>
                  </div>
                )}

                {(latestPhoto || latestRecording) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                    {latestPhoto && latestPhoto.resultMediaUrl && (
                      <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-neutral-800 inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Latest Quiz Picture
                          </span>
                          <span className="text-neutral-500 font-mono tabular-nums">
                            {new Date(latestPhoto.completedAt || latestPhoto.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <AuthMedia
                          kind="photo"
                          url={latestPhoto.resultMediaUrl}
                          alt={`Live quiz picture for ${s.userName}`}
                          className="w-full h-48 object-cover rounded-lg border border-neutral-200 bg-neutral-100"
                        />
                      </div>
                    )}

                    {latestRecording && latestRecording.resultMediaUrl && (
                      <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-medium text-neutral-800 inline-flex items-center gap-1.5">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            Latest Quiz Recording ({latestRecording.durationSeconds}s)
                          </span>
                          <span className="text-neutral-500 font-mono tabular-nums">
                            {new Date(latestRecording.completedAt || latestRecording.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <AuthMedia
                          kind="recording"
                          url={latestRecording.resultMediaUrl}
                          alt={`Live quiz recording for ${s.userName}`}
                          className="w-full h-48 object-cover rounded-lg border border-neutral-200 bg-neutral-950"
                        />
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {commands.length > 0 && (
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-neutral-900">
            Recent Quiz Camera &amp; Recording Captures (
            <span className="font-mono tabular-nums">{commands.length}</span>)
          </h3>
          <div className="divide-y divide-neutral-200">
            {commands.slice(0, 20).map((cmd) => {
              const sessionUser = sessionByUid.get(cmd.targetUid);
              const reqUser = requestsByUid.get(cmd.targetUid);
              const dirUser = usersByUid.get(cmd.targetUid);
              const targetLabel =
                sessionUser?.userName ||
                reqUser?.name ||
                dirUser?.email ||
                cmd.targetUid.slice(0, 8);
              const isExpanded = expandedCommandId === cmd.id;

              return (
                <div key={cmd.id} className="py-3 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="font-medium text-neutral-900">
                        {cmd.commandType === 'photo'
                          ? 'Picture check'
                          : `Recording (${cmd.durationSeconds}s)`}{' '}
                        · {targetLabel}
                      </p>
                      <p className="text-neutral-500 font-mono tabular-nums">
                        {new Date(cmd.createdAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5">
                      {cmd.resultMediaUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCommandId(isExpanded ? null : cmd.id)
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-neutral-800 hover:bg-neutral-50 font-medium whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          {isExpanded
                            ? 'Hide'
                            : cmd.commandType === 'photo'
                              ? 'View Photo'
                              : 'Play Recording'}
                        </button>
                      )}
                      <span
                        className={`font-medium capitalize ${
                          cmd.status === 'completed'
                            ? 'text-emerald-700'
                            : cmd.status === 'failed'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {cmd.status}
                      </span>
                    </div>
                  </div>

                  {cmd.status === 'failed' && cmd.errorMessage && (
                    <p className="text-red-700">{cmd.errorMessage}</p>
                  )}

                  {isExpanded && cmd.resultMediaUrl && (
                    <AuthMedia
                      kind={cmd.commandType === 'photo' ? 'photo' : 'recording'}
                      url={cmd.resultMediaUrl}
                      alt={`Quiz ${cmd.commandType} capture for ${targetLabel}`}
                      className="w-full max-w-md h-52 object-cover rounded-lg border border-neutral-200 bg-neutral-950"
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
