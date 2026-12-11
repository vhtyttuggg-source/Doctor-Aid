import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Clock,
  Download,
  FileUp,
  Layers,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { QuizQuestion } from '../../data/basicsCommunitiesQuiz';
import type { AdminMediaItem } from '../../services/accessService';
import {
  DEFAULT_QUIZ_CONFIG,
  formatSecondsMMSS,
  getEffectivePaperTimer,
  parseAndClassifyQuizImportText,
  parseCategoryQuizImportText,
  validateAndNormalizeQuizConfig,
  type PaperTimerSettings,
  type QuizConfig,
} from '../../utils/quizConfig';

interface QuizTimerManagerProps {
  quizConfig: QuizConfig;
  sounds: AdminMediaItem[];
  isSaving: boolean;
  onSaveQuiz: (nextConfig: Omit<QuizConfig, 'updatedAt'>) => Promise<void>;
}

type QuestionBankTab = 'basics' | 'communities' | 'other';
type UploadMergeMode = 'replace' | 'append';

const QUESTIONS_PER_PAGE = 20;

const SAMPLE_BASICS_JSON = [
  {
    prompt: 'What is the best first step before participating in a new workspace?',
    options: [
      'Skip guidelines and post immediately',
      'Read the core guidelines and expectations',
      'Message every member individually',
      'Create multiple accounts',
    ],
    correctIndex: 1,
    explanation: 'Reading the core guidelines helps everyone stay aligned from day one.',
  },
];

const SAMPLE_COMMUNITIES_JSON = [
  {
    prompt: 'What is the most constructive way to handle a disagreement in a community thread?',
    options: [
      'Focus on ideas respectfully rather than attacking people',
      'Escalate with sarcasm until the other person leaves',
      'Rally others to pile on',
      'Change the topic to distract everyone',
    ],
    correctIndex: 0,
    explanation: 'Addressing ideas respectfully keeps discussions productive and welcoming.',
  },
];

const SAMPLE_BASICS_CSV = [
  'prompt,option1,option2,option3,option4,correctIndex,explanation',
  '"What is the best first step before participating?","Skip rules","Read core guidelines","Spam messages","Make extra accounts",1,"Reading core guidelines aligns expectations."',
].join('\n');

const SAMPLE_COMMUNITIES_CSV = [
  'prompt,option1,option2,option3,option4,correctIndex,explanation',
  '"How should disagreements be handled?","Focus on ideas respectfully","Escalate with sarcasm","Pile on others","Ignore everyone",0,"Focusing on ideas keeps discussions constructive."',
].join('\n');

