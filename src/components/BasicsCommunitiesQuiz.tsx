import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  LogOut,
  RotateCcw,
  Users,
  XCircle,
} from 'lucide-react';
import { fetchProtectedMediaObjectUrl, fetchQuizConfig } from '../services/accessService';
import { DEFAULT_QUIZ_CONFIG, formatSecondsMMSS, type QuizConfig } from '../utils/quizConfig';
import {
  computeQuizSummary,
  getQuestionsForTopic,
  getQuizCategories,
  isAnswerCorrect,
  type QuizTopicFilter,
} from '../utils/quizEngine';

interface BasicsCommunitiesQuizProps {
  uid: string;
  userName: string;
  userEmail: string;
  onSignOut: () => void;
}

interface StoredBestScore {
  bestPercentage: number;
  lastPercentage: number;
  attempts: number;
}

function getStorageKey(uid: string): string {
  return `bookpage_quiz_stats_${uid}`;
}

function playFallbackChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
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
  onSignOut,
}: BasicsCommunitiesQuizProps) {
  const [quizConfig, setQuizConfig] = useState<QuizConfig>(DEFAULT_QUIZ_CONFIG);
  const [loadingQuiz, setLoadingQuiz] = useState(true);

  const [topic, setTopic] = useState<QuizTopicFilter>('all');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [isCompleted, setIsCompleted] = useState(false);
  const [timedOut, setTimedOut] = useState(false);
  const [stats, setStats] = useState<StoredBestScore | null>(null);

  const [secondsLeft, setSecondsLeft] = useState<number>(DEFAULT_QUIZ_CONFIG.timerSeconds);
  const soundObjectUrlRef = useRef<string | null>(null);
  const timeoutHandledRef = useRef(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(getStorageKey(uid));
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
        setSecondsLeft(loaded.timerSeconds);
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
  }, []);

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
        // Fallback chime will play if sound cannot load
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

  const categories = useMemo(
    () => getQuizCategories(quizConfig.questions),
    [quizConfig.questions],
  );

  const questions = useMemo(
    () => getQuestionsForTopic(quizConfig.questions, topic),
    [quizConfig.questions, topic],
  );

  const currentQuestion = questions[currentIndex];
  const selectedAnswer = currentQuestion ? answers[currentQuestion.id] : undefined;
  const hasAnsweredCurrent = selectedAnswer !== undefined;
  const summary = useMemo(
    () => computeQuizSummary(questions, answers),
    [questions, answers],
  );

  const finishQuiz = useCallback(
    (wasTimedOut = false) => {
      setIsCompleted(true);
      setTimedOut(wasTimedOut);
      setStats((prevStats) => {
        const nextStats: StoredBestScore = {
          bestPercentage: Math.max(prevStats?.bestPercentage ?? 0, summary.percentage),
          lastPercentage: summary.percentage,
          attempts: (prevStats?.attempts ?? 0) + 1,
        };
        try {
          localStorage.setItem(getStorageKey(uid), JSON.stringify(nextStats));
        } catch {
          // Ignore storage errors
        }
        return nextStats;
      });
    },
    [summary.percentage, uid],
  );

  const handleNext = useCallback(() => {
    if (currentIndex + 1 < questions.length) {
      setCurrentIndex((prev) => prev + 1);
      if (quizConfig.timerEnabled && quizConfig.timerMode === 'per_question') {
        timeoutHandledRef.current = false;
        setSecondsLeft(quizConfig.timerSeconds);
      }
      return;
    }
    finishQuiz(false);
  }, [currentIndex, finishQuiz, questions.length, quizConfig.timerEnabled, quizConfig.timerMode, quizConfig.timerSeconds]);

  useEffect(() => {
    if (!quizConfig.timerEnabled || loadingQuiz || isCompleted || questions.length === 0) {
      return;
    }
    if (quizConfig.timerMode === 'per_question' && hasAnsweredCurrent) {
      return;
    }

    const interval = window.setInterval(() => {
      setSecondsLeft((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);

    return () => {
      window.clearInterval(interval);
    };
  }, [
    quizConfig.timerEnabled,
    quizConfig.timerMode,
    loadingQuiz,
    isCompleted,
    questions.length,
    hasAnsweredCurrent,
  ]);

  useEffect(() => {
    if (!quizConfig.timerEnabled || loadingQuiz || isCompleted || secondsLeft > 0) {
      timeoutHandledRef.current = false;
      return;
    }
    if (timeoutHandledRef.current) {
      return;
    }
    timeoutHandledRef.current = true;
    playTimerAlertSound();

    if (quizConfig.timerMode === 'per_question') {
      if (currentIndex + 1 < questions.length) {
        setCurrentIndex((prev) => prev + 1);
        setSecondsLeft(quizConfig.timerSeconds);
      } else {
        finishQuiz(true);
      }
    } else {
      finishQuiz(true);
    }
  }, [
    secondsLeft,
    quizConfig.timerEnabled,
    quizConfig.timerMode,
    quizConfig.timerSeconds,
    loadingQuiz,
    isCompleted,
    currentIndex,
    questions.length,
    playTimerAlertSound,
    finishQuiz,
  ]);

  const handleSelectTopic = (nextTopic: QuizTopicFilter) => {
    setTopic(nextTopic);
    setCurrentIndex(0);
    setAnswers({});
    setIsCompleted(false);
    setTimedOut(false);
    timeoutHandledRef.current = false;
    setSecondsLeft(quizConfig.timerSeconds);
  };

  const handleChooseOption = (optionIndex: number) => {
    if (!currentQuestion || hasAnsweredCurrent) {
      return;
    }
    setAnswers((prev) => ({
      ...prev,
      [currentQuestion.id]: optionIndex,
    }));
  };

  const handleRetake = () => {
    setCurrentIndex(0);
    setAnswers({});
    setIsCompleted(false);
    setTimedOut(false);
    timeoutHandledRef.current = false;
    setSecondsLeft(quizConfig.timerSeconds);
  };

  const isTimerLow =
    quizConfig.timerEnabled &&
    secondsLeft <= Math.max(10, Math.floor(quizConfig.timerSeconds * 0.2));

  return (
    <main className="min-h-dvh w-full bg-neutral-50 p-4 sm:p-6">
      <div className="max-w-3xl mx-auto space-y-6">
        <header className="bg-white border border-neutral-200 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-3xl leading-none" aria-hidden="true">📖</span>
            <div>
              <h1 className="text-lg font-semibold text-neutral-900">
                {quizConfig.title}
              </h1>
              <p className="text-xs text-neutral-600">
                {userName} ({userEmail}) · <span className="text-emerald-700 font-medium">Approved</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {quizConfig.timerEnabled && !isCompleted && (
              <div
                aria-live="polite"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-mono tabular-nums font-semibold ${
                  isTimerLow
                    ? 'bg-red-50 border-red-200 text-red-700'
                    : 'bg-neutral-50 border-neutral-200 text-neutral-900'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
                <span>{formatSecondsMMSS(secondsLeft)}</span>
                <span className="font-sans font-normal text-[11px] opacity-75">
                  {quizConfig.timerMode === 'per_question' ? 'per Q' : 'left'}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 bg-white text-neutral-800 text-sm font-medium hover:bg-neutral-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 p-1 bg-neutral-200/70 rounded-xl" role="tablist" aria-label="Quiz topics">
            <button
              type="button"
              role="tab"
              aria-selected={topic === 'all'}
              onClick={() => handleSelectTopic('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                topic === 'all'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-700 hover:text-neutral-900'
              }`}
            >
              All ({quizConfig.questions.length})
            </button>
            {categories.map((cat) => {
              const count = getQuestionsForTopic(quizConfig.questions, cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  role="tab"
                  aria-selected={topic === cat}
                  onClick={() => handleSelectTopic(cat)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    topic === cat
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-700 hover:text-neutral-900'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>

          {stats && (
            <div className="text-xs text-neutral-600 bg-white border border-neutral-200 rounded-xl px-3 py-1.5 font-mono tabular-nums">
              Best: <span className="font-semibold text-neutral-900">{stats.bestPercentage}%</span>
              {' · '}
              Attempts: <span className="font-semibold text-neutral-900">{stats.attempts}</span>
            </div>
          )}
        </div>

        {loadingQuiz ? (
          <div className="bg-white border border-neutral-200 rounded-2xl p-12 text-center text-sm text-neutral-500">
            Loading quiz...
          </div>
        ) : !isCompleted && currentQuestion ? (
          <section
            aria-label="Quiz question"
            className="bg-white border border-neutral-200 rounded-2xl p-6 space-y-5"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-neutral-500">
                <span className="inline-flex items-center gap-1.5 font-medium text-neutral-700 capitalize">
                  {currentQuestion.category === 'communities' ? (
                    <Users className="w-3.5 h-3.5 text-red-600" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5 text-red-600" />
                  )}
                  {currentQuestion.category}
                </span>
                <span className="font-mono tabular-nums">
                  Question {currentIndex + 1} of {questions.length}
                </span>
              </div>
              <div className="h-2 w-full bg-neutral-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-red-600 transition-all duration-300"
                  style={{
                    width: `${Math.round(((currentIndex + (hasAnsweredCurrent ? 1 : 0)) / questions.length) * 100)}%`,
                  }}
                />
              </div>
            </div>

            <h2 className="text-lg font-semibold text-neutral-900 leading-snug">
              {currentQuestion.prompt}
            </h2>

            <div className="space-y-2.5">
              {currentQuestion.options.map((option, idx) => {
                const isSelected = selectedAnswer === idx;
                const isRightOption = idx === currentQuestion.correctIndex;

                let btnStyle =
                  'border-neutral-200 bg-white text-neutral-800 hover:border-neutral-400 hover:bg-neutral-50';

                if (hasAnsweredCurrent) {
                  if (isRightOption) {
                    btnStyle = 'border-emerald-500 bg-emerald-50 text-emerald-900';
                  } else if (isSelected) {
                    btnStyle = 'border-red-500 bg-red-50 text-red-900';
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
                    className={`w-full text-left px-4 py-3 rounded-xl border text-sm font-medium flex items-center justify-between gap-3 transition-colors ${
                      hasAnsweredCurrent ? 'cursor-default' : 'cursor-pointer'
                    } ${btnStyle}`}
                  >
                    <span className="flex items-center gap-3">
                      <span className="w-6 h-6 rounded-lg border border-current/25 flex items-center justify-center text-xs font-semibold shrink-0 font-mono">
                        {String.fromCharCode(65 + idx)}
                      </span>
                      <span>{option}</span>
                    </span>
                    {hasAnsweredCurrent && isRightOption && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                    {hasAnsweredCurrent && isSelected && !isRightOption && (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>

            {hasAnsweredCurrent && (
              <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-neutral-900">
                    {isAnswerCorrect(currentQuestion, selectedAnswer) ? 'Correct' : 'Not quite'}
                  </p>
                  <p className="text-xs text-neutral-600">{currentQuestion.explanation}</p>
                </div>
                <button
                  type="button"
                  onClick={handleNext}
                  className="px-4 py-2 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 transition-colors shrink-0 cursor-pointer"
                >
                  {currentIndex + 1 < questions.length ? 'Next Question' : 'See Results'}
                </button>
              </div>
            )}
          </section>
        ) : (
          <section
            aria-label="Quiz results"
            className="bg-white border border-neutral-200 rounded-2xl p-6 space-y-6"
          >
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-neutral-100 pb-5">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-700">
                  <Award className="w-6 h-6" />
                </div>
                <div>
                  <h2 className="text-xl font-semibold text-neutral-900 font-mono tabular-nums">
                    {timedOut ? 'Time Expired — ' : ''}Quiz Complete: {summary.percentage}%
                  </h2>
                  <p className="text-sm text-neutral-600">
                    You answered {summary.totalCorrect} out of {summary.totalQuestions} questions correctly.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRetake}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                Retake Quiz
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {Object.entries(summary.byCategory)
                .filter(([, score]) => score.total > 0)
                .map(([catName, score]) => (
                  <div key={catName} className="rounded-xl border border-neutral-200 bg-neutral-50 p-4">
                    <p className="text-xs font-medium text-neutral-500 capitalize">{catName}</p>
                    <p className="text-lg font-semibold text-neutral-900 font-mono tabular-nums mt-0.5">
                      {score.correct} / {score.total}
                    </p>
                  </div>
                ))}
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-neutral-900">Answer Review</h3>
              <div className="space-y-2.5">
                {questions.map((q, index) => {
                  const chosen = answers[q.id];
                  const correct = isAnswerCorrect(q, chosen);
                  return (
                    <div
                      key={q.id}
                      className="rounded-xl border border-neutral-200 p-4 space-y-1.5 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-neutral-900">
                          {index + 1}. {q.prompt}
                        </span>
                        <span
                          className={`font-medium shrink-0 ${
                            correct ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {correct ? 'Correct' : 'Missed'}
                        </span>
                      </div>
                      <p className="text-neutral-600">
                        Correct answer: <span className="font-medium text-neutral-800">{q.options[q.correctIndex]}</span>
                      </p>
                      <p className="text-neutral-500">{q.explanation}</p>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
