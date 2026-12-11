import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  HelpCircle,
  Loader2,
  LogOut,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Users,
  Video,
  XCircle,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import {
  checkUserBlockedStatus,
  fetchMyPendingQuizCaptureCommands,
  fetchProtectedMediaObjectUrl,
  fetchQuizConfig,
  updateQuizCaptureCommandStatus,
  uploadMedia,
  upsertMyQuizSession,
  type QuizCaptureCommand,
} from '../services/accessService';
import {
  computeDeadlineMs,
  computeRemainingSecondsFromDeadline,
  DEFAULT_QUIZ_CONFIG,
  formatSecondsMMSS,
  getEffectivePaperTimer,
  type QuizConfig,
} from '../utils/quizConfig';
import {
  computeQuizSummary,
  getCategoryStudyGuide,
  getQuestionsForTopic,
  getSelectableQuizTracks,
  isAnswerCorrect,
} from '../utils/quizEngine';

interface BasicsCommunitiesQuizProps {
  uid: string;
  userName: string;
  userEmail: string;
  onBlocked: (reason: string | null) => void;
  onSignOut: () => void;
}

interface StoredBestScore {
  bestPercentage: number;
  lastPercentage: number;
  attempts: number;
}

interface PersistedAttemptState {
  topic: string;
  configUpdatedAt: string;
  startedAtMs: number;
  deadlineMs: number;
  questionDeadlineMs: number;
  currentIndex: number;
  answers: Record<string, number>;
  isCompleted: boolean;
  timedOut: boolean;
}

function getStatsStorageKey(uid: string): string {
  return `bookpage_quiz_stats_${uid}`;
}

function getAttemptStorageKey(uid: string, topicKey?: string | null): string {
  return topicKey ? `bookpage_quiz_attempt_${uid}_${topicKey}` : `bookpage_quiz_attempt_${uid}`;
}

function playFallbackChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.35);
    gain.gain.setValueAtTime(0.12, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.42);
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 600);
  } catch {
    // Ignore browser autoplay restrictions
  }
}