export function QuizTimerManager({
  quizConfig,
  sounds,
  isSaving,
  onSaveQuiz,
}: QuizTimerManagerProps) {
  const [title, setTitle] = useState(quizConfig.title);
  const [description, setDescription] = useState(quizConfig.description);
  const [paper1Timer, setPaper1Timer] = useState<PaperTimerSettings>(() =>
    getEffectivePaperTimer(quizConfig, 'basics'),
  );
  const [paper2Timer, setPaper2Timer] = useState<PaperTimerSettings>(() =>
    getEffectivePaperTimer(quizConfig, 'communities'),
  );
  const [timerSoundUrl, setTimerSoundUrl] = useState<string | null>(quizConfig.timerSoundUrl);
  const [questions, setQuestions] = useState<QuizQuestion[]>(quizConfig.questions);

  const [activeBankTab, setActiveBankTab] = useState<QuestionBankTab>('basics');
  const [basicsMergeMode, setBasicsMergeMode] = useState<UploadMergeMode>('replace');
  const [communitiesMergeMode, setCommunitiesMergeMode] = useState<UploadMergeMode>('replace');
  const [combinedMergeMode, setCombinedMergeMode] = useState<UploadMergeMode>('replace');
  const [questionSearch, setQuestionSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    setTitle(quizConfig.title);
    setDescription(quizConfig.description);
    setPaper1Timer(getEffectivePaperTimer(quizConfig, 'basics'));
    setPaper2Timer(getEffectivePaperTimer(quizConfig, 'communities'));
    setTimerSoundUrl(quizConfig.timerSoundUrl);
    setQuestions(quizConfig.questions);
    setIsDirty(false);
  }, [quizConfig]);

  const markDirty = () => {
    setIsDirty(true);
    setNotice(null);
    setError(null);
  };

  const basicsQuestions = useMemo(
    () =>
      questions
        .map((q, index) => ({ q, index }))
        .filter(({ q }) => q.category.toLowerCase() === 'basics'),
    [questions],
  );

  const communitiesQuestions = useMemo(
    () =>
      questions
        .map((q, index) => ({ q, index }))
        .filter(({ q }) => q.category.toLowerCase() === 'communities'),
    [questions],
  );

  const otherQuestions = useMemo(
    () =>
      questions
        .map((q, index) => ({ q, index }))
        .filter(
          ({ q }) =>
            q.category.toLowerCase() !== 'basics' &&
            q.category.toLowerCase() !== 'communities',
        ),
    [questions],
  );

  const rawTabQuestions =
    activeBankTab === 'basics'
      ? basicsQuestions
      : activeBankTab === 'communities'
        ? communitiesQuestions
        : otherQuestions;

  const filteredTabQuestions = useMemo(() => {
    const qLower = questionSearch.trim().toLowerCase();
    if (!qLower) return rawTabQuestions;
    return rawTabQuestions.filter(({ q }) =>
      `${q.prompt} ${q.options.join(' ')} ${q.explanation}`.toLowerCase().includes(qLower),
    );
  }, [rawTabQuestions, questionSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredTabQuestions.length / QUESTIONS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedQuestions = useMemo(() => {
    const start = (safePage - 1) * QUESTIONS_PER_PAGE;
    return filteredTabQuestions.slice(start, start + QUESTIONS_PER_PAGE);
  }, [filteredTabQuestions, safePage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [activeBankTab, questionSearch]);

  const handleUploadCategoryFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    targetCategory: 'basics' | 'communities',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);

    try {
      const text = await file.text();
      const parsed = parseCategoryQuizImportText(text, targetCategory, file.name);
      if (!parsed.valid || !parsed.questions) {
        setError(parsed.error || 'Could not parse uploaded question file.');
        return;
      }

      const mergeMode = targetCategory === 'basics' ? basicsMergeMode : communitiesMergeMode;

      setQuestions((prev) => {
        if (mergeMode === 'append') {
          return [...prev, ...parsed.questions!];
        }
        const remainingOther = prev.filter(
          (item) => item.category.toLowerCase() !== targetCategory,
        );
        return targetCategory === 'basics'
          ? [...parsed.questions!, ...remainingOther]
          : [...remainingOther, ...parsed.questions!];
      });

      setActiveBankTab(targetCategory);
      setCurrentPage(1);
      setIsDirty(true);
      const label =
        targetCategory === 'basics'
          ? 'Paper 1 (Basic Questions)'
          : 'Paper 2 (Community Questions)';
      setNotice(
        `${mergeMode === 'replace' ? 'Loaded' : 'Added'} ${parsed.questions.length} questions into ${label} from ${file.name}. Click "Publish Quiz & Timer" to make them live.`,
      );
    } catch {
      setError('Failed to read the selected file.');
    }
  };

  const handleUploadCombinedClassifyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);

    try {
      const text = await file.text();
      const classified = parseAndClassifyQuizImportText(text, file.name);
      if (!classified.valid || (!classified.paper1Questions && !classified.paper2Questions)) {
        setError(classified.error || 'Could not parse combined question file.');
        return;
      }

      const p1 = classified.paper1Questions ?? [];
      const p2 = classified.paper2Questions ?? [];

      setQuestions((prev) => {
        if (combinedMergeMode === 'append') {
          return [...prev, ...p1, ...p2];
        }
        return [...p1, ...p2];
      });

      setActiveBankTab(p1.length > 0 ? 'basics' : 'communities');
      setCurrentPage(1);
      setIsDirty(true);
      const strategyText =
        classified.classificationMode === 'explicit_labels'
          ? 'classified by file paper/category labels'
          : 'grouped first half into Paper 1 & second half into Paper 2';
      setNotice(
        `Uploaded ${p1.length + p2.length} questions from ${file.name} (${strategyText}: ${p1.length} in Paper 1 · Basic, ${p2.length} in Paper 2 · Community). Click "Publish Quiz & Timer" to save.`,
      );
    } catch {
      setError('Failed to read the combined upload file.');
    }
  };

  const downloadCategorySample = (
    targetCategory: 'basics' | 'communities',
    kind: 'json' | 'csv',
  ) => {
    const content =
      targetCategory === 'basics'
        ? kind === 'json'
          ? JSON.stringify(SAMPLE_BASICS_JSON, null, 2)
          : SAMPLE_BASICS_CSV
        : kind === 'json'
          ? JSON.stringify(SAMPLE_COMMUNITIES_JSON, null, 2)
          : SAMPLE_COMMUNITIES_CSV;

    const blob = new Blob([content], {
      type: kind === 'json' ? 'application/json' : 'text/csv',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${targetCategory === 'basics' ? 'paper1-basic' : 'paper2-community'}-template.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleAddQuestion = (targetCategory: 'basics' | 'communities') => {
    markDirty();
    setActiveBankTab(targetCategory);
    setQuestions((prev) => [
      {
        id: `${targetCategory}-${Date.now().toString(36)}`,
        category: targetCategory,
        prompt: '',
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctIndex: 0,
        explanation: '',
      },
      ...prev,
    ]);
    setCurrentPage(1);
  };

  const handleUpdateQuestion = (index: number, patch: Partial<QuizQuestion>) => {
    markDirty();
    setQuestions((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, ...patch } : item)),
    );
  };

  const handleUpdateOption = (qIndex: number, optIndex: number, value: string) => {
    markDirty();
    setQuestions((prev) =>
      prev.map((item, idx) => {
        if (idx !== qIndex) return item;
        const nextOptions = [...item.options];
        nextOptions[optIndex] = value;
        return { ...item, options: nextOptions };
      }),
    );
  };

  const handleRemoveQuestion = (index: number) => {
    markDirty();
    setQuestions((prev) => prev.filter((_, idx) => idx !== index));
  };

  const publishConfig = async () => {
    setError(null);
    setNotice(null);

    const candidate: Omit<QuizConfig, 'updatedAt'> = {
      title,
      description,
      timerEnabled: paper1Timer.timerEnabled || paper2Timer.timerEnabled,
      timerMode: paper1Timer.timerMode,
      timerSeconds: paper1Timer.timerSeconds,
      paperTimers: {
        basics: paper1Timer,
        communities: paper2Timer,
      },
      timerSoundUrl,
      questions,
    };

    const validation = validateAndNormalizeQuizConfig(candidate);
    if (!validation.valid || !validation.config) {
      setError(validation.error || 'Please fix validation errors before saving.');
      return;
    }

    try {
      await onSaveQuiz({
        title: validation.config.title,
        description: validation.config.description,
        timerEnabled: validation.config.timerEnabled,
        timerMode: validation.config.timerMode,
        timerSeconds: validation.config.timerSeconds,
        paperTimers: validation.config.paperTimers,
        timerSoundUrl: validation.config.timerSoundUrl,
        questions: validation.config.questions,
      });
      setIsDirty(false);
      setNotice(
        `Published Paper 1 (${basicsQuestions.length} Basic) and Paper 2 (${communitiesQuestions.length} Community) with enforced paper timers.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quiz settings.');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await publishConfig();
  };

  const handleResetDefault = () => {
    markDirty();
    setTitle(DEFAULT_QUIZ_CONFIG.title);
    setDescription(DEFAULT_QUIZ_CONFIG.description);
    setPaper1Timer(getEffectivePaperTimer(DEFAULT_QUIZ_CONFIG, 'basics'));
    setPaper2Timer(getEffectivePaperTimer(DEFAULT_QUIZ_CONFIG, 'communities'));
    setTimerSoundUrl(DEFAULT_QUIZ_CONFIG.timerSoundUrl);
    setQuestions(DEFAULT_QUIZ_CONFIG.questions);
    setCurrentPage(1);
    setNotice('Default Paper 1 & Paper 2 questions loaded. Click "Publish Quiz & Timer" to save.');
  };

  const updateTimerDuration = (
    setter: React.Dispatch<React.SetStateAction<PaperTimerSettings>>,
    mins: number,
    secs: number,
  ) => {
    const safeMins = Math.max(0, Math.min(120, Number.isFinite(mins) ? mins : 0));
    const safeSecs = Math.max(0, Math.min(59, Number.isFinite(secs) ? secs : 0));
    const nextTotal = Math.max(5, Math.min(7200, safeMins * 60 + safeSecs));
    markDirty();
    setter((prev) => ({ ...prev, timerSeconds: nextTotal }));
  };

  const renderPaperTimerCard = (
    paperLabel: string,
    subtitle: string,
    accentClass: string,
    timerState: PaperTimerSettings,
    setter: React.Dispatch<React.SetStateAction<PaperTimerSettings>>,
    idPrefix: string,
    showCopyAction?: boolean,
  ) => {
    const mins = Math.floor(timerState.timerSeconds / 60);
    const secs = timerState.timerSeconds % 60;

    return (
      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <Clock className={`w-4 h-4 ${accentClass}`} />
              <span>{paperLabel}</span>
            </div>
            <p className="text-xs text-neutral-500 mt-0.5">{subtitle}</p>
          </div>
          <div className="flex items-center gap-2">
            {showCopyAction && (
              <button
                type="button"
                onClick={() => {
                  markDirty();
                  setPaper2Timer({ ...paper1Timer });
                }}
                className="px-2 py-1 rounded-md border border-neutral-200 text-[11px] font-medium text-neutral-600 hover:bg-neutral-50 whitespace-nowrap cursor-pointer"
              >
                Copy Paper 1
              </button>
            )}
            <span className="font-mono tabular-nums text-sm font-semibold text-neutral-900">
              {timerState.timerEnabled ? formatSecondsMMSS(timerState.timerSeconds) : 'Off'}
            </span>
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 py-2 border-y border-neutral-100 cursor-pointer">
          <div>
            <span className="block text-xs font-medium text-neutral-900">
              Enforce Paper Timer Law
            </span>
            <span className="block text-[11px] text-neutral-500">
              Deadline persists across refreshes and auto-submits at 00:00.
            </span>
          </div>
          <input
            type="checkbox"
            checked={timerState.timerEnabled}
            onChange={(e) => {
              markDirty();
              setter((prev) => ({ ...prev, timerEnabled: e.target.checked }));
            }}
            className="h-4 w-4 accent-red-600 cursor-pointer"
          />
        </label>

        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-neutral-100 rounded-lg">
            <button
              type="button"
              onClick={() => {
                markDirty();
                setter((prev) => ({ ...prev, timerMode: 'per_quiz' }));
              }}
              className={`py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                timerState.timerMode === 'per_quiz'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Total Paper Time
            </button>
            <button
              type="button"
              onClick={() => {
                markDirty();
                setter((prev) => ({ ...prev, timerMode: 'per_question' }));
              }}
              className={`py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                timerState.timerMode === 'per_question'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Per Question
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor={`${idPrefix}-minutes`}
                className="block text-xs font-medium text-neutral-700 mb-1"
              >
                Minutes
              </label>
              <input
                id={`${idPrefix}-minutes`}
                type="number"
                min={0}
                max={120}
                value={mins}
                onChange={(e) => updateTimerDuration(setter, Number(e.target.value), secs)}
                className="w-full px-3 py-1.5 rounded-lg border border-neutral-200 text-sm font-mono tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
            <div>
              <label
                htmlFor={`${idPrefix}-seconds`}
                className="block text-xs font-medium text-neutral-700 mb-1"
              >
                Seconds
              </label>
              <input
                id={`${idPrefix}-seconds`}
                type="number"
                min={0}
                max={59}
                value={secs}
                onChange={(e) => updateTimerDuration(setter, mins, Number(e.target.value))}
                className="w-full px-3 py-1.5 rounded-lg border border-neutral-200 text-sm font-mono tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {[
              { label: '1m', seconds: 60 },
              { label: '5m', seconds: 300 },
              { label: '10m', seconds: 600 },
              { label: '30m', seconds: 1800 },
              { label: '60m', seconds: 3600 },
            ].map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => {
                  markDirty();
                  setter((prev) => ({
                    ...prev,
                    timerEnabled: true,
                    timerSeconds: preset.seconds,
                  }));
                }}
                className={`px-2.5 py-1 rounded-md border text-xs font-mono tabular-nums cursor-pointer ${
                  timerState.timerSeconds === preset.seconds && timerState.timerEnabled
                    ? 'border-neutral-900 bg-neutral-900 text-white'
                    : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">
            Paper 1 (Basic) &amp; Paper 2 (Community) Manager
          </h2>
          <p className="text-xs text-neutral-500">
            Upload up to 2,000 questions per quiz, classify into Paper 1 or Paper 2, and enforce independent countdown timers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleResetDefault}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 bg-white text-neutral-700 text-xs font-medium hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Default
          </button>

          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {isDirty ? 'Publish Quiz & Timer*' : 'Publish Quiz & Timer'}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
          {error}
        </p>
      )}

      {notice && (
        <div
          role="status"
          className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3"
        >
          <span>{notice}</span>
          {isDirty && (
            <button
              type="button"
              disabled={isSaving}
              onClick={() => void publishConfig()}
              className="px-3 py-1 rounded-md bg-emerald-700 text-white font-medium hover:bg-emerald-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isSaving ? 'Publishing...' : 'Publish Now'}
            </button>
          )}
        </div>
      )}

      <div className="bg-white border border-neutral-200 rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-5 space-y-3">
          <div>
            <label htmlFor="quiz-title" className="block text-xs font-medium text-neutral-700 mb-1">
              Assessment Header Title
            </label>
            <input
              id="quiz-title"
              type="text"
              value={title}
              onChange={(e) => {
                markDirty();
                setTitle(e.target.value);
              }}
              maxLength={120}
              required
              className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
          <div>
            <label htmlFor="timer-sound-select" className="block text-xs font-medium text-neutral-700 mb-1">
              Timer Alert Sound
            </label>
            <select
              id="timer-sound-select"
              value={timerSoundUrl ?? ''}
              onChange={(e) => {
                markDirty();
                setTimerSoundUrl(e.target.value || null);
              }}
              className="w-full px-3 py-2 rounded-lg border border-neutral-200 bg-white text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            >
              <option value="">Built-in chime (default)</option>
              {sounds.map((s) => (
                <option key={s.id} value={s.url}>
                  Uploaded: {s.filename}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="lg:col-span-4">
          <label htmlFor="quiz-desc" className="block text-xs font-medium text-neutral-700 mb-1">
            Instructions Shown to Learners
          </label>
          <textarea
            id="quiz-desc"
            rows={4}
            value={description}
            onChange={(e) => {
              markDirty();
              setDescription(e.target.value);
            }}
            maxLength={400}
            placeholder="Optional instructions shown before selecting Paper 1 or Paper 2..."
            className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>

        <div className="lg:col-span-3 grid grid-cols-2 lg:grid-cols-1 border border-neutral-200 rounded-xl divide-x lg:divide-x-0 lg:divide-y divide-neutral-200 bg-neutral-50">
          <div className="p-3.5">
            <p className="text-xs text-slate-700 font-medium">Paper 1 · Basic</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
              {basicsQuestions.length} <span className="text-xs font-normal text-neutral-500">questions</span>
            </p>
          </div>
          <div className="p-3.5">
            <p className="text-xs text-emerald-700 font-medium">Paper 2 · Community</p>
            <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
              {communitiesQuestions.length} <span className="text-xs font-normal text-neutral-500">questions</span>
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {renderPaperTimerCard(
          'Paper 1 · Basic Questions Timer',
          'Enforced strictly when a learner opens Paper 1.',
          'text-slate-700',
          paper1Timer,
          setPaper1Timer,
          'paper1-timer',
        )}
        {renderPaperTimerCard(
          'Paper 2 · Community Questions Timer',
          'Enforced strictly when a learner opens Paper 2.',
          'text-emerald-700',
          paper2Timer,
          setPaper2Timer,
          'paper2-timer',
          true,
        )}
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Layers className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-neutral-900">
                Auto-Classify Combined Quiz File (Paper 1 &amp; Paper 2)
              </h3>
              <p className="text-xs text-neutral-500">
                Have one large JSON or CSV file (e.g. 260 questions)? Upload it once to classify explicit labels or split the first half into Paper 1 and second half into Paper 2.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCombinedMergeMode('replace')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  combinedMergeMode === 'replace'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                Replace Both
              </button>
              <button
                type="button"
                onClick={() => setCombinedMergeMode('append')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium cursor-pointer ${
                  combinedMergeMode === 'append'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                Add to Existing
              </button>
            </div>

            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 whitespace-nowrap shrink-0 cursor-pointer">
              <FileUp className="w-3.5 h-3.5" />
              Upload &amp; Classify File
              <input
                type="file"
                accept=".json,.csv,application/json,text/csv"
                onChange={(e) => void handleUploadCombinedClassifyFile(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-300 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-slate-700" />
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">
                  Paper 1 · Upload Basic Questions
                </h3>
                <p className="text-[11px] text-slate-600">First Paper Bank</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => downloadCategorySample('basics', 'json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Paper 1 JSON
              </button>
              <button
                type="button"
                onClick={() => downloadCategorySample('basics', 'csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Paper 1 CSV
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
            <button
              type="button"
              onClick={() => setBasicsMergeMode('replace')}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                basicsMergeMode === 'replace'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Replace Paper 1
            </button>
            <button
              type="button"
              onClick={() => setBasicsMergeMode('append')}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                basicsMergeMode === 'append'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Add to Paper 1
            </button>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-slate-300 rounded-xl p-5 bg-slate-50/60 hover:bg-slate-100/70 transition-colors cursor-pointer text-center">
            <FileUp className="w-5 h-5 text-slate-700" />
            <span className="text-xs font-medium text-neutral-900">
              Upload First File to Paper 1 (.json or .csv)
            </span>
            <span className="text-[11px] text-neutral-500">
              Supports up to 2,000 questions · Paper 2 (Community) stays untouched
            </span>
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              onChange={(e) => void handleUploadCategoryFile(e, 'basics')}
              className="sr-only"
            />
          </label>
        </div>

        <div className="bg-white border border-emerald-300 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-emerald-700" />
              <div>
                <h3 className="text-sm font-semibold text-neutral-900">
                  Paper 2 · Upload Community Questions
                </h3>
                <p className="text-[11px] text-emerald-700">Second Paper Bank</p>
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => downloadCategorySample('communities', 'json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Paper 2 JSON
              </button>
              <button
                type="button"
                onClick={() => downloadCategorySample('communities', 'csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Paper 2 CSV
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
            <button
              type="button"
              onClick={() => setCommunitiesMergeMode('replace')}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                communitiesMergeMode === 'replace'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Replace Paper 2
            </button>
            <button
              type="button"
              onClick={() => setCommunitiesMergeMode('append')}
              className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                communitiesMergeMode === 'append'
                  ? 'bg-white text-neutral-900 shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900'
              }`}
            >
              Add to Paper 2
            </button>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-emerald-300 rounded-xl p-5 bg-emerald-50/50 hover:bg-emerald-50 transition-colors cursor-pointer text-center">
            <FileUp className="w-5 h-5 text-emerald-700" />
            <span className="text-xs font-medium text-neutral-900">
              Upload Second File to Paper 2 (.json or .csv)
            </span>
            <span className="text-[11px] text-neutral-500">
              Supports up to 2,000 questions · Paper 1 (Basic) stays untouched
            </span>
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              onChange={(e) => void handleUploadCategoryFile(e, 'communities')}
              className="sr-only"
            />
          </label>
        </div>
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              <button
                type="button"
                onClick={() => setActiveBankTab('basics')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeBankTab === 'basics'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5 text-slate-700" />
                Paper 1: Basic (<span className="font-mono tabular-nums">{basicsQuestions.length}</span>)
              </button>
              <button
                type="button"
                onClick={() => setActiveBankTab('communities')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeBankTab === 'communities'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                <Users className="w-3.5 h-3.5 text-emerald-700" />
                Paper 2: Community (<span className="font-mono tabular-nums">{communitiesQuestions.length}</span>)
              </button>
              {otherQuestions.length > 0 && (
                <button
                  type="button"
                  onClick={() => setActiveBankTab('other')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeBankTab === 'other'
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  Other (<span className="font-mono tabular-nums">{otherQuestions.length}</span>)
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={questionSearch}
                onChange={(e) => setQuestionSearch(e.target.value)}
                placeholder="Search this paper..."
                aria-label="Search questions in active paper"
                className="pl-8 pr-3 py-1.5 w-48 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <button
              type="button"
              onClick={() => handleAddQuestion('basics')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Paper 1
            </button>
            <button
              type="button"
              onClick={() => handleAddQuestion('communities')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Paper 2
            </button>
          </div>
        </div>

        {filteredTabQuestions.length === 0 ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-8 text-center space-y-2">
            <p className="text-sm font-medium text-neutral-800">
              {questionSearch.trim()
                ? 'No questions match your search'
                : `No ${activeBankTab === 'basics' ? 'Paper 1 (Basic)' : activeBankTab === 'communities' ? 'Paper 2 (Community)' : 'Other'} questions yet`}
            </p>
            <p className="text-xs text-neutral-500">
              {questionSearch.trim()
                ? 'Clear the search box to inspect all questions in this paper.'
                : `Upload a CSV/JSON file into ${activeBankTab === 'basics' ? 'Paper 1' : 'Paper 2'} above or add a question directly.`}
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-neutral-200">
              {paginatedQuestions.map(({ q, index: qIdx }, pageOffset) => {
                const displayNumber = (safePage - 1) * QUESTIONS_PER_PAGE + pageOffset + 1;
                return (
                  <div key={q.id} className="py-5 first:pt-2 last:pb-0 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-mono tabular-nums font-semibold text-neutral-500">
                          {activeBankTab === 'basics' ? `P1 · Q${displayNumber}` : activeBankTab === 'communities' ? `P2 · Q${displayNumber}` : `Q${displayNumber}`}
                        </span>
                        <select
                          value={q.category === 'communities' ? 'communities' : 'basics'}
                          onChange={(e) =>
                            handleUpdateQuestion(qIdx, {
                              category: e.target.value as 'basics' | 'communities',
                            })
                          }
                          aria-label={`Question ${displayNumber} paper assignment`}
                          className="px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-medium text-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                        >
                          <option value="basics">Paper 1 · Basic Questions</option>
                          <option value="communities">Paper 2 · Community Questions</option>
                        </select>
                      </div>

                      <button
                        type="button"
                        onClick={() => handleRemoveQuestion(qIdx)}
                        disabled={questions.length <= 1}
                        aria-label={`Remove question ${displayNumber}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-30 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Remove
                      </button>
                    </div>

                    <input
                      type="text"
                      value={q.prompt}
                      onChange={(e) => handleUpdateQuestion(qIdx, { prompt: e.target.value })}
                      placeholder="Enter question prompt..."
                      aria-label={`Question ${displayNumber} prompt`}
                      maxLength={4000}
                      required
                      className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm font-medium text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt, optIdx) => (
                        <div key={`${q.id}-opt-${optIdx}`} className="flex items-center gap-2">
                          <input
                            type="radio"
                            name={`correct-${q.id}`}
                            checked={q.correctIndex === optIdx}
                            onChange={() => handleUpdateQuestion(qIdx, { correctIndex: optIdx })}
                            aria-label={`Mark option ${optIdx + 1} as correct for question ${displayNumber}`}
                            className="h-4 w-4 accent-emerald-600 cursor-pointer shrink-0"
                          />
                          <input
                            type="text"
                            value={opt}
                            onChange={(e) => handleUpdateOption(qIdx, optIdx, e.target.value)}
                            placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                            aria-label={`Question ${displayNumber} option ${optIdx + 1}`}
                            maxLength={1000}
                            required
                            className="flex-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                          />
                        </div>
                      ))}
                    </div>

                    <input
                      type="text"
                      value={q.explanation}
                      onChange={(e) => handleUpdateQuestion(qIdx, { explanation: e.target.value })}
                      placeholder="Explanation shown after answering..."
                      aria-label={`Question ${displayNumber} explanation`}
                      maxLength={2000}
                      className="w-full px-3 py-1.5 rounded-lg border border-neutral-200 text-xs text-neutral-600 focus:outline-none focus:ring-2 focus:ring-red-500"
                    />
                  </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="pt-4 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-neutral-500 font-mono tabular-nums">
                  Showing {(safePage - 1) * QUESTIONS_PER_PAGE + 1}–
                  {Math.min(safePage * QUESTIONS_PER_PAGE, filteredTabQuestions.length)} of{' '}
                  {filteredTabQuestions.length}
                </span>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-md border border-neutral-200 bg-white text-neutral-800 font-medium hover:bg-neutral-50 disabled:opacity-40 cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="font-mono tabular-nums text-neutral-700">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-md border border-neutral-200 bg-white text-neutral-800 font-medium hover:bg-neutral-50 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </form>
  );
}
