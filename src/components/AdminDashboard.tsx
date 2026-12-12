import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  AlertTriangle,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Eye,
  Image as ImageIcon,
  Loader2,
  LogOut,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
  Video,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  getSupabaseClient,
  isSupabaseNetworkPaused,
  isTransientNetworkError,
  supabase,
} from '../lib/supabase';
import {
  blockUserAccount,
  createQuizCaptureCommand,
  deleteAccessRequest,
  deleteAdminMedia,
  fetchActiveQuizSessions,
  fetchAdminMedia,
  fetchAdminUids,
  fetchAllAccessRequests,
  fetchAllUsers,
  fetchCameraFeedback,
  fetchQuizCaptureCommands,
  fetchQuizConfig,
  reviewAccessRequest,
  saveQuizConfig,
  unblockUserAccount,
  uploadAdminPhoto,
  uploadAdminSound,
  type AccessRequestDoc,
  type AccessStatus,
  type AdminMediaItem,
  type CameraFeedbackEntry,
  type QuizCaptureCommand,
  type QuizSessionEntry,
  type UserDirectoryEntry,
} from '../services/accessService';
import { isAdminEmail } from '../utils/bookGate';
import { DEFAULT_QUIZ_CONFIG, formatSecondsMMSS, type QuizConfig } from '../utils/quizConfig';
import {
  classifyQuizSessionStage,
  getUserCaptureAvailability,
  partitionUserCaptureCommands,
} from '../utils/quizCapture';
import { AuthMedia } from './AuthMedia';
import { LiveQuizMonitorPanel } from './admin/LiveQuizMonitorPanel';
import { PicturesPanel, SoundsPanel } from './admin/MediaManagerPanels';
import { QuizTimerManager } from './admin/QuizTimerManager';

interface AdminDashboardProps {
  adminUser: User;
  onResetToBook: () => void;
}

type AdminSection = 'approvals' | 'live-quiz' | 'users' | 'pictures' | 'sounds' | 'quiz';
type FilterTab = 'all' | AccessStatus;
type UserFilterTab = 'all' | AccessStatus | 'unsubmitted';

