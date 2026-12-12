import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Clock,
  Download,
  Eye,
  EyeOff,
  FileUp,
  Layers,
  Loader2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Users,
} from 'lucide-react';
import type { QuizPaperGroup, QuizQuestion } from '../../data/basicsCommunitiesQuiz';
import type { AdminMediaItem } from '../../services/accessService';
import {
  ALL_PAPER_SLOT_KEYS,
  DEFAULT_ACTIVE_PAPER_SLOTS,
  DEFAULT_QUIZ_CONFIG,
  formatSecondsMMSS,
  getEffectiveActivePaperSlots,
  getEffectivePaperTimer,
  parseCombinedMultiPaperImportText,
  parsePaperQuizImportText,
  summarizeActivePapers,
  validateAndNormalizeQuizConfig,
  type ActivePaperSlotSettings,
  type PaperSlotKey,
  type PaperTimerSettings,
  type QuizCategoryStrategy,
  type QuizConfig,
} from '../../utils/quizConfig';
import { getQuestionPaperGroup } from '../../utils/quizEngine';

interface QuizTimerManagerProps {
  quizConfig: QuizConfig;
  sounds: AdminMediaItem[];
  isSaving: boolean;
  onSaveQuiz: (nextConfig: Omit<QuizConfig, 'updatedAt'>) => Promise<void>;
}

type PaperTab = 'all' | QuizPaperGroup;
type CategoryFilterTab = 'all' | 'basics' | 'communities';
type UploadMergeMode = 'replace' | 'append';

const QUESTIONS_PER_PAGE = 20;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

const UPLOAD_SECTIONS: Array<{
  category: 'basics' | 'communities';
  heading: string;
  description: string;
  accentClass: string;
  borderClass: string;
  bgClass: string;
  cards: Array<{
    paper: QuizPaperGroup;
    title: string;
    subtitle: string;
    samplePrefix: string;
  }>;
}> = [
  {
    category: 'basics',
    heading: 'Basic Questions Bank · CSV & JSON Upload',
    description:
      'Upload separate CSV or JSON files strictly for Basic Paper 1, Basic Paper 2, and Basic Paper 3 (Classical).',
    accentClass: 'text-slate-800',
    borderClass: 'border-slate-300',
    bgClass: 'bg-slate-50/70 hover:bg-slate-100/70',
    cards: [
      {
        paper: 'paper1',
        title: 'Basic · Paper 1',
        subtitle: 'First Basic Exam Paper (CSV / JSON)',
        samplePrefix: 'basic-paper1',
      },
      {
        paper: 'paper2',
        title: 'Basic · Paper 2',
        subtitle: 'Second Basic Exam Paper (CSV / JSON)',
        samplePrefix: 'basic-paper2',
      },
      {
        paper: 'classical',
        title: 'Basic · Paper 3 (Classical)',
        subtitle: 'Third / Classical Basic Paper (CSV / JSON)',
        samplePrefix: 'basic-paper3-classical',
      },
    ],
  },
  {
    category: 'communities',
    heading: 'Community Questions Bank · CSV & JSON Upload',
    description:
      'Upload separate CSV or JSON files strictly for Community Paper 1, Community Paper 2, and Community Paper 3 (Classical).',
    accentClass: 'text-emerald-700',
    borderClass: 'border-emerald-300',
    bgClass: 'bg-emerald-50/60 hover:bg-emerald-50',
    cards: [
      {
        paper: 'paper1',
        title: 'Community · Paper 1',
        subtitle: 'First Community Exam Paper (CSV / JSON)',
        samplePrefix: 'community-paper1',
      },
      {
        paper: 'paper2',
        title: 'Community · Paper 2',
        subtitle: 'Second Community Exam Paper (CSV / JSON)',
        samplePrefix: 'community-paper2',
      },
      {
        paper: 'classical',
        title: 'Community · Paper 3 (Classical)',
        subtitle: 'Third / Classical Community Paper (CSV / JSON)',
        samplePrefix: 'community-paper3-classical',
      },
    ],
  },
];

