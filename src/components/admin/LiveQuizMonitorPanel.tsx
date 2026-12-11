import { useState } from 'react';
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

  const latestCommandByUid = new Map<string, QuizCaptureCommand>();
  for (const cmd of commands) {
    if (!latestCommandByUid.has(cmd.targetUid)) {
      latestCommandByUid.set(cmd.targetUid, cmd);
    }
  }

  const sessionByUid = new Map<string, QuizSessionEntry>();
  for (const s of sessions) {
    sessionByUid.set(s.uid, s);
  }

  return (
    <section aria-label="Live quiz camera monitor" className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">Live Quiz Camera &amp; Recording Monitor</h2>
          <p className="text-xs text-neutral-500">
            Request a live picture or video/audio recording anytime during a learner&apos;s quiz session, or block access immediately.
          </p>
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

      {commandError && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
          {commandError}
        </p>
      )}

      {sessions.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center space-y-2">
          <Video className="w-6 h-6 text-neutral-400 mx-auto" />
          <p className="text-sm font-medium text-neutral-800">No active quiz sessions right now</p>
          <p className="text-xs text-neutral-500">
            Once an approved user opens the quiz and enables their camera, their live session will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {sessions.map((s) => {
            const isBlocked = blockedUids.has(s.uid) || s.status === 'blocked';
            const isSendingPhoto = busyActionId === `capture:photo:${s.uid}`;
            const isSendingVideo = busyActionId === `capture:video:${s.uid}`;
            const isBlocking = busyActionId === `block:${s.uid}`;
            const latestCmd = latestCommandByUid.get(s.uid);
            const activeCmdRunning =
              latestCmd && (latestCmd.status === 'pending' || latestCmd.status === 'capturing');
            const selectedSecs = getRecordingSeconds(s.uid);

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
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Q {Math.min(s.currentQuestionIndex + 1, Math.max(1, s.totalQuestions))} / {s.totalQuestions}
                      </span>
                      {s.timerSecondsRemaining !== null && (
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
                            : s.status === 'in_progress'
                              ? 'text-emerald-700'
                              : s.status === 'timed_out'
                                ? 'text-amber-700'
                                : 'text-neutral-600'
                        }
                      >
                        {isBlocked
                          ? 'Blocked'
                          : s.status === 'in_progress'
                            ? 'Active in Quiz'
                            : s.status === 'timed_out'
                              ? 'Timed Out'
                              : 'Completed'}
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
                      disabled={isBlocked || !s.cameraReady || isSendingPhoto || Boolean(activeCmdRunning)}
                      onClick={() => void handleCaptureClick(s.uid, 'photo')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {isSendingPhoto ? (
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
                        disabled={isBlocked || !s.cameraReady || isSendingVideo || Boolean(activeCmdRunning)}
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
                        disabled={isBlocked || !s.cameraReady || isSendingVideo || Boolean(activeCmdRunning)}
                        onClick={() => void handleCaptureClick(s.uid, 'video')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-neutral-900 text-xs font-medium hover:bg-neutral-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {isSendingVideo ? (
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

                {latestCmd && (
                  <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-neutral-800">
                        {latestCmd.commandType === 'photo'
                          ? 'Latest Picture Check'
                          : `Latest Recording (${latestCmd.durationSeconds}s)`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-medium capitalize ${
                          latestCmd.status === 'completed'
                            ? 'text-emerald-700'
                            : latestCmd.status === 'failed'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {latestCmd.status === 'completed' ? (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        ) : latestCmd.status === 'failed' ? (
                          <XCircle className="w-3.5 h-3.5" />
                        ) : (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        )}
                        {latestCmd.status}
                      </span>
                    </div>

                    {latestCmd.errorMessage && (
                      <p className="text-xs text-red-700">{latestCmd.errorMessage}</p>
                    )}

                    {latestCmd.resultMediaUrl && (
                      <AuthMedia
                        kind={latestCmd.commandType === 'photo' ? 'photo' : 'recording'}
                        url={latestCmd.resultMediaUrl}
                        alt={`Live quiz ${latestCmd.commandType} for ${s.userName}`}
                        className="w-full max-w-md h-48 object-cover rounded-lg border border-neutral-200 bg-neutral-950"
                      />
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
            Recent Quiz Camera &amp; Recording Captures (<span className="font-mono tabular-nums">{commands.length}</span>)
          </h3>
          <div className="divide-y divide-neutral-200">
            {commands.slice(0, 15).map((cmd) => {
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

