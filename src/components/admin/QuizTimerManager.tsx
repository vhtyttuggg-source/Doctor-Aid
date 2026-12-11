import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  Clock,
  Download,
  FileUp,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Users,
} from 'lucide-react';
import type { QuizQuestion } from '../../data/basicsCommunitiesQuiz';
import type { AdminMediaItem } from '../../services/accessService';
import {
  DEFAULT_QUIZ_CONFIG,
  formatSecondsMMSS,
  parseCategoryQuizImportText,
  validateAndNormalizeQuizConfig,
  type QuizConfig,
  type QuizTimerMode,
} from '../../utils/quizConfig';

interface QuizTimerManagerProps {
  quizConfig: QuizConfig;
  sounds: AdminMediaItem[];
  isSaving: boolean;
  onSaveQuiz: (nextConfig: Omit<QuizConfig, 'updatedAt'>) => Promise<void>;
}

type QuestionBankTab = 'basics' | 'communities' | 'other';
type UploadMergeMode = 'replace' | 'append';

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
  const [timerEnabled, setTimerEnabled] = useState(quizConfig.timerEnabled);
  const [timerMode, setTimerMode] = useState<QuizTimerMode>(quizConfig.timerMode);
  const [timerSeconds, setTimerSeconds] = useState(quizConfig.timerSeconds);
  const [timerSoundUrl, setTimerSoundUrl] = useState<string | null>(quizConfig.timerSoundUrl);
  const [questions, setQuestions] = useState<QuizQuestion[]>(quizConfig.questions);

  const [activeBankTab, setActiveBankTab] = useState<QuestionBankTab>('basics');
  const [basicsMergeMode, setBasicsMergeMode] = useState<UploadMergeMode>('replace');
  const [communitiesMergeMode, setCommunitiesMergeMode] = useState<UploadMergeMode>('replace');

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    setTitle(quizConfig.title);
    setDescription(quizConfig.description);
    setTimerEnabled(quizConfig.timerEnabled);
    setTimerMode(quizConfig.timerMode);
    setTimerSeconds(quizConfig.timerSeconds);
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

  const displayedQuestions =
    activeBankTab === 'basics'
      ? basicsQuestions
      : activeBankTab === 'communities'
        ? communitiesQuestions
        : otherQuestions;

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

      const mergeMode =
        targetCategory === 'basics' ? basicsMergeMode : communitiesMergeMode;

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
      setIsDirty(true);
      const label = targetCategory === 'basics' ? 'Basic Questions' : 'Community Questions';
      setNotice(
        `${mergeMode === 'replace' ? 'Replaced' : 'Added'} ${parsed.questions.length} ${label} from ${file.name}. Click "Save Quiz & Timer" to publish.`,
      );
    } catch {
      setError('Failed to read the selected file.');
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
    a.download = `${targetCategory}-questions-template.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleAddQuestion = (targetCategory: 'basics' | 'communities') => {
    markDirty();
    setActiveBankTab(targetCategory);
    setQuestions((prev) => [
      ...prev,
      {
        id: `${targetCategory}-${Date.now().toString(36)}`,
        category: targetCategory,
        prompt: '',
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctIndex: 0,
        explanation: '',
      },
    ]);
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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const candidate: Omit<QuizConfig, 'updatedAt'> = {
      title,
      description,
      timerEnabled,
      timerMode,
      timerSeconds,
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
        timerSoundUrl: validation.config.timerSoundUrl,
        questions: validation.config.questions,
      });
      setIsDirty(false);
      setNotice('Basic & Community quiz papers and timer settings published.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save quiz settings.');
    }
  };

  const handleResetDefault = () => {
    markDirty();
    setTitle(DEFAULT_QUIZ_CONFIG.title);
    setDescription(DEFAULT_QUIZ_CONFIG.description);
    setTimerEnabled(DEFAULT_QUIZ_CONFIG.timerEnabled);
    setTimerMode(DEFAULT_QUIZ_CONFIG.timerMode);
    setTimerSeconds(DEFAULT_QUIZ_CONFIG.timerSeconds);
    setTimerSoundUrl(DEFAULT_QUIZ_CONFIG.timerSoundUrl);
    setQuestions(DEFAULT_QUIZ_CONFIG.questions);
    setNotice('Default Basic & Community questions loaded. Click "Save Quiz & Timer" to publish.');
  };

  const durationMinutes = Math.floor(timerSeconds / 60);
  const durationRemainingSecs = timerSeconds % 60;

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">Quiz Papers &amp; Timer</h2>
          <p className="text-xs text-neutral-500">
            Manage and upload Basic Questions and Community Questions separately, and enforce countdown timer settings.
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
            {isDirty ? 'Save Quiz & Timer*' : 'Save Quiz & Timer'}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
          {error}
        </p>
      )}

      {notice && (
        <p role="status" className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
          {notice}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <Clock className="w-4 h-4 text-red-600" />
              <span>Countdown Timer Settings</span>
            </div>
            <span className="font-mono tabular-nums text-sm font-semibold text-neutral-900">
              {timerEnabled ? formatSecondsMMSS(timerSeconds) : 'Off'}
            </span>
          </div>

          <label className="flex items-center justify-between gap-3 py-2 border-y border-neutral-100 cursor-pointer">
            <div>
              <span className="block text-sm font-medium text-neutral-900">Enable Quiz Timer</span>
              <span className="block text-xs text-neutral-500">
                Enforces strict deadline countdown across refreshes and auto-submits at 00:00.
              </span>
            </div>
            <input
              type="checkbox"
              checked={timerEnabled}
              onChange={(e) => {
                markDirty();
                setTimerEnabled(e.target.checked);
              }}
              className="h-4 w-4 accent-red-600 cursor-pointer"
            />
          </label>

          <div className="space-y-3">
            <div>
              <span className="block text-xs font-medium text-neutral-700 mb-1.5">Timer Mode</span>
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-neutral-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    markDirty();
                    setTimerMode('per_quiz');
                  }}
                  className={`py-1.5 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    timerMode === 'per_quiz'
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  Total Quiz Time
                </button>
                <button
                  type="button"
                  onClick={() => {
                    markDirty();
                    setTimerMode('per_question');
                  }}
                  className={`py-1.5 px-3 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    timerMode === 'per_question'
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  Per Question
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="timer-minutes" className="block text-xs font-medium text-neutral-700 mb-1">
                  Minutes
                </label>
                <input
                  id="timer-minutes"
                  type="number"
                  min={0}
                  max={120}
                  value={durationMinutes}
                  onChange={(e) => {
                    const mins = Math.max(0, Math.min(120, Number(e.target.value) || 0));
                    const nextTotal = Math.max(5, Math.min(7200, mins * 60 + durationRemainingSecs));
                    markDirty();
                    setTimerSeconds(nextTotal);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm font-mono tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
              <div>
                <label htmlFor="timer-seconds" className="block text-xs font-medium text-neutral-700 mb-1">
                  Seconds
                </label>
                <input
                  id="timer-seconds"
                  type="number"
                  min={0}
                  max={59}
                  value={durationRemainingSecs}
                  onChange={(e) => {
                    const secs = Math.max(0, Math.min(59, Number(e.target.value) || 0));
                    const nextTotal = Math.max(5, Math.min(7200, durationMinutes * 60 + secs));
                    markDirty();
                    setTimerSeconds(nextTotal);
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm font-mono tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { label: '30s', seconds: 30 },
                { label: '1m', seconds: 60 },
                { label: '3m', seconds: 180 },
                { label: '5m', seconds: 300 },
                { label: '10m', seconds: 600 },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setTimerEnabled(true);
                    setTimerSeconds(preset.seconds);
                  }}
                  className={`px-2.5 py-1 rounded-md border text-xs font-mono tabular-nums cursor-pointer ${
                    timerSeconds === preset.seconds && timerEnabled
                      ? 'border-neutral-900 bg-neutral-900 text-white'
                      : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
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
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-neutral-900">General Quiz Header</h3>
            <p className="text-xs text-neutral-500">
              Shown above both the Basic Questions and Community Questions assessment papers.
            </p>
          </div>

          <div className="space-y-3">
            <div>
              <label htmlFor="quiz-title" className="block text-xs font-medium text-neutral-700 mb-1">
                Quiz Title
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
              <label htmlFor="quiz-desc" className="block text-xs font-medium text-neutral-700 mb-1">
                Description
              </label>
              <textarea
                id="quiz-desc"
                rows={3}
                value={description}
                onChange={(e) => {
                  markDirty();
                  setDescription(e.target.value);
                }}
                maxLength={400}
                placeholder="Optional instructions shown to learners..."
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 border border-neutral-200 rounded-xl divide-x divide-neutral-200 bg-neutral-50">
            <div className="p-3.5">
              <p className="text-xs text-neutral-500">Basic Questions</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                {basicsQuestions.length}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-xs text-neutral-500">Community Questions</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                {communitiesQuestions.length}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-red-600" />
              <h3 className="text-sm font-semibold text-neutral-900">
                Upload Basic Questions
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => downloadCategorySample('basics', 'json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Basic JSON
              </button>
              <button
                type="button"
                onClick={() => downloadCategorySample('basics', 'csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Basic CSV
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
              Replace Basic Bank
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
              Add to Basic Bank
            </button>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-neutral-300 rounded-xl p-5 bg-neutral-50 hover:bg-neutral-100/70 transition-colors cursor-pointer text-center">
            <FileUp className="w-5 h-5 text-red-600" />
            <span className="text-xs font-medium text-neutral-900">
              Upload Basic Questions file (.json or .csv)
            </span>
            <span className="text-[11px] text-neutral-500">
              Only updates Basic Questions · Community Questions remain untouched
            </span>
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              onChange={(e) => void handleUploadCategoryFile(e, 'basics')}
              className="sr-only"
            />
          </label>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-red-600" />
              <h3 className="text-sm font-semibold text-neutral-900">
                Upload Community Questions
              </h3>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => downloadCategorySample('communities', 'json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Community JSON
              </button>
              <button
                type="button"
                onClick={() => downloadCategorySample('communities', 'csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Community CSV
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
              Replace Community Bank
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
              Add to Community Bank
            </button>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-neutral-300 rounded-xl p-5 bg-neutral-50 hover:bg-neutral-100/70 transition-colors cursor-pointer text-center">
            <FileUp className="w-5 h-5 text-red-600" />
            <span className="text-xs font-medium text-neutral-900">
              Upload Community Questions file (.json or .csv)
            </span>
            <span className="text-[11px] text-neutral-500">
              Only updates Community Questions · Basic Questions remain untouched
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
                <BookOpen className="w-3.5 h-3.5 text-red-600" />
                Basic Questions (<span className="font-mono tabular-nums">{basicsQuestions.length}</span>)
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
                <Users className="w-3.5 h-3.5 text-red-600" />
                Community Questions (<span className="font-mono tabular-nums">{communitiesQuestions.length}</span>)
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
            <button
              type="button"
              onClick={() => handleAddQuestion('basics')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Basic Question
            </button>
            <button
              type="button"
              onClick={() => handleAddQuestion('communities')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Community Question
            </button>
          </div>
        </div>

        {displayedQuestions.length === 0 ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-8 text-center space-y-2">
            <p className="text-sm font-medium text-neutral-800">
              No {activeBankTab === 'basics' ? 'Basic' : activeBankTab === 'communities' ? 'Community' : 'Other'} questions yet
            </p>
            <p className="text-xs text-neutral-500">
              Upload a CSV/JSON file in the {activeBankTab === 'basics' ? 'Basic' : 'Community'} panel above or add a question directly.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-neutral-200">
            {displayedQuestions.map(({ q, index: qIdx }, listIdx) => (
              <div key={q.id} className="py-5 first:pt-2 last:pb-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono tabular-nums font-semibold text-neutral-500">
                      Q{listIdx + 1}
                    </span>
                    <select
                      value={q.category === 'communities' ? 'communities' : 'basics'}
                      onChange={(e) =>
                        handleUpdateQuestion(qIdx, {
                          category: e.target.value as 'basics' | 'communities',
                        })
                      }
                      aria-label={`Question ${listIdx + 1} paper bank`}
                      className="px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-medium text-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                    >
                      <option value="basics">Basic Questions</option>
                      <option value="communities">Community Questions</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveQuestion(qIdx)}
                    disabled={questions.length <= 1}
                    aria-label={`Remove question ${listIdx + 1}`}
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
                  aria-label={`Question ${listIdx + 1} prompt`}
                  maxLength={500}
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
                        aria-label={`Mark option ${optIdx + 1} as correct for question ${listIdx + 1}`}
                        className="h-4 w-4 accent-emerald-600 cursor-pointer shrink-0"
                      />
                      <input
                        type="text"
                        value={opt}
                        onChange={(e) => handleUpdateOption(qIdx, optIdx, e.target.value)}
                        placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                        aria-label={`Question ${listIdx + 1} option ${optIdx + 1}`}
                        maxLength={250}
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
                  aria-label={`Question ${listIdx + 1} explanation`}
                  maxLength={500}
                  className="w-full px-3 py-1.5 rounded-lg border border-neutral-200 text-xs text-neutral-600 focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </form>
  );
}