function createSampleJsonForSlot(paper: QuizPaperGroup, category: 'basics' | 'communities') {
  const paperName =
    paper === 'paper1' ? 'Paper 1' : paper === 'paper2' ? 'Paper 2' : 'Paper 3 (Classical)';
  if (category === 'basics') {
    return [
      {
        paper,
        category: 'basics' as const,
        prompt: `${paperName} · Basic question example: Which principle ensures clear team handovers?`,
        options: [
          'SBAR communication',
          'Unstructured notes',
          'Delayed reporting',
          'Omitting allergies',
        ],
        correctIndex: 0,
        explanation:
          'Standardized SBAR ensures Situation, Background, Assessment, and Recommendation are clearly shared.',
      },
    ];
  }
  return [
    {
      paper,
      category: 'communities' as const,
      prompt: `${paperName} · Community question example: What strengthens community engagement?`,
      options: [
        'Top-down mandates only',
        'Shared norms, respectful feedback, and accessible resources',
        'Limiting information access',
        'Avoiding dialogue',
      ],
      correctIndex: 1,
      explanation:
        'Communities thrive when members have clear norms, respectful peer feedback, and open dialogue.',
    },
  ];
}

export function QuizTimerManager({
  quizConfig,
  sounds,
  isSaving,
  onSaveQuiz,
}: QuizTimerManagerProps) {
  const [title, setTitle] = useState(quizConfig.title);
  const [description, setDescription] = useState(quizConfig.description);

  const [paper1Timer, setPaper1Timer] = useState<PaperTimerSettings>(() => ({
    ...getEffectivePaperTimer(quizConfig, 'paper1'),
    timerEnabled: true,
  }));
  const [paper2Timer, setPaper2Timer] = useState<PaperTimerSettings>(() => ({
    ...getEffectivePaperTimer(quizConfig, 'paper2'),
    timerEnabled: true,
  }));
  const [classicalTimer, setClassicalTimer] = useState<PaperTimerSettings>(() => ({
    ...getEffectivePaperTimer(quizConfig, 'classical'),
    timerEnabled: true,
  }));

  const [timerSoundUrl, setTimerSoundUrl] = useState<string | null>(quizConfig.timerSoundUrl);
  const [questions, setQuestions] = useState<QuizQuestion[]>(quizConfig.questions);
  const [activePaperSlots, setActivePaperSlots] = useState<ActivePaperSlotSettings>(() =>
    getEffectiveActivePaperSlots(quizConfig),
  );

  const [activePaperTab, setActivePaperTab] = useState<PaperTab>('all');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilterTab>('all');
  const [questionSearch, setQuestionSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);

  const [combinedMergeMode, setCombinedMergeMode] = useState<UploadMergeMode>('replace');
  const [combinedCategoryStrategy, setCombinedCategoryStrategy] =
    useState<QuizCategoryStrategy>('auto');

  const [slotUploadModes, setSlotUploadModes] = useState<Record<PaperSlotKey, UploadMergeMode>>({
    'basics:paper1': 'replace',
    'basics:paper2': 'replace',
    'basics:classical': 'replace',
    'communities:paper1': 'replace',
    'communities:paper2': 'replace',
    'communities:classical': 'replace',
  });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [warningNote, setWarningNote] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const lastSyncedUpdatedAtRef = useRef(quizConfig.updatedAt);

  useEffect(() => {
    if (isDirty) return;
    if (quizConfig.updatedAt === lastSyncedUpdatedAtRef.current) return;
    lastSyncedUpdatedAtRef.current = quizConfig.updatedAt;
    setTitle(quizConfig.title);
    setDescription(quizConfig.description);
    setPaper1Timer({ ...getEffectivePaperTimer(quizConfig, 'paper1'), timerEnabled: true });
    setPaper2Timer({ ...getEffectivePaperTimer(quizConfig, 'paper2'), timerEnabled: true });
    setClassicalTimer({ ...getEffectivePaperTimer(quizConfig, 'classical'), timerEnabled: true });
    setTimerSoundUrl(quizConfig.timerSoundUrl);
    setQuestions(quizConfig.questions);
    setActivePaperSlots(getEffectiveActivePaperSlots(quizConfig));
    setIsDirty(false);
  }, [quizConfig, isDirty]);

  const markDirty = () => {
    setIsDirty(true);
    setNotice(null);
    setError(null);
  };

  const togglePaperActive = (paper: QuizPaperGroup) => {
    markDirty();
    setActivePaperSlots((prev) => {
      const anyActive = prev[`basics:${paper}`] || prev[`communities:${paper}`];
      const nextVal = !anyActive;
      return {
        ...prev,
        [`basics:${paper}`]: nextVal,
        [`communities:${paper}`]: nextVal,
      };
    });
  };

  const toggleSlotActive = (slotKey: PaperSlotKey) => {
    markDirty();
    setActivePaperSlots((prev) => ({
      ...prev,
      [slotKey]: !prev[slotKey],
    }));
  };

  const enableAllPapers = () => {
    markDirty();
    setActivePaperSlots({ ...DEFAULT_ACTIVE_PAPER_SLOTS });
  };

  const paperCounts = useMemo(() => {
    const counts: Record<QuizPaperGroup, { total: number; basics: number; communities: number }> = {
      paper1: { total: 0, basics: 0, communities: 0 },
      paper2: { total: 0, basics: 0, communities: 0 },
      classical: { total: 0, basics: 0, communities: 0 },
    };
    for (const q of questions) {
      const p = getQuestionPaperGroup(q);
      counts[p].total += 1;
      if (q.category.toLowerCase() === 'communities') counts[p].communities += 1;
      else counts[p].basics += 1;
    }
    return counts;
  }, [questions]);

  const totalBasicsCount =
    paperCounts.paper1.basics + paperCounts.paper2.basics + paperCounts.classical.basics;
  const totalCommunitiesCount =
    paperCounts.paper1.communities +
    paperCounts.paper2.communities +
    paperCounts.classical.communities;

  const filteredQuestions = useMemo(() => {
    const qLower = questionSearch.trim().toLowerCase();
    return questions
      .map((q, index) => ({ q, index, paperGroup: getQuestionPaperGroup(q) }))
      .filter(({ q, paperGroup }) => {
        if (activePaperTab !== 'all' && paperGroup !== activePaperTab) return false;
        const normalizedCat = q.category.toLowerCase() === 'communities' ? 'communities' : 'basics';
        if (categoryFilter !== 'all' && normalizedCat !== categoryFilter) return false;
        if (!qLower) return true;
        return `${q.questionNumber ?? ''} ${q.prompt} ${q.options.join(' ')} ${q.explanation}`
          .toLowerCase()
          .includes(qLower);
      });
  }, [questions, activePaperTab, categoryFilter, questionSearch]);

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / QUESTIONS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedQuestions = useMemo(() => {
    const start = (safePage - 1) * QUESTIONS_PER_PAGE;
    return filteredQuestions.slice(start, start + QUESTIONS_PER_PAGE);
  }, [filteredQuestions, safePage]);

  useEffect(() => {
    setCurrentPage(1);
  }, [activePaperTab, categoryFilter, questionSearch]);

  const handleUploadPaperSlotFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
    targetPaper: QuizPaperGroup,
    targetCategory: 'basics' | 'communities',
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);
    setWarningNote(null);

    if (file.size > MAX_IMPORT_BYTES) {
      setError('Uploaded question file exceeds the 10MB size limit.');
      return;
    }

    try {
      const text = await file.text();
      const slotKey: PaperSlotKey = `${targetCategory}:${targetPaper}`;
      const mergeMode = slotUploadModes[slotKey];
      const parsed = parsePaperQuizImportText(text, targetPaper, targetCategory, file.name, {
        strictCategory: true,
      });

      if (!parsed.valid || !parsed.questions) {
        setError(parsed.error || 'Could not parse uploaded question file.');
        return;
      }

      setQuestions((prev) => {
        if (mergeMode === 'append') {
          return [...prev, ...parsed.questions!];
        }
        const keptOthers = prev.filter((item) => {
          const itemPaper = getQuestionPaperGroup(item);
          const itemCat = item.category.toLowerCase() === 'communities' ? 'communities' : 'basics';
          return !(itemPaper === targetPaper && itemCat === targetCategory);
        });
        return [...keptOthers, ...parsed.questions!];
      });

      setActivePaperTab(targetPaper);
      setCategoryFilter(targetCategory);
      setCurrentPage(1);
      setIsDirty(true);

      const paperTitle =
        targetPaper === 'paper1'
          ? 'Paper 1'
          : targetPaper === 'paper2'
            ? 'Paper 2'
            : 'Paper 3 (Classical)';
      const catLabel = targetCategory === 'basics' ? 'Basic Questions' : 'Community Questions';
      setNotice(
        `${mergeMode === 'replace' ? 'Loaded' : 'Added'} ${parsed.questions.length} ${catLabel} into ${paperTitle} from ${file.name}. Click "Publish Now" to make them live.`,
      );
      if (parsed.warning) {
        setWarningNote(parsed.warning);
      }
    } catch {
      setError('Failed to read the selected file.');
    }
  };

  const handleUploadCombinedMultiPaperFile = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    setNotice(null);
    setWarningNote(null);

    if (file.size > MAX_IMPORT_BYTES) {
      setError('Uploaded combined file exceeds the 10MB size limit.');
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseCombinedMultiPaperImportText(text, combinedCategoryStrategy, file.name, {
        strictCategory: true,
      });
      if (
        !parsed.valid ||
        (!parsed.paper1Questions && !parsed.paper2Questions && !parsed.classicalQuestions)
      ) {
        setError(parsed.error || 'Could not parse combined question file.');
        return;
      }

      const p1 = parsed.paper1Questions ?? [];
      const p2 = parsed.paper2Questions ?? [];
      const cl = parsed.classicalQuestions ?? [];
      const combined = [...p1, ...p2, ...cl];

      setQuestions((prev) => {
        if (combinedMergeMode === 'append') {
          return [...prev, ...combined];
        }
        return combined;
      });

      setActivePaperTab('all');
      setCategoryFilter('all');
      setCurrentPage(1);
      setIsDirty(true);

      const modeDesc =
        parsed.classificationMode === 'explicit_labels'
          ? 'grouped by explicit paper labels'
          : 'grouped into Paper 1, Paper 2, and Classical';
      setNotice(
        `Loaded ${combined.length} questions from ${file.name} (${modeDesc}: Paper 1 ${p1.length}, Paper 2 ${p2.length}, Classical ${cl.length} · ${parsed.basicsCount ?? 0} Basic, ${parsed.communitiesCount ?? 0} Community). Click "Publish Now" to save.`,
      );
      if (parsed.warning) {
        setWarningNote(parsed.warning);
      }
    } catch {
      setError('Failed to read the combined upload file.');
    }
  };

  const downloadSlotSample = (
    paper: QuizPaperGroup,
    category: 'basics' | 'communities',
    samplePrefix: string,
    kind: 'json' | 'csv',
  ) => {
    const samples = createSampleJsonForSlot(paper, category);
    const content =
      kind === 'json'
        ? JSON.stringify(samples, null, 2)
        : [
            'category,paper,prompt,option1,option2,option3,option4,correctIndex,explanation',
            ...samples.map(
              (s) =>
                `${s.category},${s.paper},"${s.prompt.replace(/"/g, '""')}","${s.options[0]}","${s.options[1]}","${s.options[2]}","${s.options[3]}",${s.correctIndex},"${s.explanation}"`,
            ),
          ].join('\n');

    const blob = new Blob([content], {
      type: kind === 'json' ? 'application/json' : 'text/csv',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${samplePrefix}-template.${kind}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleAddQuestion = () => {
    markDirty();
    const targetPaper: QuizPaperGroup = activePaperTab === 'all' ? 'paper1' : activePaperTab;
    const targetCategory: 'basics' | 'communities' =
      categoryFilter === 'communities' ? 'communities' : 'basics';

    setQuestions((prev) => [
      {
        id: `${targetPaper}-${targetCategory}-${Date.now().toString(36)}`,
        paper: targetPaper,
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

    const enforcedPaper1: PaperTimerSettings = { ...paper1Timer, timerEnabled: true };
    const enforcedPaper2: PaperTimerSettings = { ...paper2Timer, timerEnabled: true };
    const enforcedClassical: PaperTimerSettings = { ...classicalTimer, timerEnabled: true };
    const nextActivePapers = summarizeActivePapers(activePaperSlots);

    const candidate: Omit<QuizConfig, 'updatedAt'> = {
      title,
      description,
      timerEnabled: true,
      timerMode: enforcedPaper1.timerMode,
      timerSeconds: enforcedPaper1.timerSeconds,
      paperTimers: {
        paper1: enforcedPaper1,
        paper2: enforcedPaper2,
        classical: enforcedClassical,
        basics: enforcedPaper1,
        communities: enforcedPaper2,
      },
      activePapers: nextActivePapers,
      activePaperSlots,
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
        timerEnabled: true,
        timerMode: validation.config.timerMode,
        timerSeconds: validation.config.timerSeconds,
        paperTimers: validation.config.paperTimers,
        activePapers: validation.config.activePapers,
        activePaperSlots: validation.config.activePaperSlots,
        timerSoundUrl: validation.config.timerSoundUrl,
        questions: validation.config.questions,
      });
      setIsDirty(false);
      setWarningNote(null);
      const activeSlotCount = ALL_PAPER_SLOT_KEYS.filter(
        (k) => validation.config?.activePaperSlots?.[k] !== false,
      ).length;
      setNotice(
        `Published ${questions.length} questions across Paper 1 (${paperCounts.paper1.total}), Paper 2 (${paperCounts.paper2.total}), and Classical (${paperCounts.classical.total}) with ${activeSlotCount}/6 paper slots active for users.`,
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
    setPaper1Timer({ ...getEffectivePaperTimer(DEFAULT_QUIZ_CONFIG, 'paper1'), timerEnabled: true });
    setPaper2Timer({ ...getEffectivePaperTimer(DEFAULT_QUIZ_CONFIG, 'paper2'), timerEnabled: true });
    setClassicalTimer({
      ...getEffectivePaperTimer(DEFAULT_QUIZ_CONFIG, 'classical'),
      timerEnabled: true,
    });
    setTimerSoundUrl(DEFAULT_QUIZ_CONFIG.timerSoundUrl);
    setQuestions(DEFAULT_QUIZ_CONFIG.questions);
    setActivePaperSlots({ ...DEFAULT_ACTIVE_PAPER_SLOTS });
    setCurrentPage(1);
    setWarningNote(null);
    setNotice('Default Paper 1, Paper 2, and Classical questions loaded. Click "Publish Now" to save.');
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
    setter((prev) => ({ ...prev, timerEnabled: true, timerSeconds: nextTotal }));
  };

  const renderForcedTimerCard = (
    paperLabel: string,
    subtitle: string,
    accentClass: string,
    timerState: PaperTimerSettings,
    setter: React.Dispatch<React.SetStateAction<PaperTimerSettings>>,
    idPrefix: string,
    showApplyAllAction?: boolean,
  ) => {
    const mins = Math.floor(timerState.timerSeconds / 60);
    const secs = timerState.timerSeconds % 60;

    return (
      <div className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900">
              <Clock className={`w-4 h-4 shrink-0 ${accentClass}`} />
              <span className="truncate">{paperLabel}</span>
            </div>
            <p className="text-[11px] text-neutral-500 mt-0.5">{subtitle}</p>
          </div>
          <span className="font-mono tabular-nums text-sm font-semibold text-neutral-900 shrink-0">
            {formatSecondsMMSS(timerState.timerSeconds)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-neutral-50 border border-neutral-200">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-neutral-800 whitespace-nowrap">
            <Lock className="w-3 h-3 text-red-600 shrink-0" />
            Forced Timer Law Active
          </span>
          {showApplyAllAction && (
            <button
              type="button"
              onClick={() => {
                markDirty();
                setPaper2Timer({ ...timerState, timerEnabled: true });
                setClassicalTimer({ ...timerState, timerEnabled: true });
              }}
              className="text-[11px] font-medium text-neutral-700 hover:text-neutral-900 underline underline-offset-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              Apply to All
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-neutral-100 rounded-lg">
          <button
            type="button"
            onClick={() => {
              markDirty();
              setter((prev) => ({ ...prev, timerEnabled: true, timerMode: 'per_quiz' }));
            }}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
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
              setter((prev) => ({ ...prev, timerEnabled: true, timerMode: 'per_question' }));
            }}
            className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              timerState.timerMode === 'per_question'
                ? 'bg-white text-neutral-900 shadow-xs'
                : 'text-neutral-600 hover:text-neutral-900'
            }`}
          >
            Per Question
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor={`${idPrefix}-minutes`}
              className="block text-[11px] font-medium text-neutral-600 mb-1"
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
              className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs font-mono tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
          <div>
            <label
              htmlFor={`${idPrefix}-seconds`}
              className="block text-[11px] font-medium text-neutral-600 mb-1"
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
              className="w-full px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs font-mono tabular-nums text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {[
            { label: '1m', seconds: 60 },
            { label: '5m', seconds: 300 },
            { label: '15m', seconds: 900 },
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
              className={`px-2 py-1 rounded-md border text-[11px] font-mono tabular-nums cursor-pointer ${
                timerState.timerSeconds === preset.seconds
                  ? 'border-neutral-900 bg-neutral-900 text-white'
                  : 'border-neutral-200 bg-neutral-50 text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">
            Paper 1, Paper 2 &amp; Classical Quiz Manager
          </h2>
          <p className="text-xs text-neutral-500">
            Group uploaded JSON/CSV question banks into Paper 1, Paper 2, and Classical, classify Basic vs Community questions, and enforce strict countdown timers.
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
            {isDirty ? 'Publish Quiz & Timers*' : 'Publish Quiz & Timers'}
          </button>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
          {error}
        </p>
      )}

      {warningNote && (
        <p role="status" className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2.5">
          {warningNote}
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
        <div className="lg:col-span-4 space-y-3">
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
            placeholder="Instructions shown before selecting Basic or Community questions..."
            className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
          />
        </div>

        <div className="lg:col-span-4 border border-neutral-200 rounded-xl divide-y divide-neutral-200 bg-neutral-50 text-xs">
          <div className="grid grid-cols-3 divide-x divide-neutral-200">
            <div className="p-3">
              <p className="text-slate-700 font-medium">Paper 1</p>
              <p className="text-base font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                {paperCounts.paper1.total}
              </p>
            </div>
            <div className="p-3">
              <p className="text-emerald-700 font-medium">Paper 2</p>
              <p className="text-base font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                {paperCounts.paper2.total}
              </p>
            </div>
            <div className="p-3">
              <p className="text-amber-700 font-medium">Classical</p>
              <p className="text-base font-semibold font-mono tabular-nums text-neutral-900 mt-0.5">
                {paperCounts.classical.total}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-2 divide-x divide-neutral-200">
            <div className="p-3 flex items-center justify-between gap-2">
              <span className="text-neutral-600 font-medium">Basic Questions</span>
              <span className="font-mono tabular-nums font-semibold text-neutral-900">
                {totalBasicsCount}
              </span>
            </div>
            <div className="p-3 flex items-center justify-between gap-2">
              <span className="text-neutral-600 font-medium">Community</span>
              <span className="font-mono tabular-nums font-semibold text-neutral-900">
                {totalCommunitiesCount}
              </span>
            </div>
          </div>
        </div>
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-neutral-900">
              Active Papers for User Access
            </h3>
            <p className="text-xs text-neutral-500">
              Choose which exam papers are open to learners. Inactive papers are hidden from user selection and blocked server-side until activated.
            </p>
          </div>
          <button
            type="button"
            onClick={enableAllPapers}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 bg-white text-xs font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-emerald-700" />
            Activate All Papers
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(
            [
              { id: 'paper1' as const, label: 'Paper 1', sub: 'Basic & Community Paper 1' },
              { id: 'paper2' as const, label: 'Paper 2', sub: 'Basic & Community Paper 2' },
              { id: 'classical' as const, label: 'Paper 3 (Classical)', sub: 'Basic & Community Classical' },
            ]
          ).map((item) => {
            const basicOn = activePaperSlots[`basics:${item.id}`];
            const commOn = activePaperSlots[`communities:${item.id}`];
            const anyOn = basicOn || commOn;
            const statusText =
              basicOn && commOn
                ? 'Active for Users'
                : anyOn
                  ? basicOn
                    ? 'Basic Only'
                    : 'Community Only'
                  : 'Hidden from Users';

            return (
              <div
                key={item.id}
                className={`rounded-xl border p-3.5 flex items-center justify-between gap-3 transition-colors ${
                  anyOn ? 'border-emerald-200 bg-emerald-50/40' : 'border-neutral-200 bg-neutral-50'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-neutral-900">{item.label}</p>
                  <p className="text-[11px] text-neutral-500 truncate">{item.sub}</p>
                  <p
                    className={`text-[11px] font-medium mt-1 ${
                      anyOn ? 'text-emerald-700' : 'text-neutral-500'
                    }`}
                  >
                    {statusText}
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={anyOn}
                  aria-label={`Toggle ${item.label} availability for users`}
                  onClick={() => togglePaperActive(item.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    anyOn
                      ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                      : 'bg-neutral-200 text-neutral-700 hover:bg-neutral-300'
                  }`}
                >
                  {anyOn ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                  {anyOn ? 'Active' : 'Inactive'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {renderForcedTimerCard(
          'Paper 1 Timer',
          'Forced countdown when learner opens Paper 1.',
          'text-slate-700',
          paper1Timer,
          setPaper1Timer,
          'paper1-timer',
          true,
        )}
        {renderForcedTimerCard(
          'Paper 2 Timer',
          'Forced countdown when learner opens Paper 2.',
          'text-emerald-700',
          paper2Timer,
          setPaper2Timer,
          'paper2-timer',
        )}
        {renderForcedTimerCard(
          'Paper 3 (Classical) Timer',
          'Forced countdown when learner opens Paper 3 (Classical).',
          'text-amber-700',
          classicalTimer,
          setClassicalTimer,
          'classical-timer',
        )}
      </div>

      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Layers className="w-4 h-4 text-red-600 mt-0.5 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-neutral-900">
                Combined JSON/CSV Upload (Auto-Split into Paper 1, Paper 2 &amp; Classical)
              </h3>
              <p className="text-xs text-neutral-500">
                Supports wrapped exports (such as content-string JSON payloads), up to 2,000 questions, and automatically differentiates Basic vs Community questions.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={combinedCategoryStrategy}
              onChange={(e) => setCombinedCategoryStrategy(e.target.value as QuizCategoryStrategy)}
              aria-label="Category classification mode for combined upload"
              className="px-2.5 py-1.5 rounded-lg border border-neutral-200 bg-white text-xs font-medium text-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
            >
              <option value="auto">Auto-Differentiate Basic &amp; Community (Strict)</option>
              <option value="basics">Basic Questions Only (Strict)</option>
              <option value="communities">Community Questions Only (Strict)</option>
            </select>

            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              <button
                type="button"
                onClick={() => setCombinedMergeMode('replace')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                  combinedMergeMode === 'replace'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                Replace All
              </button>
              <button
                type="button"
                onClick={() => setCombinedMergeMode('append')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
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
              Upload Combined JSON / CSV
              <input
                type="file"
                accept=".json,.csv,application/json,text/csv"
                onChange={(e) => void handleUploadCombinedMultiPaperFile(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>
      </div>

      {UPLOAD_SECTIONS.map((sectionGroup) => (
        <div key={sectionGroup.category} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className={`text-sm font-semibold ${sectionGroup.accentClass}`}>
                {sectionGroup.heading}
              </h3>
              <p className="text-xs text-neutral-500">{sectionGroup.description}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {sectionGroup.cards.map((card) => {
              const slotKey: PaperSlotKey = `${sectionGroup.category}:${card.paper}`;
              const mergeMode = slotUploadModes[slotKey];
              const countForSlot =
                sectionGroup.category === 'basics'
                  ? paperCounts[card.paper].basics
                  : paperCounts[card.paper].communities;

              return (
                <div
                  key={slotKey}
                  className={`bg-white border ${sectionGroup.borderClass} rounded-xl p-4 space-y-3`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1.5">
                        {card.paper === 'classical' ? (
                          <Award className={`w-4 h-4 ${sectionGroup.accentClass}`} />
                        ) : sectionGroup.category === 'communities' ? (
                          <Users className={`w-4 h-4 ${sectionGroup.accentClass}`} />
                        ) : (
                          <BookOpen className={`w-4 h-4 ${sectionGroup.accentClass}`} />
                        )}
                        <h4 className="text-sm font-semibold text-neutral-900">{card.title}</h4>
                      </div>
                      <p className={`text-[11px] ${sectionGroup.accentClass}`}>{card.subtitle}</p>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          downloadSlotSample(
                            card.paper,
                            sectionGroup.category,
                            card.samplePrefix,
                            'csv',
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        CSV
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          downloadSlotSample(
                            card.paper,
                            sectionGroup.category,
                            card.samplePrefix,
                            'json',
                          )
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-neutral-200 text-[11px] font-medium text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        JSON
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 border border-neutral-200 rounded-lg bg-neutral-50 px-3 py-1.5 text-xs">
                    <span className="text-neutral-600 font-medium">Loaded in {card.title}</span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums font-semibold text-neutral-900">
                        {countForSlot} Q
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={activePaperSlots[slotKey]}
                        aria-label={`Toggle ${card.title} access for learners`}
                        onClick={() => toggleSlotActive(slotKey)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                          activePaperSlots[slotKey]
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-neutral-300 bg-white text-neutral-600 hover:bg-neutral-100'
                        }`}
                      >
                        {activePaperSlots[slotKey] ? (
                          <>
                            <Eye className="w-3 h-3" />
                            Active
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-3 h-3" />
                            Hidden
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() =>
                        setSlotUploadModes((prev) => ({ ...prev, [slotKey]: 'replace' }))
                      }
                      className={`flex-1 py-1 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        mergeMode === 'replace'
                          ? 'bg-white text-neutral-900 shadow-xs'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      Replace Slot
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSlotUploadModes((prev) => ({ ...prev, [slotKey]: 'append' }))
                      }
                      className={`flex-1 py-1 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        mergeMode === 'append'
                          ? 'bg-white text-neutral-900 shadow-xs'
                          : 'text-neutral-600 hover:text-neutral-900'
                      }`}
                    >
                      Add to Slot
                    </button>
                  </div>

                  <label
                    className={`flex flex-col items-center justify-center gap-1.5 border border-dashed ${sectionGroup.borderClass} rounded-xl p-4 ${sectionGroup.bgClass} transition-colors cursor-pointer text-center`}
                  >
                    <FileUp className={`w-4 h-4 ${sectionGroup.accentClass}`} />
                    <span className="text-xs font-medium text-neutral-900">
                      Upload CSV / JSON to {card.title}
                    </span>
                    <span className="text-[11px] text-neutral-500">
                      Strict {sectionGroup.category === 'basics' ? 'Basic' : 'Community'} validation
                    </span>
                    <input
                      type="file"
                      accept=".csv,.json,text/csv,application/json"
                      onChange={(e) =>
                        void handleUploadPaperSlotFile(e, card.paper, sectionGroup.category)
                      }
                      className="sr-only"
                    />
                  </label>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div className="bg-white border border-neutral-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: `All Papers (${questions.length})` },
                  { id: 'paper1', label: `Paper 1 (${paperCounts.paper1.total})` },
                  { id: 'paper2', label: `Paper 2 (${paperCounts.paper2.total})` },
                  { id: 'classical', label: `Paper 3 · Classical (${paperCounts.classical.total})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivePaperTab(tab.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activePaperTab === tab.id
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
              {(
                [
                  { id: 'all', label: 'All Types' },
                  { id: 'basics', label: `Basic (${totalBasicsCount})` },
                  { id: 'communities', label: `Community (${totalCommunitiesCount})` },
                ] as const
              ).map((catTab) => (
                <button
                  key={catTab.id}
                  type="button"
                  onClick={() => setCategoryFilter(catTab.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    categoryFilter === catTab.id
                      ? 'bg-white text-neutral-900 shadow-xs'
                      : 'text-neutral-600 hover:text-neutral-900'
                  }`}
                >
                  {catTab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={questionSearch}
                onChange={(e) => setQuestionSearch(e.target.value)}
                placeholder="Search questions..."
                aria-label="Search quiz questions"
                className="pl-8 pr-3 py-1.5 w-48 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
              />
            </div>

            <button
              type="button"
              onClick={handleAddQuestion}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Question
            </button>
          </div>
        </div>

        {filteredQuestions.length === 0 ? (
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-8 text-center space-y-2">
            <p className="text-sm font-medium text-neutral-800">
              No questions match this paper and category filter
            </p>
            <p className="text-xs text-neutral-500">
              Upload a JSON/CSV file to this paper above or switch filters to view uploaded items.
            </p>
          </div>
        ) : (
          <>
            <div className="divide-y divide-neutral-200">
              {paginatedQuestions.map(({ q, index: qIdx, paperGroup }, pageOffset) => {
                const displayNumber = (safePage - 1) * QUESTIONS_PER_PAGE + pageOffset + 1;
                const paperShort =
                  paperGroup === 'paper1' ? 'P1' : paperGroup === 'paper2' ? 'P2' : 'CL';
                return (
                  <div key={q.id} className="py-5 first:pt-2 last:pb-0 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono tabular-nums font-semibold text-neutral-500">
                          {paperShort} · {q.questionNumber ? `#${q.questionNumber}` : `Q${displayNumber}`}
                        </span>

                        <select
                          value={paperGroup}
                          onChange={(e) =>
                            handleUpdateQuestion(qIdx, {
                              paper: e.target.value as QuizPaperGroup,
                            })
                          }
                          aria-label={`Question ${displayNumber} paper group`}
                          className="px-2.5 py-1 rounded-md border border-neutral-200 bg-white text-xs font-medium text-neutral-800 focus:outline-none focus:ring-2 focus:ring-red-500 cursor-pointer"
                        >
                          <option value="paper1">Paper 1</option>
                          <option value="paper2">Paper 2</option>
                          <option value="classical">Paper 3 (Classical)</option>
                        </select>

                        <select
                          value={q.category === 'communities' ? 'communities' : 'basics'}
                          onChange={(e) =>
                            handleUpdateQuestion(qIdx, {
                              category: e.target.value as 'basics' | 'communities',
                            })
                          }
                          aria-label={`Question ${displayNumber} category`}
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
                  {Math.min(safePage * QUESTIONS_PER_PAGE, filteredQuestions.length)} of{' '}
                  {filteredQuestions.length}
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
