import { useEffect, useState } from 'react';
import {
  Clock,
  Download,
  FileUp,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from 'lucide-react';
import type { QuizQuestion } from '../../data/basicsCommunitiesQuiz';
import type { AdminMediaItem } from '../../services/accessService';
import {
  DEFAULT_QUIZ_CONFIG,
  formatSecondsMMSS,
  parseQuizImportText,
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

const SAMPLE_JSON = {
  title: 'Basics & Communities Quiz',
  description: 'Review core guidelines and community norms before participating.',
  timerEnabled: true,
  timerMode: 'per_quiz',
  timerSeconds: 300,
  questions: [
    {
      id: 'sample-1',
      category: 'basics',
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
  ],
};

const SAMPLE_CSV = [
  'category,prompt,option1,option2,option3,option4,correctIndex,explanation',
  'basics,"What is the best first step before participating?","Skip rules","Read core guidelines","Spam messages","Make extra accounts",1,"Reading core guidelines aligns expectations."',
  'communities,"How should disagreements be handled?","Focus on ideas respectfully","Escalate with sarcasm","Pile on others","Ignore everyone",0,"Focusing on ideas keeps discussions constructive."',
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

  const handleUploadQuizFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);

    try {
      const text = await file.text();
      const parsed = parseQuizImportText(text, file.name);
      if (!parsed.valid || !parsed.partial) {
        setError(parsed.error || 'Could not parse uploaded quiz file.');
        return;
      }

      if (parsed.partial.title) setTitle(parsed.partial.title);
      if (parsed.partial.description !== undefined) setDescription(parsed.partial.description);
      if (parsed.partial.timerEnabled !== undefined) setTimerEnabled(parsed.partial.timerEnabled);
      if (parsed.partial.timerMode !== undefined) setTimerMode(parsed.partial.timerMode);
      if (parsed.partial.timerSeconds !== undefined) setTimerSeconds(parsed.partial.timerSeconds);
      setQuestions(parsed.partial.questions);
      setIsDirty(true);
      setNotice(
        `Loaded ${parsed.partial.questions.length} question(s) from ${file.name}. Click "Save Quiz & Timer" to publish.`,
      );
    } catch {
      setError('Failed to read the selected file.');
    }
  };

  const downloadSample = (kind: 'json' | 'csv') => {
    const content = kind === 'json' ? JSON.stringify(SAMPLE_JSON, null, 2) : SAMPLE_CSV;
    const blob = new Blob([content], {
      type: kind === 'json' ? 'application/json' : 'text/csv',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `quiz-template.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleAddQuestion = () => {
    markDirty();
    setQuestions((prev) => [
      ...prev,
      {
        id: `q-${Date.now().toString(36)}`,
        category: 'basics',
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
      setNotice('Quiz and timer settings published to approved users.');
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
    setNotice('Default quiz loaded into editor. Click "Save Quiz & Timer" to publish.');
  };

  const durationMinutes = Math.floor(timerSeconds / 60);
  const durationRemainingSecs = timerSeconds % 60;

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">Quiz Upload & Timer</h2>
          <p className="text-xs text-neutral-500">
            Upload a JSON or CSV quiz, edit questions directly, and configure the quiz countdown timer.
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
                Automatically advances or submits when countdown reaches 00:00.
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
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <FileUp className="w-4 h-4 text-red-600" />
              <span>Upload Quiz File (JSON or CSV)</span>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => downloadSample('json')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Sample JSON
              </button>
              <button
                type="button"
                onClick={() => downloadSample('csv')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 cursor-pointer"
              >
                <Download className="w-3 h-3" />
                Sample CSV
              </button>
            </div>
          </div>

          <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-neutral-300 rounded-xl p-5 bg-neutral-50 hover:bg-neutral-100/70 transition-colors cursor-pointer text-center">
            <FileUp className="w-5 h-5 text-neutral-500" />
            <span className="text-xs font-medium text-neutral-800">
              Choose a `.json` or `.csv` quiz file to import questions
            </span>
            <span className="text-[11px] text-neutral-500">
              CSV columns: category, prompt, option1, option2, option3, option4, correctIndex (0-3), explanation
            </span>
            <input
              type="file"
              accept=".json,.csv,application/json,text/csv"
              onChange={handleUploadQuizFile}
              className="sr-only"
            />
          </label>

          <div className="space-y-3 pt-1">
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
              <input
                id="quiz-desc"
                type="text"
                value={description}
                onChange={(e) => {
                  markDirty();
                  setDescription(e.target.value);
                }}
                maxLength={400}
                placeholder="Optional instructions shown above quiz..."
                className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">
              Questions (<span className="font-mono tabular-nums">{questions.length}</span>)
            </h3>
            <p className="text-xs text-neutral-500">
              Edit prompts, categories, answer options, and select the correct answer for each question.
            </p>
          </div>

          <button
            type="button"
            onClick={handleAddQuestion}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Question
          </button>
        </div>

        <div className="divide-y divide-neutral-200">
          {questions.map((q, qIdx) => (
            <div key={q.id} className="py-5 first:pt-2 last:pb-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono tabular-nums font-semibold text-neutral-500">
                    Q{qIdx + 1}
                  </span>
                  <input
                    type="text"
                    value={q.category}
                    onChange={(e) => handleUpdateQuestion(qIdx, { category: e.target.value })}
                    aria-label={`Question ${qIdx + 1} category`}
                    placeholder="category"
                    maxLength={40}
                    className="px-2.5 py-1 rounded-md border border-neutral-200 text-xs text-neutral-800 w-36 focus:outline-none focus:ring-2 focus:ring-red-500"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => handleRemoveQuestion(qIdx)}
                  disabled={questions.length <= 1}
                  aria-label={`Remove question ${qIdx + 1}`}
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
                aria-label={`Question ${qIdx + 1} prompt`}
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
                      aria-label={`Mark option ${optIdx + 1} as correct for question ${qIdx + 1}`}
                      className="h-4 w-4 accent-emerald-600 cursor-pointer shrink-0"
                    />
                    <input
                      type="text"
                      value={opt}
                      onChange={(e) => handleUpdateOption(qIdx, optIdx, e.target.value)}
                      placeholder={`Option ${String.fromCharCode(65 + optIdx)}`}
                      aria-label={`Question ${qIdx + 1} option ${optIdx + 1}`}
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
                aria-label={`Question ${qIdx + 1} explanation`}
                maxLength={500}
                className="w-full px-3 py-1.5 rounded-lg border border-neutral-200 text-xs text-neutral-600 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>
          ))}
        </div>
      </div>
    </form>
  );
}