export function AdminDashboard({ adminUser, onResetToBook }: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('approvals');
  const [requests, setRequests] = useState<AccessRequestDoc[]>([]);
  const [users, setUsers] = useState<UserDirectoryEntry[]>([]);
  const [adminUids, setAdminUids] = useState<string[]>([]);
  const [mediaItems, setMediaItems] = useState<AdminMediaItem[]>([]);
  const [quizConfig, setQuizConfig] = useState<QuizConfig>(DEFAULT_QUIZ_CONFIG);
  const [quizSessions, setQuizSessions] = useState<QuizSessionEntry[]>([]);
  const [captureCommands, setCaptureCommands] = useState<QuizCaptureCommand[]>([]);
  const [cameraFeedback, setCameraFeedback] = useState<CameraFeedbackEntry[]>([]);

  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterTab>('pending');
  const [approvalSearch, setApprovalSearch] = useState('');
  const [userFilter, setUserFilter] = useState<UserFilterTab>('all');
  const [userSearch, setUserSearch] = useState('');

  const [busyActionId, setBusyActionId] = useState<string | null>(null);
  const [confirmRemoveUid, setConfirmRemoveUid] = useState<string | null>(null);
  const [recordingSecondsByUid, setRecordingSecondsByUid] = useState<Record<string, number>>({});
  const [expandedCaptureUid, setExpandedCaptureUid] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const pollDelayMsRef = useRef(6000);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const results = await Promise.allSettled([
        fetchAllAccessRequests(),
        fetchAllUsers(),
        fetchAdminUids(),
        fetchAdminMedia(),
        fetchQuizConfig({ forAdmin: true }),
        fetchActiveQuizSessions(),
        fetchQuizCaptureCommands(),
      ]);

      const [reqRes, userRes, adminRes, mediaRes, quizRes, sessionsRes, commandsRes] = results;
      const errors: string[] = [];
      let sawNetworkError = isSupabaseNetworkPaused();

      if (reqRes.status === 'fulfilled') setRequests(reqRes.value);
      else {
        if (isTransientNetworkError(reqRes.reason)) sawNetworkError = true;
        errors.push(reqRes.reason instanceof Error ? reqRes.reason.message : 'Failed to load approvals');
      }

      if (userRes.status === 'fulfilled') setUsers(userRes.value);
      else {
        if (isTransientNetworkError(userRes.reason)) sawNetworkError = true;
        errors.push(userRes.reason instanceof Error ? userRes.reason.message : 'Failed to load users');
      }

      if (adminRes.status === 'fulfilled') setAdminUids(adminRes.value);
      if (mediaRes.status === 'fulfilled') setMediaItems(mediaRes.value);
      if (quizRes.status === 'fulfilled') {
        setQuizConfig((prev) =>
          prev.updatedAt === quizRes.value.updatedAt ? prev : quizRes.value,
        );
      }
      if (sessionsRes.status === 'fulfilled') setQuizSessions(sessionsRes.value);
      if (commandsRes.status === 'fulfilled') setCaptureCommands(commandsRes.value);

      pollDelayMsRef.current = sawNetworkError ? 20_000 : 6_000;
      setActionError(errors.length > 0 ? errors[0] : null);
    } catch (err) {
      if (isTransientNetworkError(err) || isSupabaseNetworkPaused()) {
        pollDelayMsRef.current = 20_000;
      }
      setActionError(err instanceof Error ? err.message : 'Failed to load dashboard data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timerId: number | null = null;

    const scheduleNext = () => {
      if (cancelled) return;
      timerId = window.setTimeout(() => {
        if (cancelled) return;
        const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
        if (hidden || offline) {
          scheduleNext();
          return;
        }
        void loadWorkspaceData().finally(scheduleNext);
      }, pollDelayMsRef.current);
    };

    void loadWorkspaceData().finally(scheduleNext);

    return () => {
      cancelled = true;
      if (timerId !== null) {
        window.clearTimeout(timerId);
      }
    };
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    const channel = supabase
      .channel('admin-workspace-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'access_requests' },
        () => {
          void loadWorkspaceData();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'users' },
        () => {
          void loadWorkspaceData();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'quiz_sessions' },
        () => {
          void loadWorkspaceData();
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'quiz_capture_commands' },
        () => {
          void loadWorkspaceData();
        },
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          void supabase?.removeChannel(channel);
        }
      });

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [loadWorkspaceData]);

  useEffect(() => {
    let active = true;
    async function loadFeedback() {
      try {
        const items = await fetchCameraFeedback();
        if (active) {
          setCameraFeedback(items);
        }
      } catch {
        // Non-fatal if feedback list unavailable
      }
    }
    void loadFeedback();
    return () => {
      active = false;
    };
  }, [adminUser.id]);

  const handleDecision = async (
    requestId: string,
    decision: 'approved' | 'rejected' | 'blocked' | 'pending',
  ) => {
    setBusyActionId(`review:${requestId}`);
    setActionError(null);
    try {
      const updated = await reviewAccessRequest(requestId, adminUser.id, decision);
      setRequests((prev) =>
        prev.map((item) => (item.uid === requestId ? updated : item)),
      );
      if (decision === 'approved' || decision === 'blocked') {
        void loadWorkspaceData();
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleBlockUser = async (uid: string, reason?: string) => {
    setBusyActionId(`block:${uid}`);
    setActionError(null);
    try {
      await blockUserAccount(uid, adminUser.id, reason);
      await loadWorkspaceData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to block user.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleUnblockUser = async (uid: string) => {
    setBusyActionId(`block:${uid}`);
    setActionError(null);
    try {
      await unblockUserAccount(uid, adminUser.id);
      await loadWorkspaceData();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to unblock user.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleTriggerQuizCapture = async (
    targetUid: string,
    commandType: 'photo' | 'video',
    durationSeconds = 5,
  ) => {
    setBusyActionId(`capture:${commandType}:${targetUid}`);
    setActionError(null);
    try {
      const created = await createQuizCaptureCommand({
        targetUid,
        requestedBy: adminUser.id,
        commandType,
        durationSeconds,
      });
      setCaptureCommands((prev) => [created, ...prev]);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to request camera capture.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRemoveAccessRequest = async (uid: string) => {
    setBusyActionId(`remove-req:${uid}`);
    setActionError(null);
    try {
      await deleteAccessRequest(uid);
      setRequests((prev) => prev.filter((r) => r.uid !== uid));
      setConfirmRemoveUid(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to remove access request.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleDeleteMedia = async (uid: string, filename: string) => {
    setBusyActionId(`delete:${uid}/${filename}`);
    setActionError(null);
    try {
      await deleteAdminMedia(uid, filename);
      setMediaItems((prev) =>
        prev.filter((item) => !(item.uid === uid && item.filename === filename)),
      );
      if (uid === 'admin-sounds' && quizConfig.timerSoundUrl === `/api/media/sounds/${filename}`) {
        setQuizConfig((prev) => ({ ...prev, timerSoundUrl: null }));
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to delete media file.');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleUploadSound = async (file: File, label: string) => {
    setActionError(null);
    const created = await uploadAdminSound(file, label);
    setMediaItems((prev) => [created, ...prev]);
  };

  const handleUploadAdminPhoto = async (blob: Blob, label: string) => {
    setActionError(null);
    const created = await uploadAdminPhoto(blob, label);
    setMediaItems((prev) => [created, ...prev]);
  };

  const handleSaveQuiz = async (nextConfig: Omit<QuizConfig, 'updatedAt'>) => {
    setBusyActionId('quiz-save');
    setActionError(null);
    try {
      const saved = await saveQuizConfig(nextConfig);
      setQuizConfig(saved);
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSelectTimerSound = async (soundUrl: string) => {
    await handleSaveQuiz({
      title: quizConfig.title,
      description: quizConfig.description,
      timerEnabled: quizConfig.timerEnabled,
      timerMode: quizConfig.timerMode,
      timerSeconds: quizConfig.timerSeconds,
      paperTimers: quizConfig.paperTimers,
      activePapers: quizConfig.activePapers,
      activePaperSlots: quizConfig.activePaperSlots,
      timerSoundUrl: soundUrl,
      questions: quizConfig.questions,
    });
  };

  const handleSignOut = async () => {
    await getSupabaseClient().auth.signOut();
    onResetToBook();
  };

  const requestsByUid = useMemo(() => {
    const map = new Map<string, AccessRequestDoc>();
    for (const r of requests) map.set(r.uid, r);
    return map;
  }, [requests]);

  const usersByUid = useMemo(() => {
    const map = new Map<string, UserDirectoryEntry>();
    for (const u of users) map.set(u.uid, u);
    return map;
  }, [users]);

  const sessionByUid = useMemo(() => {
    const map = new Map<string, QuizSessionEntry>();
    for (const s of quizSessions) map.set(s.uid, s);
    return map;
  }, [quizSessions]);

  const adminUidSet = useMemo(() => new Set(adminUids), [adminUids]);

  const blockedUids = useMemo(() => {
    const set = new Set<string>();
    for (const u of users) {
      if (u.isBlocked) set.add(u.uid);
    }
    for (const req of requests) {
      if (req.status === 'blocked') set.add(req.uid);
    }
    return set;
  }, [users, requests]);

  const directoryRows = useMemo(() => {
    const mergedMap = new Map<
      string,
      {
        uid: string;
        email: string;
        name: string;
        createdAt: string | null;
        isBlocked: boolean;
        blockedReason: string | null;
        request: AccessRequestDoc | null;
        isAdmin: boolean;
      }
    >();

    for (const u of users) {
      const req = requestsByUid.get(u.uid) ?? null;
      mergedMap.set(u.uid, {
        uid: u.uid,
        email: u.email,
        name: req?.name || '',
        createdAt: u.createdAt,
        isBlocked: u.isBlocked || req?.status === 'blocked',
        blockedReason: u.blockedReason,
        request: req,
        isAdmin: isAdminEmail(u.email, true) || adminUidSet.has(u.uid),
      });
    }

    for (const req of requests) {
      if (!mergedMap.has(req.uid)) {
        mergedMap.set(req.uid, {
          uid: req.uid,
          email: req.email,
          name: req.name,
          createdAt: req.createdAt ?? null,
          isBlocked: req.status === 'blocked',
          blockedReason: null,
          request: req,
          isAdmin: isAdminEmail(req.email, true) || adminUidSet.has(req.uid),
        });
      }
    }

    return Array.from(mergedMap.values());
  }, [users, requests, requestsByUid, adminUidSet]);

  const filteredRequests = useMemo(() => {
    const q = approvalSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (filter !== 'all' && r.status !== filter) return false;
      if (!q) return true;
      return `${r.name} ${r.email} ${r.info}`.toLowerCase().includes(q);
    });
  }, [requests, filter, approvalSearch]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return directoryRows.filter((row) => {
      const status = row.isBlocked ? 'blocked' : row.request?.status ?? 'unsubmitted';
      if (userFilter !== 'all' && status !== userFilter) return false;
      if (!q) return true;
      return `${row.name} ${row.email} ${row.uid}`.toLowerCase().includes(q);
    });
  }, [directoryRows, userFilter, userSearch]);

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const approvedCount = requests.filter((r) => r.status === 'approved').length;
  const activeQuizCount = quizSessions.filter(
    (s) =>
      !blockedUids.has(s.uid) &&
      s.status === 'in_progress' &&
      !classifyQuizSessionStage(s).isStale,
  ).length;
  const photoCount = mediaItems.filter((m) => m.kind === 'photo').length;
  const soundAndRecordingCount = mediaItems.filter((m) => m.kind !== 'photo').length;
  const adminSounds = mediaItems.filter((m) => m.kind === 'sound');

  const navItems: Array<{
    id: AdminSection;
    label: string;
    count: number | string;
    icon: typeof ClipboardList;
  }> = [
    { id: 'approvals', label: 'Approvals', count: pendingCount, icon: ShieldCheck },
    { id: 'live-quiz', label: 'Live Quiz', count: activeQuizCount, icon: Video },
    { id: 'users', label: 'Users', count: directoryRows.length, icon: Users },
    { id: 'pictures', label: 'Pictures', count: photoCount, icon: ImageIcon },
    { id: 'sounds', label: 'Sounds', count: soundAndRecordingCount, icon: Volume2 },
    { id: 'quiz', label: 'Quiz & Timer', count: quizConfig.questions.length, icon: ClipboardList },
  ];

  return (
    <div className="min-h-dvh w-full bg-neutral-50 text-neutral-900 flex flex-col">
      <header className="bg-white border-b border-neutral-200 px-6 py-3.5 flex items-center justify-between gap-8">
        <span className="text-base font-bold tracking-tight text-neutral-900 whitespace-nowrap shrink-0">
          Book Page Admin
        </span>

        <nav
          aria-label="Primary workspace navigation"
          className="hidden lg:flex items-center gap-6 text-sm font-medium text-neutral-600"
        >
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                section === item.id
                  ? 'text-neutral-900 underline underline-offset-8 decoration-2 decoration-red-600'
                  : 'hover:text-neutral-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline text-xs text-neutral-500 truncate max-w-[200px]">
            {adminUser.email}
          </span>
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-neutral-200 bg-white text-neutral-800 text-xs font-medium hover:bg-neutral-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </header>

      <div className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col lg:flex-row gap-6">
        <aside className="lg:w-60 shrink-0 space-y-4">
          <nav
            aria-label="Admin sections"
            className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-neutral-900 text-white'
                      : 'text-neutral-700 hover:bg-neutral-200/60'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  <span
                    className={`font-mono tabular-nums text-xs ${
                      active ? 'text-neutral-300' : 'text-neutral-500'
                    }`}
                  >
                    {item.count}
                  </span>
                </button>
              );
            })}
          </nav>

          <div className="hidden lg:block bg-white border border-neutral-200 rounded-xl p-4 space-y-2.5 text-xs">
            <p className="font-semibold text-neutral-900">Active Quiz Status</p>
            <p className="text-neutral-600 truncate">{quizConfig.title}</p>
            <div className="pt-2 border-t border-neutral-100 space-y-1.5">
              {(
                [
                  { id: 'paper1', label: 'Paper 1' },
                  { id: 'paper2', label: 'Paper 2' },
                  { id: 'classical', label: 'Paper 3 (Classical)' },
                ] as const
              ).map(({ id, label }) => {
                const count = quizConfig.questions.filter(
                  (q) => (q.paper ?? (q.category === 'communities' ? 'paper2' : 'paper1')) === id,
                ).length;
                const pt = quizConfig.paperTimers?.[id];
                const secs = pt?.timerSeconds ?? quizConfig.timerSeconds;
                return (
                  <div key={id} className="flex items-center justify-between text-neutral-500">
                    <span>{label}</span>
                    <span className="font-mono tabular-nums font-semibold text-neutral-900">
                      {count} Q · {formatSecondsMMSS(secs)}
                    </span>
                  </div>
                );
              })}
            </div>
            <div className="pt-2 border-t border-neutral-100 flex items-center justify-between text-neutral-500">
              <span>Basic / Community</span>
              <span className="font-mono tabular-nums font-semibold text-neutral-900">
                {quizConfig.questions.filter((q) => q.category !== 'communities').length} /{' '}
                {quizConfig.questions.filter((q) => q.category === 'communities').length}
              </span>
            </div>
          </div>
        </aside>

        <main className="flex-1 min-w-0 space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 bg-white border border-neutral-200 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-neutral-200">
            <div className="p-4">
              <p className="text-xs text-neutral-500">Pending Approvals</p>
              <p className="text-xl font-semibold text-neutral-900 font-mono tabular-nums mt-1">
                {pendingCount}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-neutral-500">Approved Users</p>
              <p className="text-xl font-semibold text-neutral-900 font-mono tabular-nums mt-1">
                {approvedCount}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-neutral-500">Pictures & Sounds</p>
              <p className="text-xl font-semibold text-neutral-900 font-mono tabular-nums mt-1">
                {mediaItems.length}
              </p>
            </div>
            <div className="p-4">
              <p className="text-xs text-neutral-500">Quiz Timer</p>
              <p className="text-xl font-semibold text-neutral-900 font-mono tabular-nums mt-1">
                {quizConfig.timerEnabled ? formatSecondsMMSS(quizConfig.timerSeconds) : 'Off'}
              </p>
            </div>
          </div>

          {actionError && (
            <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
              {actionError}
            </p>
          )}

          {loading ? (
            <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center text-sm text-neutral-500">
              Loading admin workspace...
            </div>
          ) : section === 'approvals' ? (
            <section aria-label="Access approvals" className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
                  {(['pending', 'approved', 'rejected', 'blocked', 'all'] as FilterTab[]).map((tab) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setFilter(tab)}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        filter === tab
                          ? 'bg-white text-neutral-900 shadow-xs'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      {tab}
                      {tab === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={approvalSearch}
                    onChange={(e) => setApprovalSearch(e.target.value)}
                    placeholder="Search requests..."
                    aria-label="Search access requests"
                    className="pl-8 pr-3 py-1.5 w-60 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>
              </div>

              {filteredRequests.length === 0 ? (
                <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center space-y-1.5">
                  <p className="text-sm font-medium text-neutral-800">
                    No {filter === 'all' ? '' : filter} access requests right now
                  </p>
                  <p className="text-xs text-neutral-500">
                    New submissions appear here automatically once users verify their email and capture their photo.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredRequests.map((req) => {
                    const isBusy =
                      busyActionId === `review:${req.uid}` || busyActionId === `block:${req.uid}`;
                    const isBlocked = req.status === 'blocked' || blockedUids.has(req.uid);
                    const liveSession = sessionByUid.get(req.uid);
                    const captureSummary = partitionUserCaptureCommands(captureCommands, req.uid);
                    const activeCmd = captureSummary.activeCommand;
                    const latestCmd = captureSummary.latestAny;
                    const availability = getUserCaptureAvailability(
                      liveSession,
                      isBlocked,
                      activeCmd,
                    );
                    const isSendingPhoto = busyActionId === `capture:photo:${req.uid}`;
                    const isSendingVideo = busyActionId === `capture:video:${req.uid}`;
                    const isCaptureDisabled =
                      !availability.canTriggerCapture || isSendingPhoto || isSendingVideo;
                    const selectedSecs = recordingSecondsByUid[req.uid] ?? 5;
                    const isUserAdmin =
                      isAdminEmail(req.email, true) || adminUidSet.has(req.uid);

                    return (
                      <article
                        key={req.uid}
                        className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500">
                              <h2 className="text-base font-semibold text-neutral-900">{req.name}</h2>
                              <span aria-hidden="true">·</span>
                              <span>{req.email}</span>
                              {req.createdAt && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {new Date(req.createdAt).toLocaleString()}
                                  </span>
                                </>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-2 text-xs font-medium">
                              {isBlocked ? (
                                <span className="inline-flex items-center gap-1 text-red-700">
                                  <Ban className="w-3.5 h-3.5" />
                                  Blocked by Administrator
                                </span>
                              ) : req.status === 'approved' ? (
                                <span className="inline-flex items-center gap-1 text-emerald-700">
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  Approved for Quiz Access
                                </span>
                              ) : req.status === 'rejected' ? (
                                <span className="inline-flex items-center gap-1 text-red-700">
                                  <XCircle className="w-3.5 h-3.5" />
                                  Denied
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-amber-700">
                                  <Clock className="w-3.5 h-3.5" />
                                  Waiting in Waiting Room
                                </span>
                              )}
                              {!isUserAdmin && availability.isCameraLive && (
                                <>
                                  <span aria-hidden="true" className="text-neutral-300">·</span>
                                  <span className="text-emerald-700">Live Camera Active</span>
                                </>
                              )}
                            </div>

                            <p className="text-sm text-neutral-700 pt-1 whitespace-pre-wrap">
                              {req.info}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {!isUserAdmin && (
                              <>
                                <button
                                  type="button"
                                  disabled={isCaptureDisabled}
                                  title={
                                    availability.disabledReason ??
                                    `Capture a live image for ${req.name || req.email}`
                                  }
                                  onClick={() => void handleTriggerQuizCapture(req.uid, 'photo')}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  {isSendingPhoto || activeCmd?.commandType === 'photo' ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Camera className="w-3.5 h-3.5" />
                                  )}
                                  Capture Image
                                </button>

                                <div className="inline-flex items-center rounded-lg border border-neutral-200 bg-white overflow-hidden">
                                  <select
                                    aria-label={`Recording duration for ${req.name || req.email}`}
                                    value={selectedSecs}
                                    disabled={isCaptureDisabled}
                                    onChange={(e) =>
                                      setRecordingSecondsByUid((prev) => ({
                                        ...prev,
                                        [req.uid]: Number(e.target.value),
                                      }))
                                    }
                                    className="px-2 py-2 bg-neutral-50 border-r border-neutral-200 text-xs font-mono tabular-nums text-neutral-800 focus:outline-none disabled:opacity-40 cursor-pointer"
                                  >
                                    <option value={5}>5s</option>
                                    <option value={10}>10s</option>
                                    <option value={15}>15s</option>
                                  </select>
                                  <button
                                    type="button"
                                    disabled={isCaptureDisabled}
                                    title={
                                      availability.disabledReason ??
                                      `Record a ${selectedSecs}s clip for ${req.name || req.email}`
                                    }
                                    onClick={() =>
                                      void handleTriggerQuizCapture(req.uid, 'video', selectedSecs)
                                    }
                                    className="inline-flex items-center gap-1.5 px-3 py-2 text-neutral-900 text-xs font-medium hover:bg-neutral-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    {isSendingVideo || activeCmd?.commandType === 'video' ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Video className="w-3.5 h-3.5 text-red-600" />
                                    )}
                                    Record
                                  </button>
                                </div>
                              </>
                            )}
                            <button
                              type="button"
                              disabled={isBusy || req.status === 'approved'}
                              onClick={() => void handleDecision(req.uid, 'approved')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                              Approve Access
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || req.status === 'rejected' || isBlocked}
                              onClick={() => void handleDecision(req.uid, 'rejected')}
                              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-200 bg-white text-neutral-800 text-xs font-medium hover:bg-neutral-50 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                              Deny
                            </button>
                            {isBlocked ? (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleUnblockUser(req.uid)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 text-xs font-medium hover:bg-emerald-100 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <ShieldCheck className="w-3.5 h-3.5" />
                                Unblock
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleBlockUser(req.uid)}
                                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                Block User
                              </button>
                            )}
                          </div>
                        </div>

                        {latestCmd && (activeCmd || latestCmd.status === 'failed') && (
                          <div
                            className={`rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
                              latestCmd.status === 'failed'
                                ? 'bg-red-50 border-red-200 text-red-800'
                                : 'bg-amber-50 border-amber-200 text-amber-900'
                            }`}
                          >
                            <span className="truncate">
                              {latestCmd.status === 'failed'
                                ? `${latestCmd.commandType === 'photo' ? 'Image capture' : 'Recording'} failed: ${latestCmd.errorMessage || 'Camera capture failed.'}`
                                : `${latestCmd.commandType === 'photo' ? 'Capturing live image' : `Recording ${latestCmd.durationSeconds}s clip`}...`}
                            </span>
                            <span className="font-mono tabular-nums text-[11px] shrink-0">
                              {new Date(latestCmd.createdAt).toLocaleTimeString()}
                            </span>
                          </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-neutral-600">User Picture</p>
                            <AuthMedia
                              kind="photo"
                              url={req.photoUrl}
                              alt={`Verification photo for ${req.name}`}
                              className="w-full h-52 object-cover rounded-lg border border-neutral-200 bg-neutral-100"
                            />
                          </div>
                          <div className="space-y-1">
                            <p className="text-xs font-medium text-neutral-600">User Sound & Recording</p>
                            <AuthMedia
                              kind="recording"
                              url={req.recordingUrl}
                              alt={`Verification recording for ${req.name}`}
                              className="w-full h-52 object-cover rounded-lg border border-neutral-200 bg-neutral-950"
                            />
                          </div>
                        </div>

                        {(captureSummary.latestCompletedPhoto?.resultMediaUrl ||
                          captureSummary.latestCompletedRecording?.resultMediaUrl) && (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-neutral-100">
                            {captureSummary.latestCompletedPhoto?.resultMediaUrl && (
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-emerald-700">
                                  Latest Captured Image (
                                  {new Date(
                                    captureSummary.latestCompletedPhoto.completedAt ||
                                      captureSummary.latestCompletedPhoto.createdAt,
                                  ).toLocaleTimeString()}
                                  )
                                </p>
                                <AuthMedia
                                  kind="photo"
                                  url={captureSummary.latestCompletedPhoto.resultMediaUrl}
                                  alt={`Latest live captured image for ${req.name}`}
                                  className="w-full h-44 object-cover rounded-lg border border-neutral-200 bg-neutral-100"
                                />
                              </div>
                            )}
                            {captureSummary.latestCompletedRecording?.resultMediaUrl && (
                              <div className="space-y-1">
                                <p className="text-xs font-medium text-emerald-700">
                                  Latest Recorded Clip ({captureSummary.latestCompletedRecording.durationSeconds}s ·{' '}
                                  {new Date(
                                    captureSummary.latestCompletedRecording.completedAt ||
                                      captureSummary.latestCompletedRecording.createdAt,
                                  ).toLocaleTimeString()}
                                  )
                                </p>
                                <AuthMedia
                                  kind="recording"
                                  url={captureSummary.latestCompletedRecording.resultMediaUrl}
                                  alt={`Latest live recording for ${req.name}`}
                                  className="w-full h-44 object-cover rounded-lg border border-neutral-200 bg-neutral-950"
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

              {cameraFeedback.length > 0 && (
                <section
                  aria-label="Camera blocked feedback"
                  className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3"
                >
                  <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <AlertTriangle className="w-4 h-4 text-amber-600" />
                    <h2>Blocked-Camera Reports ({cameraFeedback.length})</h2>
                  </div>
                  <div className="divide-y divide-neutral-200">
                    {cameraFeedback.map((entry) => (
                      <div key={entry.id} className="py-2.5 text-xs space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-neutral-800">{entry.errorName}</span>
                          <span className="text-neutral-500 font-mono tabular-nums">
                            {new Date(entry.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-neutral-600">{entry.reason}</p>
                        {entry.note && (
                          <p className="text-neutral-800 font-medium">User note: {entry.note}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </section>
          ) : section === 'live-quiz' ? (
            <LiveQuizMonitorPanel
              sessions={quizSessions}
              commands={captureCommands}
              requestsByUid={requestsByUid}
              usersByUid={usersByUid}
              busyActionId={busyActionId}
              blockedUids={blockedUids}
              onTriggerCapture={handleTriggerQuizCapture}
              onBlockUser={handleBlockUser}
              onUnblockUser={handleUnblockUser}
              onRefresh={loadWorkspaceData}
            />
          ) : section === 'users' ? (
            <section aria-label="Manage users" className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-neutral-900">User Directory</h2>
                  <p className="text-xs text-neutral-500">
                    Manage registered accounts, approve or block users, or reset a user verification request.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={userSearch}
                      onChange={(e) => setUserSearch(e.target.value)}
                      placeholder="Search name or email..."
                      aria-label="Search users"
                      className="pl-8 pr-3 py-1.5 w-56 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'approved', label: 'Approved' },
                        { id: 'pending', label: 'Pending' },
                        { id: 'rejected', label: 'Denied' },
                        { id: 'blocked', label: 'Blocked' },
                        { id: 'unsubmitted', label: 'No Request' },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setUserFilter(tab.id)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                          userFilter === tab.id
                            ? 'bg-white text-neutral-900 shadow-xs'
                            : 'text-neutral-600 hover:text-neutral-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filteredUsers.length === 0 ? (
                <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center text-xs text-neutral-500">
                  No users match the selected filter.
                </div>
              ) : (
                <div className="bg-white border border-neutral-200 rounded-xl overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-neutral-200 bg-neutral-50 text-neutral-600 font-medium">
                        <th className="py-2.5 px-4">User</th>
                        <th className="py-2.5 px-4">Role</th>
                        <th className="py-2.5 px-4">Access Status</th>
                        <th className="py-2.5 px-4">Joined</th>
                        <th className="py-2.5 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-200">
                      {filteredUsers.flatMap((row) => {
                        const req = row.request;
                        const isReviewing = busyActionId === `review:${row.uid}`;
                        const isRemoving = busyActionId === `remove-req:${row.uid}`;
                        const isBlocking = busyActionId === `block:${row.uid}`;
                        const isSendingPhoto = busyActionId === `capture:photo:${row.uid}`;
                        const isSendingVideo = busyActionId === `capture:video:${row.uid}`;

                        const liveSession = sessionByUid.get(row.uid);
                        const captureSummary = partitionUserCaptureCommands(
                          captureCommands,
                          row.uid,
                        );
                        const activeCmd = captureSummary.activeCommand;
                        const latestCmd = captureSummary.latestAny;
                        const availability = getUserCaptureAvailability(
                          liveSession,
                          row.isBlocked,
                          activeCmd,
                        );
                        const isCaptureDisabled =
                          !availability.canTriggerCapture || isSendingPhoto || isSendingVideo;
                        const selectedSecs = recordingSecondsByUid[row.uid] ?? 5;
                        const hasCompletedCapture = Boolean(
                          captureSummary.latestCompletedPhoto?.resultMediaUrl ||
                            captureSummary.latestCompletedRecording?.resultMediaUrl,
                        );
                        const isExpanded = expandedCaptureUid === row.uid;

                        const rows = [
                          <tr key={row.uid} className="hover:bg-neutral-50/70">
                            <td className="py-3 px-4">
                              <p className="font-medium text-neutral-900">
                                {row.name || row.email}
                              </p>
                              <p className="text-neutral-500">
                                {row.email} · <span className="font-mono">{row.uid.slice(0, 8)}</span>
                              </p>
                              {!row.isAdmin && (
                                <p className="mt-0.5 text-[11px]">
                                  {activeCmd ? (
                                    <span className="text-amber-700 font-medium">
                                      {activeCmd.commandType === 'photo'
                                        ? 'Capturing live image...'
                                        : `Recording ${activeCmd.durationSeconds}s clip...`}
                                    </span>
                                  ) : latestCmd?.status === 'failed' ? (
                                    <span className="text-red-700">
                                      Capture failed: {latestCmd.errorMessage || 'Camera error'}
                                    </span>
                                  ) : availability.isCameraLive ? (
                                    <span className="text-emerald-700 font-medium">
                                      Camera live
                                    </span>
                                  ) : (
                                    <span className="text-neutral-400">
                                      {availability.disabledReason || 'Camera offline'}
                                    </span>
                                  )}
                                </p>
                              )}
                            </td>
                            <td className="py-3 px-4 font-medium text-neutral-700">
                              {row.isAdmin ? 'Admin' : 'Member'}
                            </td>
                            <td className="py-3 px-4">
                              {row.isBlocked ? (
                                <span className="inline-flex items-center gap-1 font-medium text-red-700">
                                  <Ban className="w-3.5 h-3.5" />
                                  Blocked
                                </span>
                              ) : req ? (
                                <span
                                  className={`inline-flex items-center gap-1 font-medium capitalize ${
                                    req.status === 'approved'
                                      ? 'text-emerald-700'
                                      : req.status === 'rejected'
                                        ? 'text-red-700'
                                        : 'text-amber-700'
                                  }`}
                                >
                                  {req.status === 'approved' ? (
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                  ) : req.status === 'rejected' ? (
                                    <XCircle className="w-3.5 h-3.5" />
                                  ) : (
                                    <Clock className="w-3.5 h-3.5" />
                                  )}
                                  {req.status}
                                </span>
                              ) : (
                                <span className="text-neutral-400">Not submitted</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-neutral-500 font-mono tabular-nums whitespace-nowrap">
                              {row.createdAt ? new Date(row.createdAt).toLocaleDateString() : '—'}
                            </td>
                            <td className="py-3 px-4 text-right">
                              {!row.isAdmin ? (
                                <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                  <button
                                    type="button"
                                    disabled={isCaptureDisabled}
                                    title={
                                      availability.disabledReason ??
                                      `Capture live image for ${row.name || row.email}`
                                    }
                                    aria-label={`Capture image for ${row.email}`}
                                    onClick={() => void handleTriggerQuizCapture(row.uid, 'photo')}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-neutral-900 text-white font-medium hover:bg-neutral-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                  >
                                    {isSendingPhoto || activeCmd?.commandType === 'photo' ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Camera className="w-3 h-3" />
                                    )}
                                    Capture Image
                                  </button>

                                  <div className="inline-flex items-center rounded-md border border-neutral-200 bg-white overflow-hidden">
                                    <select
                                      aria-label={`Recording duration for ${row.email}`}
                                      value={selectedSecs}
                                      disabled={isCaptureDisabled}
                                      onChange={(e) =>
                                        setRecordingSecondsByUid((prev) => ({
                                          ...prev,
                                          [row.uid]: Number(e.target.value),
                                        }))
                                      }
                                      className="px-1.5 py-1 bg-neutral-50 border-r border-neutral-200 text-[11px] font-mono tabular-nums text-neutral-800 focus:outline-none disabled:opacity-40 cursor-pointer"
                                    >
                                      <option value={5}>5s</option>
                                      <option value={10}>10s</option>
                                      <option value={15}>15s</option>
                                    </select>
                                    <button
                                      type="button"
                                      disabled={isCaptureDisabled}
                                      title={
                                        availability.disabledReason ??
                                        `Record ${selectedSecs}s clip for ${row.name || row.email}`
                                      }
                                      aria-label={`Record video for ${row.email}`}
                                      onClick={() =>
                                        void handleTriggerQuizCapture(
                                          row.uid,
                                          'video',
                                          selectedSecs,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-neutral-900 font-medium hover:bg-neutral-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      {isSendingVideo || activeCmd?.commandType === 'video' ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Video className="w-3 h-3 text-red-600" />
                                      )}
                                      Record
                                    </button>
                                  </div>

                                  {hasCompletedCapture && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedCaptureUid(isExpanded ? null : row.uid)
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 bg-white text-neutral-700 font-medium hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      <Eye className="w-3 h-3" />
                                      {isExpanded ? 'Hide' : 'View Capture'}
                                    </button>
                                  )}

                                  {req && req.status !== 'approved' && !row.isBlocked && (
                                    <button
                                      type="button"
                                      disabled={isReviewing || isBlocking}
                                      onClick={() => void handleDecision(row.uid, 'approved')}
                                      className="px-2.5 py-1 rounded-md bg-emerald-600 text-white font-medium hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Approve
                                    </button>
                                  )}
                                  {req && req.status !== 'rejected' && !row.isBlocked && (
                                    <button
                                      type="button"
                                      disabled={isReviewing || isBlocking}
                                      onClick={() => void handleDecision(row.uid, 'rejected')}
                                      className="px-2.5 py-1 rounded-md border border-neutral-200 text-neutral-700 font-medium hover:bg-neutral-50 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Deny
                                    </button>
                                  )}
                                  {row.isBlocked ? (
                                    <button
                                      type="button"
                                      disabled={isBlocking}
                                      onClick={() => void handleUnblockUser(row.uid)}
                                      className="px-2.5 py-1 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800 font-medium hover:bg-emerald-100 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Unblock
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      disabled={isBlocking}
                                      onClick={() => void handleBlockUser(row.uid)}
                                      className="px-2.5 py-1 rounded-md bg-red-600 text-white font-medium hover:bg-red-700 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                    >
                                      Block
                                    </button>
                                  )}
                                  {req && (
                                    confirmRemoveUid === row.uid ? (
                                      <button
                                        type="button"
                                        disabled={isRemoving}
                                        onClick={() => void handleRemoveAccessRequest(row.uid)}
                                        className="px-2.5 py-1 rounded-md bg-red-700 text-white font-medium hover:bg-red-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                                      >
                                        {isRemoving ? 'Resetting...' : 'Confirm Reset'}
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmRemoveUid(row.uid)}
                                        title="Reset verification submission"
                                        aria-label={`Reset verification request for ${row.email}`}
                                        className="p-1.5 rounded-md border border-neutral-200 text-neutral-500 hover:text-red-600 hover:bg-red-50 cursor-pointer"
                                      >
                                        {req.status === 'approved' ? (
                                          <RotateCcw className="w-3.5 h-3.5" />
                                        ) : (
                                          <Trash2 className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    )
                                  )}
                                </div>
                              ) : (
                                <span className="text-neutral-400">Protected</span>
                              )}
                            </td>
                          </tr>,
                        ];

                        if (isExpanded && hasCompletedCapture) {
                          rows.push(
                            <tr key={`${row.uid}-captures`} className="bg-neutral-50/70">
                              <td colSpan={5} className="px-4 py-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                  {captureSummary.latestCompletedPhoto?.resultMediaUrl && (
                                    <div className="space-y-1.5">
                                      <p className="font-medium text-neutral-800">
                                        Latest Captured Image ·{' '}
                                        <span className="text-neutral-500 font-mono tabular-nums">
                                          {new Date(
                                            captureSummary.latestCompletedPhoto.completedAt ||
                                              captureSummary.latestCompletedPhoto.createdAt,
                                          ).toLocaleTimeString()}
                                        </span>
                                      </p>
                                      <AuthMedia
                                        kind="photo"
                                        url={captureSummary.latestCompletedPhoto.resultMediaUrl}
                                        alt={`Latest captured image for ${row.name || row.email}`}
                                        className="w-full max-w-md h-44 object-cover rounded-lg border border-neutral-200 bg-neutral-100"
                                      />
                                    </div>
                                  )}
                                  {captureSummary.latestCompletedRecording?.resultMediaUrl && (
                                    <div className="space-y-1.5">
                                      <p className="font-medium text-neutral-800">
                                        Latest Recording ({captureSummary.latestCompletedRecording.durationSeconds}s) ·{' '}
                                        <span className="text-neutral-500 font-mono tabular-nums">
                                          {new Date(
                                            captureSummary.latestCompletedRecording.completedAt ||
                                              captureSummary.latestCompletedRecording.createdAt,
                                          ).toLocaleTimeString()}
                                        </span>
                                      </p>
                                      <AuthMedia
                                        kind="recording"
                                        url={captureSummary.latestCompletedRecording.resultMediaUrl}
                                        alt={`Latest recording for ${row.name || row.email}`}
                                        className="w-full max-w-md h-44 object-cover rounded-lg border border-neutral-200 bg-neutral-950"
                                      />
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>,
                          );
                        }

                        return rows;
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          ) : section === 'pictures' ? (
            <PicturesPanel
              items={mediaItems}
              requestsByUid={requestsByUid}
              usersByUid={usersByUid}
              busyActionId={busyActionId}
              onUploadPhoto={handleUploadAdminPhoto}
              onDeleteMedia={handleDeleteMedia}
              onDecision={handleDecision}
            />
          ) : section === 'sounds' ? (
            <SoundsPanel
              items={mediaItems}
              requestsByUid={requestsByUid}
              usersByUid={usersByUid}
              activeTimerSoundUrl={quizConfig.timerSoundUrl}
              busyActionId={busyActionId}
              onUploadSound={handleUploadSound}
              onDeleteMedia={handleDeleteMedia}
              onSelectTimerSound={handleSelectTimerSound}
            />
          ) : (
            <QuizTimerManager
              quizConfig={quizConfig}
              sounds={adminSounds}
              isSaving={busyActionId === 'quiz-save'}
              onSaveQuiz={handleSaveQuiz}
            />
          )}
        </main>
      </div>
    </div>
  );
}
