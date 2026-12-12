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
  filterQuizConfigForActivePapers,
  formatSecondsMMSS,
  getEffectivePaperTimer,
  type QuizConfig,
} from '../utils/quizConfig';
import type { QuizPaperGroup } from '../data/basicsCommunitiesQuiz';
import {
  buildMediaRecorderOptionCandidates,
  clampCaptureDurationSeconds,
  normalizeRecordingMimeType,
} from '../utils/quizCapture';
import {
  computeQuizSummary,
  getCategoryStudyGuide,
  getPaperGroupLabel,
  getPapersForTopic,
  getQuestionsForTopicAndPaper,
  getSelectableQuizTracks,
  isAnswerCorrect,
} from '../utils/quizEngine';
import { maskEmail, maskPersonName } from '../utils/privacy';
import { ContentPrivacyShield } from './ContentPrivacyShield';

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
  paperGroup: QuizPaperGroup;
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

function getAttemptStorageKey(
  uid: string,
  topicKey?: string | null,
  paperGroup?: QuizPaperGroup | null,
): string {
  if (topicKey && paperGroup) {
    return `bookpage_quiz_attempt_${uid}_${topicKey}_${paperGroup}`;
  }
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

async function captureLivePhotoFromStream(
  stream: MediaStream,
  attachedVideo: HTMLVideoElement | null,
): Promise<Blob> {
  let targetVideo = attachedVideo;
  let tempVideo: HTMLVideoElement | null = null;

  try {
    if (
      !targetVideo ||
      targetVideo.videoWidth === 0 ||
      targetVideo.videoHeight === 0 ||
      targetVideo.srcObject !== stream
    ) {
      tempVideo = document.createElement('video');
      tempVideo.muted = true;
      tempVideo.playsInline = true;
      tempVideo.autoplay = true;
      tempVideo.srcObject = stream;
      targetVideo = tempVideo;

      await tempVideo.play().catch(() => {});
      await new Promise<void>((resolve, reject) => {
        if (!tempVideo) {
          reject(new Error('Camera stream element unavailable.'));
          return;
        }
        if (tempVideo.videoWidth > 0 && tempVideo.videoHeight > 0) {
          resolve();
          return;
        }
        let settled = false;
        const finish = () => {
          if (settled) return;
          if (tempVideo && tempVideo.videoWidth > 0 && tempVideo.videoHeight > 0) {
            settled = true;
            window.clearTimeout(timer);
            resolve();
          }
        };
        const poll = window.setInterval(finish, 60);
        const timer = window.setTimeout(() => {
          if (settled) return;
          settled = true;
          window.clearInterval(poll);
          reject(new Error('Camera preview frame is not ready yet.'));
        }, 2500);
        tempVideo.addEventListener('loadeddata', finish, { once: true });
        tempVideo.addEventListener('canplay', finish, { once: true });
      });
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetVideo.videoWidth;
    canvas.height = targetVideo.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas capture context unavailable.');
    }
    ctx.drawImage(targetVideo, 0, 0, canvas.width, canvas.height);

    const jpegBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.88);
    });
    if (jpegBlob && jpegBlob.size > 0) {
      return jpegBlob;
    }

    const pngBlob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/png');
    });
    if (pngBlob && pngBlob.size > 0) {
      return pngBlob;
    }
    throw new Error('Captured photo frame was empty.');
  } finally {
    if (tempVideo) {
      tempVideo.srcObject = null;
    }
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
  const [selectedPaper, setSelectedPaper] = useState<QuizPaperGroup>('paper1');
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

  const activeQuizConfig = useMemo(
    () => filterQuizConfigForActivePapers(quizConfig),
    [quizConfig],
  );

  const tracks = useMemo(
    () => getSelectableQuizTracks(activeQuizConfig.questions),
    [activeQuizConfig.questions],
  );

  const selectedTrack = useMemo(
    () => tracks.find((item) => item.id === topic) ?? null,
    [tracks, topic],
  );

  const availablePapers = useMemo(
    () => (topic ? getPapersForTopic(activeQuizConfig.questions, topic) : []),
    [activeQuizConfig.questions, topic],
  );

  useEffect(() => {
    if (!hasStarted && topic && availablePapers.length === 0) {
      setTopic(null);
    }
  }, [hasStarted, topic, availablePapers.length]);

  useEffect(() => {
    if (availablePapers.length === 0) return;
    if (!availablePapers.some((p) => p.id === selectedPaper)) {
      setSelectedPaper(availablePapers[0].id);
    }
  }, [availablePapers, selectedPaper]);

  const effectivePaper: QuizPaperGroup = useMemo(() => {
    if (availablePapers.some((p) => p.id === selectedPaper)) {
      return selectedPaper;
    }
    return availablePapers[0]?.id ?? 'paper1';
  }, [availablePapers, selectedPaper]);

  const effectiveTimer = useMemo(
    () => getEffectivePaperTimer(activeQuizConfig, effectivePaper, topic ?? 'basics'),
    [activeQuizConfig, effectivePaper, topic],
  );

  const questions = useMemo(
    () => (topic ? getQuestionsForTopicAndPaper(activeQuizConfig.questions, topic, effectivePaper) : []),
    [activeQuizConfig.questions, topic, effectivePaper],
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
          errName === 'SecurityError' ||
          errName === 'NotReadableError' ||
          errName === 'AbortError'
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
            const rawAttempt = localStorage.getItem(getAttemptStorageKey(uid));
            if (rawAttempt) {
              const saved = JSON.parse(rawAttempt) as PersistedAttemptState;
              const restoredPaper: QuizPaperGroup = saved.paperGroup || 'paper1';
              if (
                saved &&
                saved.configUpdatedAt === loaded.updatedAt &&
                !saved.isCompleted &&
                saved.startedAtMs > 0 &&
                saved.topic &&
                saved.topic !== 'all' &&
                getQuestionsForTopicAndPaper(loaded.questions, saved.topic, restoredPaper).length > 0
              ) {
                const paperTimer = getEffectivePaperTimer(loaded, restoredPaper, saved.topic);
                setTopic(saved.topic);
                setSelectedPaper(restoredPaper);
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
                  computeRemainingSecondsFromDeadline(activeTargetDeadline),
                );
                return;
              }
            }
          } catch {
            // Ignore malformed local attempt state
          }
          setSecondsLeft(getEffectivePaperTimer(loaded, 'paper1', 'basics').timerSeconds);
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
      const activePaper = patch.paperGroup ?? effectivePaper;
      if (!activeTopic) return;
      const next: PersistedAttemptState = {
        topic: activeTopic,
        paperGroup: activePaper,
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
        localStorage.setItem(getAttemptStorageKey(uid, activeTopic, activePaper), JSON.stringify(next));
      } catch {
        // Ignore storage quota errors
      }
    },
    [
      hasStarted,
      topic,
      effectivePaper,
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
          localStorage.removeItem(getAttemptStorageKey(uid, topic, effectivePaper));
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
      effectivePaper,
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

  const sessionTelemetryRef = useRef({
    cameraReady: false,
    hasStarted: false,
    isCompleted: false,
    timedOut: false,
    currentIndex: 0,
    totalQuestions: 0,
    timerSecondsRemaining: null as number | null,
  });

  sessionTelemetryRef.current = {
    cameraReady,
    hasStarted,
    isCompleted,
    timedOut,
    currentIndex,
    totalQuestions: hasStarted ? questions.length : 0,
    timerSecondsRemaining: hasStarted && effectiveTimer.timerEnabled ? secondsLeft : null,
  };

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
          const blob = await captureLivePhotoFromStream(stream, videoRef.current);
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

        const liveVideoTracks = stream.getVideoTracks().filter((t) => t.readyState === 'live');
        if (liveVideoTracks.length === 0) {
          throw new Error('Live video track is unavailable.');
        }
        const liveAudioTracks = stream.getAudioTracks().filter((t) => t.readyState === 'live');
        const recordStream = new MediaStream([...liveVideoTracks, ...liveAudioTracks]);

        setIsAdminRecordingClip(true);
        const clipSecs = clampCaptureDurationSeconds(cmd.durationSeconds);
        setCaptureNotice(`Administrator requested a live ${clipSecs}s recording — capturing now...`);

        const optionCandidates = buildMediaRecorderOptionCandidates(
          (mime) => MediaRecorder.isTypeSupported(mime),
          liveAudioTracks.length > 0,
        );

        let recorder: MediaRecorder | null = null;
        for (const opts of optionCandidates) {
          try {
            recorder =
              Object.keys(opts).length > 0
                ? new MediaRecorder(recordStream, opts)
                : new MediaRecorder(recordStream);
            break;
          } catch {
            // Try next fallback option set
          }
        }
        if (!recorder) {
          throw new Error('Unable to initialize MediaRecorder with active camera stream.');
        }

        const activeRecorder = recorder;
        const chunks: Blob[] = [];
        activeRecorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const clipBlob = await new Promise<Blob>((resolve, reject) => {
          const ms = clipSecs * 1000;
          let settled = false;
          let stopTimer = 0;
          let failSafeTimer = 0;

          const finishWithError = (err: Error) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(stopTimer);
            window.clearTimeout(failSafeTimer);
            reject(err);
          };

          activeRecorder.onerror = () => finishWithError(new Error('Video recording failed.'));
          activeRecorder.onstop = () => {
            if (settled) return;
            settled = true;
            window.clearTimeout(stopTimer);
            window.clearTimeout(failSafeTimer);
            const normalizedType = normalizeRecordingMimeType(
              activeRecorder.mimeType,
              liveVideoTracks.length > 0,
            );
            const finalBlob = new Blob(chunks, { type: normalizedType });
            if (finalBlob.size === 0) {
              reject(new Error('Recorded video clip was empty.'));
            } else {
              resolve(finalBlob);
            }
          };

          try {
            activeRecorder.start(250);
          } catch {
            try {
              activeRecorder.start();
            } catch (startErr) {
              finishWithError(
                startErr instanceof Error ? startErr : new Error('Could not start video recording.'),
              );
              return;
            }
          }

          stopTimer = window.setTimeout(() => {
            try {
              if (activeRecorder.state !== 'inactive') {
                if (typeof activeRecorder.requestData === 'function') {
                  activeRecorder.requestData();
                }
                activeRecorder.stop();
              }
            } catch {
              // Ignore stop error; failsafe handles timeout
            }
          }, ms);

          failSafeTimer = window.setTimeout(() => {
            finishWithError(new Error('Recording timed out before finalizing clip.'));
          }, ms + 5000);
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
        }).catch(() => {});
      } finally {
        setIsAdminRecordingClip(false);
        processingCommandsRef.current.delete(cmd.id);
      }
    },
    [startQuizCamera],
  );

  // Sync immediate quiz stage transitions so admin sees active quiz progress right away
  useEffect(() => {
    const status = isCompleted
      ? timedOut
        ? 'timed_out'
        : 'completed'
      : 'in_progress';

    void upsertMyQuizSession({
      uid,
      userName,
      userEmail,
      cameraReady,
      status,
      currentQuestionIndex: currentIndex,
      totalQuestions: hasStarted ? questions.length : 0,
      timerSecondsRemaining: sessionTelemetryRef.current.timerSecondsRemaining,
    });
  }, [
    uid,
    userName,
    userEmail,
    cameraReady,
    hasStarted,
    isCompleted,
    timedOut,
    currentIndex,
    questions.length,
    effectiveTimer.timerEnabled,
  ]);

  // Stable presence heartbeat, active paper config refresh, block enforcement, and remote camera commands
  const lastQuizConfigRefreshRef = useRef<number>(0);
  useEffect(() => {
    let active = true;

    const refreshActiveQuizConfig = () => {
      void fetchQuizConfig()
        .then((nextConfig) => {
          if (active) {
            setQuizConfig(nextConfig);
          }
        })
        .catch(() => {
          // Non-fatal config refresh error
        });
    };

    const syncSessionAndCommands = async () => {
      try {
        const blockStatus = await checkUserBlockedStatus(uid);
        if (!active) return;
        if (blockStatus.blocked) {
          stopCameraStream();
          onBlocked(blockStatus.reason);
          return;
        }

        const nowMs = Date.now();
        if (nowMs - lastQuizConfigRefreshRef.current >= 12_000) {
          lastQuizConfigRefreshRef.current = nowMs;
          refreshActiveQuizConfig();
        }

        const snap = sessionTelemetryRef.current;
        const sessionStatus = snap.isCompleted
          ? snap.timedOut
            ? 'timed_out'
            : 'completed'
          : 'in_progress';

        await upsertMyQuizSession({
          uid,
          userName,
          userEmail,
          cameraReady: snap.cameraReady,
          status: sessionStatus,
          currentQuestionIndex: snap.currentIndex,
          totalQuestions: snap.totalQuestions,
          timerSecondsRemaining: snap.timerSecondsRemaining,
        });

        if (snap.cameraReady || snap.hasStarted) {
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
            event: '*',
            schema: 'public',
            table: 'quiz_configs',
            filter: 'id=eq.active',
          },
          () => {
            refreshActiveQuizConfig();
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
        .subscribe((status) => {
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            if (channel && supabase) {
              void supabase.removeChannel(channel);
            }
          }
        });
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
      const existingRaw = localStorage.getItem(getAttemptStorageKey(uid, topic, effectivePaper));
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as PersistedAttemptState;
        if (
          existing &&
          existing.topic === topic &&
          existing.paperGroup === effectivePaper &&
          existing.configUpdatedAt === quizConfig.updatedAt &&
          !existing.isCompleted &&
          existing.startedAtMs > 0
        ) {
          const targetDeadline =
            effectiveTimer.timerMode === 'per_question'
              ? existing.questionDeadlineMs || existing.deadlineMs
              : existing.deadlineMs;
          const remaining = computeRemainingSecondsFromDeadline(targetDeadline);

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
          persistAttemptState({ topic, paperGroup: effectivePaper });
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
      paperGroup: effectivePaper,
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
      paperGroup: effectivePaper,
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

  const maskedUserName = maskPersonName(userName);
  const maskedUserEmail = maskEmail(userEmail);

  return (
    <ContentPrivacyShield maskedIdentity={maskedUserEmail}>
      <div className="min-h-dvh w-full bg-neutral-50 text-neutral-900 flex flex-col">
        <header className="bg-white border-b border-neutral-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <span className="text-base font-bold tracking-tight text-neutral-900 whitespace-nowrap shrink-0">
            {quizConfig.title}
          </span>

          <div className="hidden md:flex items-center gap-4 text-xs text-neutral-600">
            <span data-testid="masked-quiz-name">{maskedUserName}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="masked-quiz-email" className="font-mono">{maskedUserEmail}</span>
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
                    Step 1 of 2 · Choose One Category Track
                  </p>
                  <h1 className="text-xl font-semibold text-neutral-900 text-balance">
                    Choose Basic Questions or Community Questions
                  </h1>
                  <p className="text-sm text-neutral-600 leading-relaxed">
                    Select either Basic Questions or Community Questions — not both. Once selected, you can open Paper 1, Paper 2, or Classical with its enforced timer.
                  </p>
                </div>

                {tracks.length === 0 ? (
                  <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-6 text-center space-y-2">
                    <ShieldAlert className="w-6 h-6 text-amber-700 mx-auto" />
                    <h2 className="text-sm font-semibold text-neutral-900">
                      No Quiz Papers Currently Active
                    </h2>
                    <p className="text-xs text-neutral-600 max-w-md mx-auto">
                      Your administrator has paused all exam papers for now. Active papers will appear here automatically once enabled.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {tracks.map((track) => {
                      const isCommunity = track.id === 'communities';
                      const TrackIcon = isCommunity
                        ? Users
                        : track.id === 'basics'
                          ? BookOpen
                          : FileText;
                      const trackPapers = getPapersForTopic(activeQuizConfig.questions, track.id);
                      return (
                        <button
                          key={track.id}
                          type="button"
                          onClick={() => {
                            setTopic(track.id);
                            if (trackPapers[0]) {
                              setSelectedPaper(trackPapers[0].id);
                            }
                          }}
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
                            <span>{trackPapers.length} Papers</span>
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
                                  {trackPapers.map((p) => p.label).join(' · ')}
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
                              Select {track.label}
                              <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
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
                    Switch Basic / Community
                  </button>
                  <span className="text-xs font-medium text-neutral-700 whitespace-nowrap truncate">
                    {selectedTrack.label} · {getPaperGroupLabel(effectivePaper)}
                  </span>
                </div>

                <div className="p-6 space-y-5">
                  <div className="space-y-1.5">
                    <p className="text-xs font-medium text-neutral-500">
                      Step 2 of 2 · Choose Exam Paper &amp; Review Timer Law
                    </p>
                    <h1 className="text-2xl font-semibold text-neutral-900 text-balance">
                      {selectedTrack.label} · {getPaperGroupLabel(effectivePaper)}
                    </h1>
                    <p className="text-sm text-neutral-600 leading-relaxed">
                      {selectedTrack.description}
                    </p>
                  </div>

                  {availablePapers.length > 0 && (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-neutral-800">
                        Select Exam Paper ({selectedTrack.label})
                      </p>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {availablePapers.map((paperOpt) => {
                          const pTimer = getEffectivePaperTimer(
                            quizConfig,
                            paperOpt.id,
                            selectedTrack.id,
                          );
                          const isSelectedPaper = effectivePaper === paperOpt.id;
                          return (
                            <button
                              key={paperOpt.id}
                              type="button"
                              onClick={() => setSelectedPaper(paperOpt.id)}
                              className={`text-left rounded-xl border p-3 transition-colors cursor-pointer ${
                                isSelectedPaper
                                  ? 'border-neutral-900 bg-neutral-900 text-white'
                                  : 'border-neutral-200 bg-neutral-50 text-neutral-900 hover:bg-neutral-100'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                                <span>{paperOpt.label}</span>
                                <span className="font-mono tabular-nums">
                                  {paperOpt.questionCount} Q
                                </span>
                              </div>
                              <p
                                className={`text-[11px] font-mono tabular-nums mt-1 ${
                                  isSelectedPaper ? 'text-neutral-300' : 'text-neutral-500'
                                }`}
                              >
                                {formatSecondsMMSS(pTimer.timerSeconds)}{' '}
                                {pTimer.timerMode === 'per_question' ? '/ question' : 'total'}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-3 border border-neutral-200 rounded-xl divide-x divide-neutral-200 bg-neutral-50">
                    <div className="p-3.5">
                      <p className="text-xs text-neutral-500">Questions</p>
                      <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                        {questions.length}
                      </p>
                    </div>
                    <div className="p-3.5">
                      <p className="text-xs text-neutral-500">
                        {getPaperGroupLabel(effectivePaper)} Timer Law
                      </p>
                      <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                        {formatSecondsMMSS(effectiveTimer.timerSeconds)}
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
                        This session covers {getPaperGroupLabel(effectivePaper)} ({selectedTrack.label}) across {questions.length} questions.
                      </li>
                      <li>
                        <span className="font-mono font-semibold text-neutral-800 mr-2">02.</span>
                        {effectiveTimer.timerMode === 'per_question'
                          ? `Forced Timer Law: each question allows ${formatSecondsMMSS(effectiveTimer.timerSeconds)} and advances automatically at 00:00.`
                          : `Forced Timer Law: the ${formatSecondsMMSS(effectiveTimer.timerSeconds)} countdown runs strictly across refreshes and auto-submits at 00:00.`}
                      </li>
                      <li>
                        <span className="font-mono font-semibold text-neutral-800 mr-2">03.</span>
                        Keep your camera active throughout the quiz session.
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
                      ? `Start ${getPaperGroupLabel(effectivePaper)} (${selectedTrack.label})`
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
                    disablePictureInPicture
                    onContextMenu={(e) => e.preventDefault()}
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
                    {selectedTrack?.label ?? currentQuestion.category} · {getPaperGroupLabel(effectivePaper)}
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
                      {getPaperGroupLabel(effectivePaper)} ·{' '}
                      {effectiveTimer.timerMode === 'per_question' ? 'Question Timer Law' : 'Forced Timer Law'}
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
                      disablePictureInPicture
                      onContextMenu={(e) => e.preventDefault()}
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
        ) : !isCompleted && !currentQuestion ? (
          <section className="bg-white border border-neutral-200 rounded-xl p-8 text-center space-y-4">
            <ShieldAlert className="w-8 h-8 text-amber-700 mx-auto" />
            <div className="space-y-1">
              <h1 className="text-lg font-semibold text-neutral-900">
                Paper Paused by Administrator
              </h1>
              <p className="text-sm text-neutral-600 max-w-md mx-auto">
                This exam paper is no longer active for learners. Return to view the papers currently enabled by your administrator.
              </p>
            </div>
            <button
              type="button"
              onClick={handleChooseAnotherPaper}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              View Active Papers
            </button>
          </section>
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
    </ContentPrivacyShield>
  );
}