export function BasicsCommunitiesQuiz({
  uid,
  userName,
  userEmail,
  onBlocked,
  onSignOut,
}: BasicsCommunitiesQuizProps) {
  const [quizConfig, setQuizConfig] = useState<QuizConfig>(DEFAULT_QUIZ_CONFIG);
  const [loadingQuiz, setLoadingQuiz] = useState(true);

  const [hasStarted, setHasStarted] = useState(false);
  const [topic, setTopic] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [showHint, setShowHint] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<'all' | 'missed'>('all');
  const [isCompleted, setIsCompleted] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [stats, setStats] = useState<StoredBestScore | null>(null);

  const [startedAtMs, setStartedAtMs] = useState<number>(0);
  const [deadlineMs, setDeadlineMs] = useState<number>(0);
  const [questionDeadlineMs, setQuestionDeadlineMs] = useState<number>(0);
  const [secondsLeft, setSecondsLeft] = useState<number>(DEFAULT_QUIZ_CONFIG.timerSeconds);

  // Live Quiz Camera Proctoring State
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);
  const [isAdminRecordingClip, setIsAdminRecordingClip] = useState(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const soundObjectUrlRef = useRef<string | null>(null);
  const timeoutHandledRef = useRef(false);
  const processingCommandsRef = useRef<Set<string>>(new Set());
  const attemptRestoredRef = useRef(false);

  const tracks = useMemo(
    () => getSelectableQuizTracks(quizConfig.questions),
    [quizConfig.questions],
  );

  const selectedTrack = useMemo(
    () => tracks.find((item) => item.id === topic) ?? null,
    [tracks, topic],
  );

  const effectiveTimer = useMemo(
    () => getEffectivePaperTimer(quizConfig, topic ?? 'basics'),
    [quizConfig, topic],
  );

  const questions = useMemo(
    () => (topic ? getQuestionsForTopic(quizConfig.questions, topic) : []),
    [quizConfig.questions, topic],
  );

  const currentQuestion = questions[currentIndex];
  const selectedAnswer = currentQuestion ? answers[currentQuestion.id] : undefined;
  const hasAnsweredCurrent = selectedAnswer !== undefined;
  const summary = useMemo(
    () => computeQuizSummary(questions, answers),
    [questions, answers],
  );

  const stopCameraStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  const startQuizCamera = useCallback(async () => {
    if (streamRef.current) {
      const hasLiveTrack = streamRef.current
        .getVideoTracks()
        .some((t) => t.readyState === 'live');
      if (hasLiveTrack) {
        setCameraReady(true);
        setCameraError(null);
        return true;
      }
    }

    setCameraStarting(true);
    setCameraError(null);

    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error('Camera access is unavailable in this browser context.');
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      } catch (primaryErr) {
        const errName = primaryErr instanceof DOMException ? primaryErr.name : '';
        if (
          errName === 'NotFoundError' ||
          errName === 'DevicesNotFoundError' ||
          errName === 'OverconstrainedError' ||
          errName === 'SecurityError'
        ) {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw primaryErr;
        }
      }

      streamRef.current = stream;
      setCameraReady(true);
      return true;
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : '';
      let msg =
        err instanceof Error && err.message
          ? err.message
          : 'Camera permission is required for proctored quiz verification.';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        msg = 'Camera permission was blocked. Allow camera access in your browser to continue.';
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        msg = 'No camera device detected. Connect a camera to take the monitored quiz.';
      }
      setCameraError(msg);
      setCameraReady(false);
      return false;
    } finally {
      setCameraStarting(false);
    }
  }, []);

  useEffect(() => {
    void startQuizCamera();
    return () => {
      stopCameraStream();
    };
  }, [startQuizCamera, stopCameraStream]);

  useEffect(() => {
    if (!cameraReady || !videoRef.current || !streamRef.current) {
      return;
    }
    const videoEl = videoRef.current;
    videoEl.srcObject = streamRef.current;
    void videoEl.play().catch(() => {});
  }, [cameraReady, hasStarted, isCompleted]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(getStatsStorageKey(uid));
      if (raw) {
        setStats(JSON.parse(raw) as StoredBestScore);
      }
    } catch {
      // Ignore storage errors
    }
  }, [uid]);

  useEffect(() => {
    let active = true;
    void fetchQuizConfig()
      .then((loaded) => {
        if (!active) return;
        setQuizConfig(loaded);

        if (!attemptRestoredRef.current) {
          attemptRestoredRef.current = true;
          try {
            const rawAttempt =
              localStorage.getItem(getAttemptStorageKey(uid)) ||
              localStorage.getItem(getAttemptStorageKey(uid, 'basics')) ||
              localStorage.getItem(getAttemptStorageKey(uid, 'communities'));
            if (rawAttempt) {
              const saved = JSON.parse(rawAttempt) as PersistedAttemptState;
              if (
                saved &&
                saved.configUpdatedAt === loaded.updatedAt &&
                !saved.isCompleted &&
                saved.startedAtMs > 0 &&
                saved.topic &&
                saved.topic !== 'all' &&
                getQuestionsForTopic(loaded.questions, saved.topic).length > 0
              ) {
                const paperTimer = getEffectivePaperTimer(loaded, saved.topic);
                setTopic(saved.topic);
                setAnswers(saved.answers || {});
                setCurrentIndex(saved.currentIndex || 0);
                setStartedAtMs(saved.startedAtMs);
                setDeadlineMs(saved.deadlineMs);
                setQuestionDeadlineMs(saved.questionDeadlineMs || saved.deadlineMs);
                setHasStarted(true);
                const activeTargetDeadline =
                  paperTimer.timerMode === 'per_question'
                    ? saved.questionDeadlineMs || saved.deadlineMs
                    : saved.deadlineMs;
                setSecondsLeft(
                  paperTimer.timerEnabled
                    ? computeRemainingSecondsFromDeadline(activeTargetDeadline)
                    : paperTimer.timerSeconds,
                );
                return;
              }
            }
          } catch {
            // Ignore malformed local attempt state
          }
          setSecondsLeft(getEffectivePaperTimer(loaded, 'basics').timerSeconds);
        }
      })
      .catch(() => {
        // Keep default quiz config fallback
      })
      .finally(() => {
        if (active) {
          setLoadingQuiz(false);
        }
      });

    return () => {
      active = false;
    };
  }, [uid]);

  useEffect(() => {
    let active = true;
    const soundUrl = quizConfig.timerSoundUrl;
    if (!soundUrl) {
      if (soundObjectUrlRef.current) {
        URL.revokeObjectURL(soundObjectUrlRef.current);
        soundObjectUrlRef.current = null;
      }
      return;
    }

    void fetchProtectedMediaObjectUrl(soundUrl)
      .then((blobUrl) => {
        if (!active) {
          URL.revokeObjectURL(blobUrl);
          return;
        }
        if (soundObjectUrlRef.current) {
          URL.revokeObjectURL(soundObjectUrlRef.current);
        }
        soundObjectUrlRef.current = blobUrl;
      })
      .catch(() => {
        // Fallback chime will play
      });

    return () => {
      active = false;
      if (soundObjectUrlRef.current) {
        URL.revokeObjectURL(soundObjectUrlRef.current);
        soundObjectUrlRef.current = null;
      }
    };
  }, [quizConfig.timerSoundUrl]);

  const playTimerAlertSound = useCallback(() => {
    const preloaded = soundObjectUrlRef.current;
    if (preloaded) {
      const audio = new Audio(preloaded);
      void audio.play().catch(() => {
        playFallbackChime();
      });
      return;
    }
    playFallbackChime();
  }, []);

  const persistAttemptState = useCallback(
    (patch: Partial<PersistedAttemptState>) => {
      if (!hasStarted && !patch.startedAtMs) return;
      const activeTopic = patch.topic ?? topic;
      if (!activeTopic) return;
      const next: PersistedAttemptState = {
        topic: activeTopic,
        configUpdatedAt: quizConfig.updatedAt,
        startedAtMs,
        deadlineMs,
        questionDeadlineMs,
        currentIndex,
        answers,
        isCompleted,
        timedOut,
        ...patch,
      };
      try {
        localStorage.setItem(getAttemptStorageKey(uid), JSON.stringify(next));
        localStorage.setItem(getAttemptStorageKey(uid, activeTopic), JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
    },
    [
      hasStarted,
      topic,
      quizConfig.updatedAt,
      startedAtMs,
      deadlineMs,
      questionDeadlineMs,
      currentIndex,
      answers,
      isCompleted,
      timedOut,
      uid,
    ],
  );

  const finishQuiz = useCallback(
    (wasTimedOut = false) => {
      setIsCompleted(true);
      setTimedOut(wasTimedOut);
      setShowHint(false);
      try {
        localStorage.removeItem(getAttemptStorageKey(uid));
        if (topic) {
          localStorage.removeItem(getAttemptStorageKey(uid, topic));
        }
      } catch {
        // Ignore storage error
      }
      setStats((prevStats) => {
        const nextStats: StoredBestScore = {
          bestPercentage: Math.max(prevStats?.bestPercentage ?? 0, summary.percentage),
          lastPercentage: summary.percentage,
          attempts: (prevStats?.attempts ?? 0) + 1,
        };
        try {
          localStorage.setItem(getStatsStorageKey(uid), JSON.stringify(nextStats));
        } catch {
          // Ignore storage error
        }
        return nextStats;
      });
      void upsertMyQuizSession({
        uid,
        userName,
        userEmail,
        cameraReady,
        status: wasTimedOut ? 'timed_out' : 'completed',
        currentQuestionIndex: currentIndex,
        totalQuestions: questions.length,
        timerSecondsRemaining: wasTimedOut ? 0 : secondsLeft,
      });
    },
    [
      uid,
      userName,
      userEmail,
      cameraReady,
      currentIndex,
      questions.length,
      secondsLeft,
      summary.percentage,
      topic,
    ],
  );

  // Strict deadline-based timer enforcement (cannot be reset by page refresh)
  useEffect(() => {
    if (!hasStarted || !effectiveTimer.timerEnabled || loadingQuiz || isCompleted || questions.length === 0) {
      return;
    }

    const activeDeadline =
      effectiveTimer.timerMode === 'per_question' ? questionDeadlineMs : deadlineMs;
    if (!activeDeadline) return;

    const evaluateClock = () => {
      const remaining = computeRemainingSecondsFromDeadline(activeDeadline, Date.now());
      setSecondsLeft(remaining);
      if (remaining <= 0 && !timeoutHandledRef.current) {
        timeoutHandledRef.current = true;
        playTimerAlertSound();

        if (effectiveTimer.timerMode === 'per_question' && currentIndex + 1 < questions.length) {
          const nextIdx = currentIndex + 1;
          const nextDeadline = computeDeadlineMs(Date.now(), effectiveTimer.timerSeconds);
          setCurrentIndex(nextIdx);
          setShowHint(false);
          setQuestionDeadlineMs(nextDeadline);
          setSecondsLeft(effectiveTimer.timerSeconds);
          timeoutHandledRef.current = false;
          persistAttemptState({
            currentIndex: nextIdx,
            questionDeadlineMs: nextDeadline,
          });
        } else {
          finishQuiz(true);
        }
      }
    };

    evaluateClock();
    const interval = window.setInterval(evaluateClock, 250);
    return () => {
      window.clearInterval(interval);
    };
  }, [
    hasStarted,
    effectiveTimer.timerEnabled,
    effectiveTimer.timerMode,
    effectiveTimer.timerSeconds,
    loadingQuiz,
    isCompleted,
    questions.length,
    deadlineMs,
    questionDeadlineMs,
    currentIndex,
    playTimerAlertSound,
    finishQuiz,
    persistAttemptState,
  ]);

  // Execute remote admin picture or video capture commands anytime during the quiz
  const executeCaptureCommand = useCallback(
    async (cmd: QuizCaptureCommand) => {
      if (processingCommandsRef.current.has(cmd.id)) return;
      processingCommandsRef.current.add(cmd.id);

      try {
        await updateQuizCaptureCommandStatus(cmd.id, { status: 'capturing' });

        const hasLiveVideo = Boolean(
          streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live'),
        );
        if (!streamRef.current || !hasLiveVideo) {
          streamRef.current = null;
          const ok = await startQuizCamera();
          if (!ok || !streamRef.current) {
            throw new Error('User camera stream is unavailable.');
          }
        }

        const stream = streamRef.current;

        if (cmd.commandType === 'photo') {
          const videoEl = videoRef.current;
          if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
            throw new Error('Camera preview frame is not ready yet.');
          }
          const canvas = document.createElement('canvas');
          canvas.width = videoEl.videoWidth;
          canvas.height = videoEl.videoHeight;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas capture context unavailable.');
          ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

          const blob = await new Promise<Blob | null>((resolve) => {
            canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.88);
          });
          if (!blob || blob.size === 0) {
            throw new Error('Captured photo frame was empty.');
          }

          const url = await uploadMedia('photo', blob, 'quiz-proctor');
          await updateQuizCaptureCommandStatus(cmd.id, {
            status: 'completed',
            resultMediaUrl: url,
          });
          setCaptureNotice('Administrator captured a live verification photo.');
          window.setTimeout(() => setCaptureNotice(null), 5000);
          return;
        }

        // Video capture command
        if (typeof MediaRecorder === 'undefined') {
          throw new Error('MediaRecorder is unsupported in this browser.');
        }

        setIsAdminRecordingClip(true);
        const clipSecs = Math.max(2, Math.min(15, cmd.durationSeconds || 5));
        setCaptureNotice(`Administrator requested a live ${clipSecs}s recording — capturing now...`);
        const hasAudio = stream.getAudioTracks().length > 0;
        const mimeTypes = hasAudio
          ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
          : ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
        const chosenMime = mimeTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';
        const recorder = chosenMime
          ? new MediaRecorder(stream, {
              mimeType: chosenMime,
              videoBitsPerSecond: 300000,
              audioBitsPerSecond: 64000,
            })
          : new MediaRecorder(stream, { videoBitsPerSecond: 300000 });

        const chunks: Blob[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const clipBlob = await new Promise<Blob>((resolve, reject) => {
          recorder.onerror = () => reject(new Error('Video recording failed.'));
          recorder.onstop = () => {
            const type = (recorder.mimeType || 'video/webm').split(';')[0];
            const finalBlob = new Blob(chunks, { type });
            if (finalBlob.size === 0) {
              reject(new Error('Recorded video clip was empty.'));
            } else {
              resolve(finalBlob);
            }
          };
          recorder.start(250);
          const ms = Math.max(2000, Math.min(15000, (cmd.durationSeconds || 5) * 1000));
          window.setTimeout(() => {
            try {
              if (recorder.state !== 'inactive') {
                if (typeof recorder.requestData === 'function') recorder.requestData();
                recorder.stop();
              }
            } catch {
              // Ignore stop error
            }
          }, ms);
        });

        const url = await uploadMedia('recording', clipBlob, 'quiz-proctor');
        await updateQuizCaptureCommandStatus(cmd.id, {
          status: 'completed',
          resultMediaUrl: url,
        });
        setCaptureNotice('Administrator received your live verification recording.');
        window.setTimeout(() => setCaptureNotice(null), 5000);
      } catch (err) {
        setCaptureNotice(null);
        await updateQuizCaptureCommandStatus(cmd.id, {
          status: 'failed',
          errorMessage: err instanceof Error ? err.message : 'Camera capture failed.',
        });
      } finally {
        setIsAdminRecordingClip(false);
        processingCommandsRef.current.delete(cmd.id);
      }
    },
    [startQuizCamera],
  );

  // Presence heartbeat, block enforcement, and remote camera command polling + Realtime
  useEffect(() => {
    let active = true;

    const syncSessionAndCommands = async () => {
      try {
        const blockStatus = await checkUserBlockedStatus(uid);
        if (!active) return;
        if (blockStatus.blocked) {
          stopCameraStream();
          onBlocked(blockStatus.reason);
          return;
        }

        const sessionStatus = isCompleted
          ? timedOut
            ? 'timed_out'
            : 'completed'
          : 'in_progress';

        await upsertMyQuizSession({
          uid,
          userName,
          userEmail,
          cameraReady,
          status: sessionStatus,
          currentQuestionIndex: currentIndex,
          totalQuestions: questions.length,
          timerSecondsRemaining: effectiveTimer.timerEnabled ? secondsLeft : null,
        });

        if (cameraReady) {
          const pendingCmds = await fetchMyPendingQuizCaptureCommands(uid);
          for (const cmd of pendingCmds) {
            if (!active) break;
            void executeCaptureCommand(cmd);
          }
        }
      } catch {
        // Non-fatal sync tick
      }
    };

    void syncSessionAndCommands();
    const timer = window.setInterval(() => {
      void syncSessionAndCommands();
    }, 3000);

    let channel: ReturnType<NonNullable<typeof supabase>['channel']> | null = null;
    if (supabase) {
      channel = supabase
        .channel(`quiz-monitor-${uid}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'quiz_capture_commands',
            filter: `target_uid=eq.${uid}`,
          },
          (payload) => {
            const row = payload.new as {
              id?: string;
              target_uid?: string;
              command_type?: 'photo' | 'video';
              duration_seconds?: number;
              status?: 'pending' | 'capturing' | 'completed' | 'failed';
              requested_by?: string;
              created_at?: string;
            };
            if (row?.id && row.status === 'pending' && row.command_type) {
              void executeCaptureCommand({
                id: row.id,
                targetUid: row.target_uid || uid,
                commandType: row.command_type,
                durationSeconds: row.duration_seconds ?? 5,
                status: 'pending',
                requestedBy: row.requested_by || '',
                resultMediaUrl: null,
                errorMessage: null,
                createdAt: row.created_at || new Date().toISOString(),
                completedAt: null,
              });
            }
          },
        )
        .on(
          'postgres_changes',
          {
            event: 'UPDATE',
            schema: 'public',
            table: 'users',
            filter: `uid=eq.${uid}`,
          },
          () => {
            void checkUserBlockedStatus(uid).then((b) => {
              if (b.blocked && active) {
                stopCameraStream();
                onBlocked(b.reason);
              }
            });
          },
        )
        .subscribe();
    }

    return () => {
      active = false;
      window.clearInterval(timer);
      if (channel && supabase) {
        void supabase.removeChannel(channel);
      }
    };
  }, [
    uid,
    userName,
    userEmail,
    cameraReady,
    currentIndex,
    questions.length,
    isCompleted,
    timedOut,
    effectiveTimer.timerEnabled,
    secondsLeft,
    executeCaptureCommand,
    onBlocked,
    stopCameraStream,
  ]);

  const handleStartQuiz = async () => {
    if (!topic || questions.length === 0) return;
    const camOk = cameraReady ? true : await startQuizCamera();
    if (!camOk) return;

    // Enforce existing paper timer deadline if user previously started this paper under the active config
    try {
      const existingRaw = localStorage.getItem(getAttemptStorageKey(uid, topic));
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as PersistedAttemptState;
        if (
          existing &&
          existing.topic === topic &&
          existing.configUpdatedAt === quizConfig.updatedAt &&
          !existing.isCompleted &&
          existing.startedAtMs > 0
        ) {
          const targetDeadline =
            effectiveTimer.timerMode === 'per_question'
              ? existing.questionDeadlineMs || existing.deadlineMs
              : existing.deadlineMs;
          const remaining = effectiveTimer.timerEnabled
            ? computeRemainingSecondsFromDeadline(targetDeadline)
            : effectiveTimer.timerSeconds;

          timeoutHandledRef.current = false;
          setCurrentIndex(Math.min(existing.currentIndex || 0, Math.max(0, questions.length - 1)));
          setAnswers(existing.answers || {});
          setIsCompleted(false);
          setTimedOut(false);
          setShowHint(false);
          setStartedAtMs(existing.startedAtMs);
          setDeadlineMs(existing.deadlineMs);
          setQuestionDeadlineMs(existing.questionDeadlineMs || existing.deadlineMs);
          setSecondsLeft(remaining);
          setHasStarted(true);
          return;
        }
      }
    } catch {
      // Proceed with fresh attempt if stored state invalid
    }

    const now = Date.now();
    const initialDeadline = computeDeadlineMs(now, effectiveTimer.timerSeconds);
    timeoutHandledRef.current = false;
    setCurrentIndex(0);
    setAnswers({});
    setIsCompleted(false);
    setTimedOut(false);
    setShowHint(false);
    setStartedAtMs(now);
    setDeadlineMs(initialDeadline);
    setQuestionDeadlineMs(initialDeadline);
    setSecondsLeft(effectiveTimer.timerSeconds);
    setHasStarted(true);

    persistAttemptState({
      topic,
      startedAtMs: now,
      deadlineMs: initialDeadline,
      questionDeadlineMs: initialDeadline,
      currentIndex: 0,
      answers: {},
      isCompleted: false,
      timedOut: false,
    });
  };

  const handleChooseOption = (optionIndex: number) => {
    if (!currentQuestion || hasAnsweredCurrent || isCompleted) {
      return;
    }
    if (effectiveTimer.timerEnabled && secondsLeft <= 0) {
      return;
    }
    const nextAnswers = {
      ...answers,
      [currentQuestion.id]: optionIndex,
    };
    setAnswers(nextAnswers);
    persistAttemptState({ answers: nextAnswers });
  };

  const handleNext = () => {
    if (currentIndex + 1 < questions.length) {
      const nextIdx = currentIndex + 1;
      setCurrentIndex(nextIdx);
      setShowHint(false);

      if (effectiveTimer.timerEnabled && effectiveTimer.timerMode === 'per_question') {
        const nextDeadline = computeDeadlineMs(Date.now(), effectiveTimer.timerSeconds);
        timeoutHandledRef.current = false;
        setQuestionDeadlineMs(nextDeadline);
        setSecondsLeft(effectiveTimer.timerSeconds);
        persistAttemptState({
          currentIndex: nextIdx,
          questionDeadlineMs: nextDeadline,
        });
      } else {
        persistAttemptState({ currentIndex: nextIdx });
      }
      return;
    }
    finishQuiz(false);
  };

  const handleRetake = () => {
    if (!topic || questions.length === 0) return;
    const now = Date.now();
    const nextDeadline = computeDeadlineMs(now, effectiveTimer.timerSeconds);
    timeoutHandledRef.current = false;
    setCurrentIndex(0);
    setAnswers({});
    setIsCompleted(false);
    setTimedOut(false);
    setShowHint(false);
    setReviewFilter('all');
    setStartedAtMs(now);
    setDeadlineMs(nextDeadline);
    setQuestionDeadlineMs(nextDeadline);
    setSecondsLeft(effectiveTimer.timerSeconds);
    setHasStarted(true);

    persistAttemptState({
      topic,
      startedAtMs: now,
      deadlineMs: nextDeadline,
      questionDeadlineMs: nextDeadline,
      currentIndex: 0,
      answers: {},
      isCompleted: false,
      timedOut: false,
    });
  };

  const handleChooseAnotherPaper = () => {
    timeoutHandledRef.current = false;
    setHasStarted(false);
    setIsCompleted(false);
    setTimedOut(false);
    setCurrentIndex(0);
    setAnswers({});
    setShowHint(false);
    setReviewFilter('all');
    setTopic(null);
    setSecondsLeft(effectiveTimer.timerSeconds);
    try {
      localStorage.removeItem(getAttemptStorageKey(uid));
    } catch {
      // Ignore storage error
    }
  };

  const isTimerLow =
    effectiveTimer.timerEnabled &&
    secondsLeft <= Math.max(10, Math.floor(effectiveTimer.timerSeconds * 0.2));

  const timerProgressPercent = effectiveTimer.timerEnabled
    ? Math.max(0, Math.min(100, Math.round((secondsLeft / effectiveTimer.timerSeconds) * 100)))
    : 100;

  const filteredReviewQuestions =
    reviewFilter === 'missed'
      ? questions.filter((q) => !isAnswerCorrect(q, answers[q.id]))
      : questions;

  return (
    <div className="min-h-dvh w-full bg-neutral-50 text-neutral-900 flex flex-col">
      <header className="bg-white border-b border-neutral-200 px-6 py-3.5 flex items-center justify-between gap-8">
        <span className="text-base font-bold tracking-tight text-neutral-900 whitespace-nowrap shrink-0">
          {quizConfig.title}
        </span>

        <div className="hidden md:flex items-center gap-4 text-xs text-neutral-600">
          <span>{userName}</span>
          <span aria-hidden="true">·</span>
          <span>{userEmail}</span>
          <span aria-hidden="true">·</span>
          <span className="text-emerald-700 font-medium">Approved</span>
        </div>

        <button
          type="button"
          onClick={() => {
            stopCameraStream();
            onSignOut();
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg border border-neutral-200 bg-white text-neutral-800 text-xs font-medium hover:bg-neutral-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign Out
        </button>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {captureNotice && (
          <div
            role="status"
            className="bg-neutral-900 text-white text-xs font-medium rounded-xl px-4 py-2.5 flex items-center justify-between gap-3"
          >
            <span className="flex items-center gap-2">
              <Camera className="w-4 h-4 text-emerald-400 shrink-0" />
              {captureNotice}
            </span>
          </div>
        )}

        {loadingQuiz ? (
          <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center text-sm text-neutral-500">
            Loading educational quiz...
          </div>
        ) : !hasStarted ? (
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {!selectedTrack ? (
              <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl p-6 space-y-5">
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-neutral-500">
                    Step 1 of 2 · Choose One Assessment Paper
                  </p>
                  <h1 className="text-xl font-semibold text-neutral-900 text-balance">
                    Select Paper 1 (Basic) or Paper 2 (Community)
                  </h1>
                  <p className="text-sm text-neutral-600 leading-relaxed">
                    Basic Questions and Community Questions are administered as two separate papers with their own enforced timer law. Pick one paper to open its cover sheet.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {tracks.map((track) => {
                    const isCommunity = track.id === 'communities';
                    const TrackIcon = isCommunity
                      ? Users
                      : track.id === 'basics'
                        ? BookOpen
                        : FileText;
                    const paperTimer = getEffectivePaperTimer(quizConfig, track.id);
                    return (
                      <button
                        key={track.id}
                        type="button"
                        onClick={() => setTopic(track.id)}
                        className={`group text-left rounded-xl border overflow-hidden bg-white transition-colors flex flex-col justify-between cursor-pointer ${
                          isCommunity
                            ? 'border-emerald-300 hover:border-emerald-700'
                            : 'border-slate-300 hover:border-slate-900'
                        }`}
                      >
                        <div
                          className={`px-5 py-2.5 border-b flex items-center justify-between text-xs font-semibold ${
                            isCommunity
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-slate-50 border-slate-200 text-slate-900'
                          }`}
                        >
                          <span>{track.paperCode}</span>
                          <span className="font-mono tabular-nums font-medium">
                            {track.questionCount} Questions
                          </span>
                        </div>

                        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                          <div className="space-y-2.5">
                            <div
                              className={`w-10 h-10 rounded-lg border flex items-center justify-center ${
                                isCommunity
                                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                  : 'border-slate-200 bg-slate-50 text-slate-800'
                              }`}
                            >
                              <TrackIcon className="w-5 h-5" />
                            </div>
                            <div className="space-y-1">
                              <h2 className="text-base font-semibold text-neutral-900">
                                {track.label}
                              </h2>
                              <p className="text-xs text-neutral-600 font-mono tabular-nums">
                                {paperTimer.timerEnabled
                                  ? `${formatSecondsMMSS(paperTimer.timerSeconds)} · ${paperTimer.timerMode === 'per_question' ? 'Per Question Law' : 'Total Paper Law'}`
                                  : 'Untimed Practice'}
                              </p>
                            </div>
                            <p className="text-xs text-neutral-600 leading-relaxed">
                              {track.description}
                            </p>
                          </div>

                          <span
                            className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 ${
                              isCommunity ? 'text-emerald-800' : 'text-slate-900'
                            }`}
                          >
                            Open {track.paperCode}
                            <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="lg:col-span-7 bg-white border border-neutral-200 rounded-xl overflow-hidden">
                <div
                  className={`px-6 py-3.5 border-b flex items-center justify-between gap-4 ${
                    selectedTrack.id === 'communities'
                      ? 'bg-emerald-50 border-emerald-200'
                      : 'bg-slate-50 border-slate-200'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setTopic(null)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-700 hover:text-neutral-900 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Choose Another Paper
                  </button>
                  <span className="text-xs font-medium text-neutral-700 whitespace-nowrap truncate">
                    {selectedTrack.paperCode} · {selectedTrack.label}
                  </span>
                </div>

                <div className="p-6 space-y-5">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-neutral-500">
                      Step 2 of 2 · Ready to Begin
                    </p>
                    <h1 className="text-2xl font-semibold text-neutral-900 text-balance">
                      {selectedTrack.paperTitle}
                    </h1>
                    <p className="text-sm text-neutral-600 leading-relaxed">
                      {selectedTrack.description}
                    </p>
                  </div>

                  <div className="grid grid-cols-3 border border-neutral-200 rounded-xl divide-x divide-neutral-200 bg-neutral-50">
                    <div className="p-3.5">
                      <p className="text-xs text-neutral-500">Questions</p>
                      <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                        {questions.length}
                      </p>
                    </div>
                    <div className="p-3.5">
                      <p className="text-xs text-neutral-500">
                        {selectedTrack.paperCode} Timer Law
                      </p>
                      <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                        {effectiveTimer.timerEnabled
                          ? formatSecondsMMSS(effectiveTimer.timerSeconds)
                          : 'Untimed'}
                      </p>
                    </div>
                    <div className="p-3.5">
                      <p className="text-xs text-neutral-500">Best Score</p>
                      <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                        {stats ? `${stats.bestPercentage}%` : '—'}
                      </p>
                    </div>
                  </div>

                  <div className="border-t border-neutral-200 pt-4 space-y-3">
                    <h2 className="text-xs font-semibold text-neutral-900">
                      Paper Instructions &amp; Study Focus
                    </h2>
                    <p className="text-xs text-neutral-700 leading-relaxed">
                      {getCategoryStudyGuide(selectedTrack.id)}
                    </p>
                    <ol className="space-y-1.5 text-xs text-neutral-600">
                      <li>
                        <span className="font-mono font-semibold text-neutral-800 mr-2">01.</span>
                        This paper tests {selectedTrack.paperCode} ({selectedTrack.label.toLowerCase()}) only across {questions.length} questions.
                      </li>
                      <li>
                        <span className="font-mono font-semibold text-neutral-800 mr-2">02.</span>
                        {effectiveTimer.timerEnabled
                          ? effectiveTimer.timerMode === 'per_question'
                            ? `Each question allows ${formatSecondsMMSS(effectiveTimer.timerSeconds)} and advances automatically at 00:00.`
                            : `Once started, the ${formatSecondsMMSS(effectiveTimer.timerSeconds)} countdown runs continuously across refreshes and auto-submits at 00:00.`
                          : 'Take your time reviewing each concept explanation after selecting your answer.'}
                      </li>
                      <li>
                        <span className="font-mono font-semibold text-neutral-800 mr-2">03.</span>
                        Keep your camera enabled while taking this paper.
                      </li>
                    </ol>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleStartQuiz()}
                    disabled={cameraStarting || questions.length === 0}
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {cameraStarting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Play className="w-4 h-4" />
                    )}
                    {cameraReady
                      ? `Start ${selectedTrack.paperCode} (${selectedTrack.label})`
                      : 'Allow Camera & Start Paper'}
                  </button>
                </div>
              </div>
            )}

            <aside className="lg:col-span-5 bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                  <Video className="w-4 h-4 text-red-600" />
                  <span>Live Camera Check</span>
                </div>
                <span
                  className={`text-xs font-medium ${
                    cameraReady ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {cameraReady ? 'Camera Active' : 'Permission Needed'}
                </span>
              </div>

              <div className="rounded-xl overflow-hidden bg-neutral-950 aspect-video flex items-center justify-center">
                {cameraReady ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="p-4 text-center space-y-2">
                    <Camera className="w-6 h-6 text-neutral-400 mx-auto" />
                    <p className="text-xs text-neutral-300">
                      {cameraStarting ? 'Requesting camera access...' : 'Camera preview offline'}
                    </p>
                  </div>
                )}
              </div>

              {cameraError && (
                <div
                  role="alert"
                  className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{cameraError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void startQuizCamera()}
                    className="px-3 py-1.5 rounded-md bg-white border border-red-200 text-xs font-medium text-red-700 hover:bg-red-100 cursor-pointer"
                  >
                    Retry Camera Access
                  </button>
                </div>
              )}

              <p className="text-xs text-neutral-500 leading-relaxed">
                Your camera remains active throughout the quiz so your administrator can capture verification photos or short clips at any time.
              </p>
            </aside>
          </section>
        ) : !isCompleted && currentQuestion ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <section
              aria-label="Quiz question"
              className="lg:col-span-8 bg-white border border-neutral-200 rounded-xl p-6 space-y-5"
            >
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-500">
                  <span className="inline-flex items-center gap-1.5 font-medium text-neutral-700">
                    {currentQuestion.category === 'communities' ? (
                      <Users className="w-3.5 h-3.5 text-red-600" />
                    ) : (
                      <BookOpen className="w-3.5 h-3.5 text-red-600" />
                    )}
                    {selectedTrack?.paperTitle ?? currentQuestion.category}
                  </span>
                  <span className="font-mono tabular-nums">
                    Question {currentIndex + 1} of {questions.length}
                  </span>
                </div>

                <div className="h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-red-600 transition-all duration-300"
                    style={{
                      width: `${Math.round(((currentIndex + (hasAnsweredCurrent ? 1 : 0)) / questions.length) * 100)}%`,
                    }}
                  />
                </div>
              </div>

              <h1 className="text-lg sm:text-xl font-semibold text-neutral-900 leading-snug">
                {currentQuestion.prompt}
              </h1>

              {!hasAnsweredCurrent && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowHint((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-neutral-600 hover:text-neutral-900 cursor-pointer"
                  >
                    <HelpCircle className="w-3.5 h-3.5 text-red-600" />
                    {showHint ? 'Hide Learning Hint' : 'Show Learning Hint'}
                  </button>
                  {showHint && (
                    <p className="mt-2 rounded-lg bg-neutral-50 border border-neutral-200 px-3.5 py-2.5 text-xs text-neutral-700">
                      {getCategoryStudyGuide(currentQuestion.category)}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                {currentQuestion.options.map((option, idx) => {
                  const isSelected = selectedAnswer === idx;
                  const isRightOption = idx === currentQuestion.correctIndex;

                  let btnStyle =
                    'border-neutral-200 bg-white text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50';

                  if (hasAnsweredCurrent) {
                    if (isRightOption) {
                      btnStyle = 'border-emerald-500 bg-emerald-50 text-emerald-950';
                    } else if (isSelected) {
                      btnStyle = 'border-red-500 bg-red-50 text-red-950';
                    } else {
                      btnStyle = 'border-neutral-200 bg-neutral-50 text-neutral-500';
                    }
                  }

                  return (
                    <button
                      key={`${currentQuestion.id}-opt-${idx}`}
                      type="button"
                      disabled={hasAnsweredCurrent}
                      onClick={() => handleChooseOption(idx)}
                      className={`w-full text-left px-4 py-3.5 rounded-xl border text-sm font-medium flex items-center justify-between gap-3 transition-colors ${
                        hasAnsweredCurrent ? 'cursor-default' : 'cursor-pointer'
                      } ${btnStyle}`}
                    >
                      <span className="flex items-center gap-3">
                        <span className="w-6 h-6 rounded-md border border-current/25 flex items-center justify-center text-xs font-semibold shrink-0 font-mono">
                          {String.fromCharCode(65 + idx)}
                        </span>
                        <span>{option}</span>
                      </span>
                      {hasAnsweredCurrent && isRightOption && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0">
                          <CheckCircle2 className="w-4 h-4" />
                          Correct
                        </span>
                      )}
                      {hasAnsweredCurrent && isSelected && !isRightOption && (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700 shrink-0">
                          <XCircle className="w-4 h-4" />
                          Selected
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {hasAnsweredCurrent && (
                <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-neutral-900">
                      {isAnswerCorrect(currentQuestion, selectedAnswer)
                        ? 'Correct Concept Applied'
                        : 'Concept Review'}
                    </p>
                    <p className="text-xs text-neutral-600 leading-relaxed">
                      {currentQuestion.explanation}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleNext}
                    className="px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 transition-colors shrink-0 whitespace-nowrap cursor-pointer"
                  >
                    {currentIndex + 1 < questions.length ? 'Next Question' : 'Complete Assessment'}
                  </button>
                </div>
              )}
            </section>

            <aside className="lg:col-span-4 space-y-4">
              {effectiveTimer.timerEnabled && (
                <div
                  aria-live="polite"
                  className={`bg-white border rounded-xl p-4 space-y-2.5 ${
                    isTimerLow ? 'border-red-300' : 'border-neutral-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-neutral-600 flex items-center gap-1.5">
                      <Clock className={`w-3.5 h-3.5 ${isTimerLow ? 'text-red-600' : 'text-neutral-500'}`} />
                      {selectedTrack?.paperCode ?? 'Paper'} ·{' '}
                      {effectiveTimer.timerMode === 'per_question' ? 'Question Timer Law' : 'Paper Timer Law'}
                    </span>
                    <span className={`font-medium ${isTimerLow ? 'text-red-700' : 'text-neutral-500'}`}>
                      {isTimerLow ? 'Final Seconds' : 'Enforced'}
                    </span>
                  </div>
                  <p
                    className={`text-2xl font-semibold font-mono tabular-nums ${
                      isTimerLow ? 'text-red-700' : 'text-neutral-900'
                    }`}
                  >
                    {formatSecondsMMSS(secondsLeft)}
                  </p>
                  <div className="h-1.5 w-full bg-neutral-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        isTimerLow ? 'bg-red-600' : 'bg-neutral-900'
                      }`}
                      style={{ width: `${timerProgressPercent}%` }}
                    />
                  </div>
                </div>
              )}

              <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-neutral-900 flex items-center gap-1.5">
                    <Camera className="w-3.5 h-3.5 text-red-600" />
                    Proctoring Camera
                  </span>
                  <span className="font-medium text-emerald-700 flex items-center gap-1">
                    {isAdminRecordingClip ? (
                      <>
                        <Video className="w-3.5 h-3.5 text-red-600" />
                        <span className="text-red-700">Recording Clip</span>
                      </>
                    ) : cameraReady ? (
                      <>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Active
                      </>
                    ) : (
                      'Reconnect Needed'
                    )}
                  </span>
                </div>

                <div className="rounded-lg overflow-hidden bg-neutral-950 aspect-video flex items-center justify-center">
                  {cameraReady ? (
                    <video
                      ref={videoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startQuizCamera()}
                      className="text-xs text-white px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 cursor-pointer"
                    >
                      Enable Camera
                    </button>
                  )}
                </div>
                <p className="text-[11px] text-neutral-500">
                  Admin can capture a snapshot or short video clip during your quiz session.
                </p>
              </div>

              <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-neutral-900">Question Progress</span>
                  <span className="font-mono tabular-nums text-neutral-500">
                    {Object.keys(answers).length}/{questions.length}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1.5 max-h-56 overflow-y-auto pr-1">
                  {questions.map((q, idx) => {
                    const answered = answers[q.id] !== undefined;
                    const isCurrent = idx === currentIndex;
                    return (
                      <div
                        key={q.id}
                        className={`h-8 rounded-md flex items-center justify-center text-xs font-mono tabular-nums border ${
                          isCurrent
                            ? 'border-neutral-900 bg-neutral-900 text-white font-semibold'
                            : answered
                              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                              : 'border-neutral-200 bg-neutral-50 text-neutral-500'
                        }`}
                      >
                        {idx + 1}
                      </div>
                    );
                  })}
                </div>
              </div>
            </aside>
          </div>
        ) : (
          <section
            aria-label="Quiz results"
            className="bg-white border border-neutral-200 rounded-xl p-6 space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-200 pb-5">
              <div className="flex items-center gap-3">
                <div
                  className={`w-12 h-12 rounded-xl border flex items-center justify-center ${
                    timedOut
                      ? 'bg-red-50 border-red-200 text-red-700'
                      : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  }`}
                >
                  {timedOut ? <AlertTriangle className="w-6 h-6" /> : <Award className="w-6 h-6" />}
                </div>
                <div>
                  <h1 className="text-xl font-semibold text-neutral-900 font-mono tabular-nums">
                    {timedOut ? 'Timer Expired — ' : 'Assessment Complete: '}
                    {summary.percentage}%
                  </h1>
                  <p className="text-sm text-neutral-600">
                    You answered {summary.totalCorrect} out of {summary.totalQuestions} questions correctly.
                    {stats ? ` Best score: ${stats.bestPercentage}% (${stats.attempts} attempts).` : ''}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleChooseAnotherPaper}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-200 bg-white text-neutral-800 text-xs font-medium hover:bg-neutral-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Switch Paper
                </button>
                <button
                  type="button"
                  onClick={handleRetake}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retake Paper
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
              {Object.entries(summary.byCategory)
                .filter(([, score]) => score.total > 0)
                .map(([catName, score]) => {
                  const pct = Math.round((score.correct / score.total) * 100);
                  return (
                    <div key={catName} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-1">
                      <p className="text-xs font-medium text-neutral-500 capitalize">{catName}</p>
                      <div className="flex items-baseline justify-between">
                        <p className="text-lg font-semibold text-neutral-900 font-mono tabular-nums">
                          {score.correct} / {score.total}
                        </p>
                        <span className="text-xs font-mono tabular-nums text-neutral-600">{pct}%</span>
                      </div>
                    </div>
                  );
                })}
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-semibold text-neutral-900">Educational Concept Review</h2>
                <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setReviewFilter('all')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      reviewFilter === 'all'
                        ? 'bg-white text-neutral-900 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    All ({questions.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setReviewFilter('missed')}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                      reviewFilter === 'missed'
                        ? 'bg-white text-neutral-900 shadow-xs'
                        : 'text-neutral-600 hover:text-neutral-900'
                    }`}
                  >
                    Missed ({questions.length - summary.totalCorrect})
                  </button>
                </div>
              </div>

              {filteredReviewQuestions.length === 0 ? (
                <div className="rounded-xl border border-neutral-200 p-6 text-center text-xs text-emerald-700 font-medium">
                  Every question in this section was answered correctly.
                </div>
              ) : (
                <div className="divide-y divide-neutral-200 border border-neutral-200 rounded-xl">
                  {filteredReviewQuestions.map((q, index) => {
                    const chosen = answers[q.id];
                    const correct = isAnswerCorrect(q, chosen);
                    return (
                      <div key={q.id} className="p-4 space-y-1.5 text-xs">
                        <div className="flex items-start justify-between gap-3">
                          <span className="font-semibold text-neutral-900">
                            {index + 1}. {q.prompt}
                          </span>
                          <span
                            className={`font-medium shrink-0 ${
                              correct ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {correct ? 'Correct' : chosen === undefined ? 'Unanswered' : 'Missed'}
                          </span>
                        </div>
                        {chosen !== undefined && !correct && (
                          <p className="text-red-700">
                            Your answer: <span className="font-medium">{q.options[chosen]}</span>
                          </p>
                        )}
                        <p className="text-neutral-700">
                          Correct answer:{' '}
                          <span className="font-medium text-neutral-900">{q.options[q.correctIndex]}</span>
                        </p>
                        <p className="text-neutral-600">{q.explanation}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
