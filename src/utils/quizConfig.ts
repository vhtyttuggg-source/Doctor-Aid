import {
  BASICS_COMMUNITIES_QUESTIONS,
  type QuizPaperGroup,
  type QuizQuestion,
} from '../data/basicsCommunitiesQuiz.ts';

export type QuizTimerMode = 'per_quiz' | 'per_question';
export type QuizCategoryStrategy = 'auto' | 'basics' | 'communities';

export interface PaperTimerSettings {
  timerEnabled: boolean;
  timerMode: QuizTimerMode;
  timerSeconds: number;
}

export type PaperSlotKey =
  | 'basics:paper1'
  | 'basics:paper2'
  | 'basics:classical'
  | 'communities:paper1'
  | 'communities:paper2'
  | 'communities:classical';

export type ActivePaperSlotSettings = Record<PaperSlotKey, boolean>;

export interface ActivePaperSettings {
  paper1: boolean;
  paper2: boolean;
  classical: boolean;
}

export const ALL_PAPER_SLOT_KEYS: readonly PaperSlotKey[] = [
  'basics:paper1',
  'basics:paper2',
  'basics:classical',
  'communities:paper1',
  'communities:paper2',
  'communities:classical',
];

export const DEFAULT_ACTIVE_PAPERS: ActivePaperSettings = {
  paper1: true,
  paper2: true,
  classical: true,
};

export const DEFAULT_ACTIVE_PAPER_SLOTS: ActivePaperSlotSettings = {
  'basics:paper1': true,
  'basics:paper2': true,
  'basics:classical': true,
  'communities:paper1': true,
  'communities:paper2': true,
  'communities:classical': true,
};

export interface QuizConfig {
  title: string;
  description: string;
  timerEnabled: boolean;
  timerMode: QuizTimerMode;
  timerSeconds: number;
  paperTimers?: {
    paper1?: PaperTimerSettings;
    paper2?: PaperTimerSettings;
    classical?: PaperTimerSettings;
    basics?: PaperTimerSettings;
    communities?: PaperTimerSettings;
  };
  activePapers?: ActivePaperSettings;
  activePaperSlots?: ActivePaperSlotSettings;
  timerSoundUrl: string | null;
  questions: QuizQuestion[];
  updatedAt: string;
}

export const MIN_TIMER_SECONDS = 5;
export const MAX_TIMER_SECONDS = 7200;
export const MAX_QUIZ_QUESTIONS = 2000;

export const DEFAULT_QUIZ_CONFIG: QuizConfig = {
  title: 'Basics & Communities Quiz',
  description: 'Interactive educational assessment covering core workspace principles and community standards.',
  timerEnabled: true,
  timerMode: 'per_quiz',
  timerSeconds: 300,
  paperTimers: {
    paper1: {
      timerEnabled: true,
      timerMode: 'per_quiz',
      timerSeconds: 300,
    },
    paper2: {
      timerEnabled: true,
      timerMode: 'per_quiz',
      timerSeconds: 300,
    },
    classical: {
      timerEnabled: true,
      timerMode: 'per_quiz',
      timerSeconds: 300,
    },
    basics: {
      timerEnabled: true,
      timerMode: 'per_quiz',
      timerSeconds: 300,
    },
    communities: {
      timerEnabled: true,
      timerMode: 'per_quiz',
      timerSeconds: 300,
    },
  },
  activePapers: { ...DEFAULT_ACTIVE_PAPERS },
  activePaperSlots: { ...DEFAULT_ACTIVE_PAPER_SLOTS },
  timerSoundUrl: null,
  questions: BASICS_COMMUNITIES_QUESTIONS,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export function resolveQuestionPaperGroup(question: QuizQuestion): QuizPaperGroup {
  if (question.paper === 'paper1' || question.paper === 'paper2' || question.paper === 'classical') {
    return question.paper;
  }
  return question.category.toLowerCase() === 'communities' ? 'paper2' : 'paper1';
}

export function getPaperSlotKey(category: string, paper: QuizPaperGroup): PaperSlotKey {
  const cat = category.trim().toLowerCase() === 'communities' ? 'communities' : 'basics';
  return `${cat}:${paper}`;
}

export function getEffectiveActivePaperSlots(
  config: Pick<QuizConfig, 'activePapers' | 'activePaperSlots'>,
): ActivePaperSlotSettings {
  const result: ActivePaperSlotSettings = { ...DEFAULT_ACTIVE_PAPER_SLOTS };

  if (config.activePapers) {
    if (typeof config.activePapers.paper1 === 'boolean') {
      result['basics:paper1'] = config.activePapers.paper1;
      result['communities:paper1'] = config.activePapers.paper1;
    }
    if (typeof config.activePapers.paper2 === 'boolean') {
      result['basics:paper2'] = config.activePapers.paper2;
      result['communities:paper2'] = config.activePapers.paper2;
    }
    if (typeof config.activePapers.classical === 'boolean') {
      result['basics:classical'] = config.activePapers.classical;
      result['communities:classical'] = config.activePapers.classical;
    }
  }

  if (config.activePaperSlots) {
    for (const key of ALL_PAPER_SLOT_KEYS) {
      if (typeof config.activePaperSlots[key] === 'boolean') {
        result[key] = config.activePaperSlots[key];
      }
    }
  }

  return result;
}

export function summarizeActivePapers(slots: ActivePaperSlotSettings): ActivePaperSettings {
  return {
    paper1: slots['basics:paper1'] || slots['communities:paper1'],
    paper2: slots['basics:paper2'] || slots['communities:paper2'],
    classical: slots['basics:classical'] || slots['communities:classical'],
  };
}

export function isPaperSlotActive(
  config: Pick<QuizConfig, 'activePapers' | 'activePaperSlots'>,
  category: string,
  paper: QuizPaperGroup,
): boolean {
  const slots = getEffectiveActivePaperSlots(config);
  return slots[getPaperSlotKey(category, paper)];
}

export function filterQuizConfigForActivePapers(config: QuizConfig): QuizConfig {
  const slots = getEffectiveActivePaperSlots(config);
  const activePapers = summarizeActivePapers(slots);
  return {
    ...config,
    activePapers,
    activePaperSlots: slots,
    questions: config.questions.filter((q) => {
      const paper = resolveQuestionPaperGroup(q);
      return slots[getPaperSlotKey(q.category, paper)];
    }),
  };
}

export function normalizeQuizPaperGroup(rawPaper: unknown): QuizPaperGroup | null {
  if (typeof rawPaper === 'number') {
    if (rawPaper === 1) return 'paper1';
    if (rawPaper === 2) return 'paper2';
    if (rawPaper === 3) return 'classical';
    return null;
  }
  if (typeof rawPaper !== 'string') return null;
  const cleaned = rawPaper.trim().toLowerCase();
  if (
    cleaned === 'paper1' ||
    cleaned === 'paper 1' ||
    cleaned === 'paper_1' ||
    cleaned === 'paper-1' ||
    cleaned === 'paper one' ||
    cleaned === 'p1' ||
    cleaned === '1' ||
    cleaned === 'first' ||
    /\bpaper[\s_-]*(?:1|one)\b/i.test(cleaned)
  ) {
    return 'paper1';
  }
  if (
    cleaned === 'paper2' ||
    cleaned === 'paper 2' ||
    cleaned === 'paper_2' ||
    cleaned === 'paper-2' ||
    cleaned === 'paper two' ||
    cleaned === 'p2' ||
    cleaned === '2' ||
    cleaned === 'second' ||
    /\bpaper[\s_-]*(?:2|two)\b/i.test(cleaned)
  ) {
    return 'paper2';
  }
  if (
    cleaned === 'classical' ||
    cleaned === 'classic' ||
    cleaned === 'classifical' ||
    cleaned === 'paper3' ||
    cleaned === 'paper 3' ||
    cleaned === 'paper_3' ||
    cleaned === 'paper-3' ||
    cleaned === 'paper three' ||
    cleaned === 'p3' ||
    cleaned === '3' ||
    cleaned === 'third' ||
    /\b(?:classical|classifical|paper[\s_-]*(?:3|three))\b/i.test(cleaned)
  ) {
    return 'classical';
  }
  return null;
}

export function getEffectivePaperTimer(
  config: QuizConfig,
  topicOrPaper: string,
  fallbackCategory?: string,
): PaperTimerSettings {
  const paperGroup = normalizeQuizPaperGroup(topicOrPaper);
  let specific: PaperTimerSettings | undefined;

  if (paperGroup === 'paper1') {
    specific = config.paperTimers?.paper1 ?? config.paperTimers?.basics;
  } else if (paperGroup === 'paper2') {
    specific = config.paperTimers?.paper2 ?? config.paperTimers?.communities;
  } else if (paperGroup === 'classical') {
    specific = config.paperTimers?.classical;
  } else {
    const normalizedCat = normalizePaperCategory(topicOrPaper);
    specific =
      normalizedCat === 'communities'
        ? config.paperTimers?.communities ?? config.paperTimers?.paper2
        : config.paperTimers?.basics ?? config.paperTimers?.paper1;
  }

  if (!specific && fallbackCategory) {
    const normalizedCat = normalizePaperCategory(fallbackCategory);
    specific =
      normalizedCat === 'communities'
        ? config.paperTimers?.communities ?? config.paperTimers?.paper2
        : config.paperTimers?.basics ?? config.paperTimers?.paper1;
  }

  if (specific) {
    return {
      timerEnabled: true,
      timerMode: specific.timerMode === 'per_question' ? 'per_question' : 'per_quiz',
      timerSeconds: Math.max(
        MIN_TIMER_SECONDS,
        Math.min(MAX_TIMER_SECONDS, Math.round(Number(specific.timerSeconds) || config.timerSeconds || 300)),
      ),
    };
  }

  return {
    timerEnabled: true,
    timerMode: config.timerMode === 'per_question' ? 'per_question' : 'per_quiz',
    timerSeconds: Math.max(
      MIN_TIMER_SECONDS,
      Math.min(MAX_TIMER_SECONDS, Math.round(Number(config.timerSeconds) || 300)),
    ),
  };
}

export function normalizePaperCategory(rawCategory: unknown): 'basics' | 'communities' | string {
  if (typeof rawCategory === 'number') {
    if (rawCategory === 2) return 'communities';
    return 'basics';
  }
  if (typeof rawCategory !== 'string') return 'basics';
  const cleaned = rawCategory.trim().toLowerCase();
  if (
    cleaned === 'basics' ||
    cleaned === 'basic' ||
    cleaned === 'basic questions' ||
    cleaned === 'paper1' ||
    cleaned === 'paper 1' ||
    cleaned === 'paper_1' ||
    cleaned === 'paper-1' ||
    cleaned === 'paper one' ||
    cleaned === 'p1' ||
    cleaned === '1' ||
    /\bbasics?\b/i.test(cleaned)
  ) {
    return 'basics';
  }
  if (
    cleaned === 'communities' ||
    cleaned === 'community' ||
    cleaned === 'community questions' ||
    cleaned === 'paper2' ||
    cleaned === 'paper 2' ||
    cleaned === 'paper_2' ||
    cleaned === 'paper-2' ||
    cleaned === 'paper two' ||
    cleaned === 'p2' ||
    cleaned === '2' ||
    /\bcommunit(y|ies)\b/i.test(cleaned)
  ) {
    return 'communities';
  }
  return cleaned.replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'basics';
}

const COMMUNITY_KEYWORDS: Array<[RegExp, number]> = [
  [/\bcommunit(y|ies)\b/i, 3],
  [/\bthree[-\s]delay/i, 3],
  [/\bmaternal mortality ratio\b/i, 3],
  [/\bmaternal health epidemiology\b/i, 3],
  [/\bepidemiolog(y|ical|ically)\b/i, 3],
  [/\becological fallacy\b/i, 3],
  [/\bberkson|simpson's paradox|hawthorne\b/i, 2],
  [/\bprevalence\b|\bincidence\b|\bdenominator\b/i, 2],
  [/\brural\b|\bisolated settlement\b|\bhousehold level\b/i, 2],
  [/\btraditional healer\b|\bmale\/community\b/i, 2],
  [/\bunmet need\b|\btotal fertility rate\b|\bcontraceptive barriers?\b/i, 2],
  [/\bscreening programme\b|\blocal government\b|\bpopulation level\b/i, 2],
  [/\brespectful maternity care\b|\bcompanion of choice\b/i, 2],
  [/\bethic(s|al)\b|\bautonomy\b|\bbeneficence\b|\bnon-maleficence\b|\bjustice\b/i, 2],
  [/\bhandover\b|\bsbar\b|\bhand hygiene\b|\bpublic health\b/i, 2],
  [/\bshared norms\b|\bmoderation\b|\bnewcomers\b|\bpeer feedback\b|\bdisagreement\b/i, 2],
  [/\boutreach\b|\bcounselling\b|\bcounseling\b|\breproductive autonomy\b/i, 2],
];

export function classifyQuestionCategory(
  prompt: string,
  options: string[] = [],
  explanation = '',
): 'basics' | 'communities' {
  const haystack = `${prompt} ${options.join(' ')} ${explanation}`.toLowerCase();
  let communityScore = 0;
  for (const [pattern, weight] of COMMUNITY_KEYWORDS) {
    if (pattern.test(haystack)) {
      communityScore += weight;
    }
  }
  return communityScore >= 2 ? 'communities' : 'basics';
}

export function computeDeadlineMs(startedAtMs: number, timerSeconds: number): number {
  const clamped = Math.max(MIN_TIMER_SECONDS, Math.min(MAX_TIMER_SECONDS, Math.floor(timerSeconds)));
  return startedAtMs + clamped * 1000;
}

export function computeRemainingSecondsFromDeadline(deadlineMs: number, nowMs = Date.now()): number {
  if (!Number.isFinite(deadlineMs)) return 0;
  const diffMs = deadlineMs - nowMs;
  if (diffMs <= 0) return 0;
  return Math.ceil(diffMs / 1000);
}

export function isDeadlineExpired(deadlineMs: number, nowMs = Date.now()): boolean {
  return computeRemainingSecondsFromDeadline(deadlineMs, nowMs) <= 0;
}

export function formatSecondsMMSS(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function isAllowedSoundUrl(url: unknown): boolean {
  if (url === null || url === undefined || url === '') {
    return true;
  }
  if (typeof url !== 'string') {
    return false;
  }
  return /^\/api\/media\/sounds\/sound_[a-zA-Z0-9_-]+\.(mp3|wav|ogg|webm|mp4|m4a|aac)$/.test(url);
}

function extractFlexibleOptions(q: Record<string, unknown>): string[] | null {
  const rawOptionsCandidate =
    q.options ?? q.choices ?? q.answers ?? q.alternatives ?? q.answerOptions;

  if (Array.isArray(rawOptionsCandidate)) {
    const mapped = rawOptionsCandidate
      .map((item) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          const textVal = obj.text ?? obj.label ?? obj.value ?? obj.option ?? obj.content;
          return typeof textVal === 'string' ? textVal.trim() : '';
        }
        return item === null || item === undefined ? '' : String(item).trim();
      })
      .filter((opt) => opt.length > 0);
    return mapped;
  }

  if (rawOptionsCandidate && typeof rawOptionsCandidate === 'object') {
    const obj = rawOptionsCandidate as Record<string, unknown>;
    const entries = Object.entries(obj)
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([, val]) => (typeof val === 'string' ? val.trim() : String(val ?? '').trim()))
      .filter((opt) => opt.length > 0);
    if (entries.length >= 2) {
      return entries;
    }
  }

  const keySets = [
    ['option1', 'option2', 'option3', 'option4', 'option5', 'option6'],
    ['optionA', 'optionB', 'optionC', 'optionD', 'optionE', 'optionF'],
    ['option_a', 'option_b', 'option_c', 'option_d', 'option_e', 'option_f'],
    ['a', 'b', 'c', 'd', 'e', 'f'],
    ['A', 'B', 'C', 'D', 'E', 'F'],
  ];
  for (const keys of keySets) {
    const collected = keys
      .map((k) => q[k])
      .filter((val): val is string => typeof val === 'string' && val.trim().length > 0)
      .map((s) => s.trim());
    if (collected.length >= 2) {
      return collected;
    }
  }

  return null;
}

function resolveFlexibleCorrectIndex(q: Record<string, unknown>, options: string[]): number {
  const rawCandidate =
    q.correctIndex ??
    q.correct_index ??
    q.answerIndex ??
    q.answer_index ??
    q.correctAnswer ??
    q.correct_answer ??
    q.correctOption ??
    q.correct_option ??
    q.correct ??
    q.answer ??
    q.ans;

  if (typeof rawCandidate === 'number' && Number.isInteger(rawCandidate)) {
    return rawCandidate;
  }

  if (typeof rawCandidate === 'boolean') {
    const target = rawCandidate ? 'true' : 'false';
    const boolIdx = options.findIndex((opt) => opt.trim().toLowerCase() === target);
    if (boolIdx >= 0) return boolIdx;
  }

  if (typeof rawCandidate === 'string') {
    const trimmed = rawCandidate.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number.parseInt(trimmed, 10);
    }
    const letterMatch = /^(?:option\s*)?\(?([a-h])\)?[\).\:\s]*$/i.exec(trimmed);
    if (letterMatch) {
      return letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    }
    const exactMatchIdx = options.findIndex(
      (opt) => opt.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (exactMatchIdx >= 0) {
      return exactMatchIdx;
    }
    const prefixedLetterMatch = /^\(?([a-h])\)?[\)\.\:\-]\s+/i.exec(trimmed);
    if (prefixedLetterMatch) {
      const idx = prefixedLetterMatch[1].toUpperCase().charCodeAt(0) - 65;
      if (idx >= 0 && idx < options.length) {
        return idx;
      }
    }
  }

  // Fallback: check object-form options with isCorrect flag
  const rawOptionsCandidate = q.options ?? q.choices ?? q.answers;
  if (Array.isArray(rawOptionsCandidate)) {
    const flagIdx = rawOptionsCandidate.findIndex(
      (item) =>
        item &&
        typeof item === 'object' &&
        Boolean((item as Record<string, unknown>).isCorrect ?? (item as Record<string, unknown>).correct),
    );
    if (flagIdx >= 0) {
      return flagIdx;
    }
  }

  return -1;
}

function normalizePaperTimerInput(
  raw: unknown,
  fallback: PaperTimerSettings,
): { valid: boolean; error?: string; settings?: PaperTimerSettings } {
  if (raw === undefined || raw === null) {
    return { valid: true, settings: { ...fallback, timerEnabled: true } };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Paper timer settings must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const timerMode: QuizTimerMode = obj.timerMode === 'per_question' ? 'per_question' : 'per_quiz';
  const parsedSeconds = Number(obj.timerSeconds ?? fallback.timerSeconds);
  if (
    !Number.isFinite(parsedSeconds) ||
    parsedSeconds < MIN_TIMER_SECONDS ||
    parsedSeconds > MAX_TIMER_SECONDS
  ) {
    return {
      valid: false,
      error: `Timer duration must be between ${MIN_TIMER_SECONDS} and ${MAX_TIMER_SECONDS} seconds.`,
    };
  }
  return {
    valid: true,
    settings: {
      timerEnabled: true,
      timerMode,
      timerSeconds: Math.round(parsedSeconds),
    },
  };
}

export function validateAndNormalizeQuizConfig(input: unknown): {
  valid: boolean;
  error: string | null;
  config?: QuizConfig;
} {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, error: 'Quiz configuration must be an object.' };
  }

  const raw = input as Record<string, unknown>;
  const title = typeof raw.title === 'string' ? raw.title.trim() : '';
  if (!title || title.length > 120) {
    return { valid: false, error: 'Quiz title must be between 1 and 120 characters.' };
  }

  const description = typeof raw.description === 'string' ? raw.description.trim().slice(0, 400) : '';
  const timerEnabled = true;
  const timerMode: QuizTimerMode = raw.timerMode === 'per_question' ? 'per_question' : 'per_quiz';

  const parsedSeconds = Number(raw.timerSeconds ?? 300);
  if (
    !Number.isFinite(parsedSeconds) ||
    parsedSeconds < MIN_TIMER_SECONDS ||
    parsedSeconds > MAX_TIMER_SECONDS
  ) {
    return {
      valid: false,
      error: `Timer duration must be between ${MIN_TIMER_SECONDS} and ${MAX_TIMER_SECONDS} seconds.`,
    };
  }

  const defaultTimer: PaperTimerSettings = {
    timerEnabled,
    timerMode,
    timerSeconds: Math.round(parsedSeconds),
  };

  let paperTimers: QuizConfig['paperTimers'];
  if (raw.paperTimers && typeof raw.paperTimers === 'object' && !Array.isArray(raw.paperTimers)) {
    const pt = raw.paperTimers as Record<string, unknown>;
    const basicsCheck = normalizePaperTimerInput(pt.basics ?? pt.paper1, defaultTimer);
    if (!basicsCheck.valid || !basicsCheck.settings) {
      return { valid: false, error: basicsCheck.error || 'Invalid Basic timer settings.' };
    }
    const communitiesCheck = normalizePaperTimerInput(pt.communities ?? pt.paper2, defaultTimer);
    if (!communitiesCheck.valid || !communitiesCheck.settings) {
      return { valid: false, error: communitiesCheck.error || 'Invalid Community timer settings.' };
    }
    const paper1Check = normalizePaperTimerInput(pt.paper1 ?? pt.basics, basicsCheck.settings);
    if (!paper1Check.valid || !paper1Check.settings) {
      return { valid: false, error: paper1Check.error || 'Invalid Paper 1 timer settings.' };
    }
    const paper2Check = normalizePaperTimerInput(pt.paper2 ?? pt.communities, communitiesCheck.settings);
    if (!paper2Check.valid || !paper2Check.settings) {
      return { valid: false, error: paper2Check.error || 'Invalid Paper 2 timer settings.' };
    }
    const classicalCheck = normalizePaperTimerInput(pt.classical, defaultTimer);
    if (!classicalCheck.valid || !classicalCheck.settings) {
      return { valid: false, error: classicalCheck.error || 'Invalid Classical timer settings.' };
    }

    paperTimers = {
      paper1: paper1Check.settings,
      paper2: paper2Check.settings,
      classical: classicalCheck.settings,
      basics: basicsCheck.settings,
      communities: communitiesCheck.settings,
    };
  }

  let normalizedActivePapersInput: ActivePaperSettings | undefined;
  if (raw.activePapers !== undefined && raw.activePapers !== null) {
    if (typeof raw.activePapers !== 'object' || Array.isArray(raw.activePapers)) {
      return { valid: false, error: 'Active papers settings must be an object.' };
    }
    const ap = raw.activePapers as Record<string, unknown>;
    normalizedActivePapersInput = {
      paper1: ap.paper1 === undefined ? true : Boolean(ap.paper1),
      paper2: ap.paper2 === undefined ? true : Boolean(ap.paper2),
      classical: ap.classical === undefined ? true : Boolean(ap.classical),
    };
  }

  let normalizedActiveSlotsInput: ActivePaperSlotSettings | undefined;
  if (raw.activePaperSlots !== undefined && raw.activePaperSlots !== null) {
    if (typeof raw.activePaperSlots !== 'object' || Array.isArray(raw.activePaperSlots)) {
      return { valid: false, error: 'Active paper slot settings must be an object.' };
    }
    const rawSlots = raw.activePaperSlots as Record<string, unknown>;
    const slotObj: ActivePaperSlotSettings = { ...DEFAULT_ACTIVE_PAPER_SLOTS };
    for (const key of ALL_PAPER_SLOT_KEYS) {
      if (rawSlots[key] !== undefined) {
        slotObj[key] = Boolean(rawSlots[key]);
      } else if (normalizedActivePapersInput) {
        const paperPart = key.split(':')[1] as QuizPaperGroup;
        slotObj[key] = normalizedActivePapersInput[paperPart];
      }
    }
    normalizedActiveSlotsInput = slotObj;
  }

  const activePaperSlots = getEffectiveActivePaperSlots({
    activePapers: normalizedActivePapersInput,
    activePaperSlots: normalizedActiveSlotsInput,
  });
  if (normalizedActivePapersInput) {
    if (!normalizedActivePapersInput.paper1) {
      activePaperSlots['basics:paper1'] = false;
      activePaperSlots['communities:paper1'] = false;
    }
    if (!normalizedActivePapersInput.paper2) {
      activePaperSlots['basics:paper2'] = false;
      activePaperSlots['communities:paper2'] = false;
    }
    if (!normalizedActivePapersInput.classical) {
      activePaperSlots['basics:classical'] = false;
      activePaperSlots['communities:classical'] = false;
    }
  }
  const activePapers = summarizeActivePapers(activePaperSlots);

  const timerSoundUrlRaw =
    typeof raw.timerSoundUrl === 'string' && raw.timerSoundUrl.trim()
      ? raw.timerSoundUrl.trim()
      : null;
  if (!isAllowedSoundUrl(timerSoundUrlRaw)) {
    return { valid: false, error: 'Invalid timer sound URL.' };
  }

  if (!Array.isArray(raw.questions) || raw.questions.length === 0) {
    return { valid: false, error: 'Quiz must include at least 1 question.' };
  }
  if (raw.questions.length > MAX_QUIZ_QUESTIONS) {
    return { valid: false, error: `Quiz cannot exceed ${MAX_QUIZ_QUESTIONS} questions.` };
  }

  const normalizedQuestions: QuizQuestion[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < raw.questions.length; i++) {
    const qRaw = raw.questions[i];
    if (!qRaw || typeof qRaw !== 'object' || Array.isArray(qRaw)) {
      return { valid: false, error: `Question ${i + 1} is invalid.` };
    }
    const q = qRaw as Record<string, unknown>;
    const rawPrompt = q.prompt ?? q.question ?? q.stem ?? q.text ?? q.title ?? q.q;
    const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';
    if (!prompt || prompt.length > 4000) {
      return { valid: false, error: `Question ${i + 1} must have a prompt (1–4000 characters).` };
    }

    const explicitPaper = normalizeQuizPaperGroup(
      q.paper ?? q.paperGroup ?? q.paper_group ?? q.examPaper ?? q.exam_paper,
    );
    const rawCategoryInput = q.category ?? q.section ?? q.topic ?? q.group ?? q.type;
    const category = rawCategoryInput
      ? normalizePaperCategory(rawCategoryInput)
      : explicitPaper === 'paper2'
        ? 'communities'
        : 'basics';

    const rawQNum = q.questionNumber ?? q.question_number;
    const questionNumber =
      typeof rawQNum === 'string' && rawQNum.trim()
        ? rawQNum.trim().slice(0, 24)
        : typeof rawQNum === 'number' && Number.isFinite(rawQNum)
          ? String(rawQNum)
          : undefined;

    const extractedOptions = extractFlexibleOptions(q);
    if (!extractedOptions || extractedOptions.length < 2 || extractedOptions.length > 8) {
      return {
        valid: false,
        error: `Question ${i + 1} must have between 2 and 8 answer options.`,
      };
    }

    const options: string[] = [];
    for (let optIdx = 0; optIdx < extractedOptions.length; optIdx++) {
      const opt = extractedOptions[optIdx];
      if (!opt || opt.length > 1000) {
        return {
          valid: false,
          error: `Question ${i + 1}, option ${optIdx + 1} must be 1–1000 characters.`,
        };
      }
      options.push(opt);
    }

    const correctIndex = resolveFlexibleCorrectIndex(q, options);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return {
        valid: false,
        error: `Question ${i + 1} has an invalid or missing correct answer.`,
      };
    }

    const rawExplanation =
      q.explanation ?? q.rationale ?? q.reason ?? q.feedback ?? q.note ?? q.solution;
    const explanation =
      typeof rawExplanation === 'string' && rawExplanation.trim()
        ? rawExplanation.trim().slice(0, 2000)
        : 'Review this answer with your administrator.';

    let id =
      typeof q.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(q.id.trim())
        ? q.id.trim()
        : `q-${i + 1}`;
    while (seenIds.has(id)) {
      id = `${id}-${i + 1}`;
    }
    seenIds.add(id);

    const normalized: QuizQuestion = {
      id,
      category,
      prompt,
      options,
      correctIndex,
      explanation,
    };
    if (explicitPaper) {
      normalized.paper = explicitPaper;
    }
    if (questionNumber) {
      normalized.questionNumber = questionNumber;
    }
    normalizedQuestions.push(normalized);
  }

  return {
    valid: true,
    error: null,
    config: {
      title,
      description,
      timerEnabled,
      timerMode,
      timerSeconds: defaultTimer.timerSeconds,
      paperTimers,
      activePapers,
      activePaperSlots,
      timerSoundUrl: timerSoundUrlRaw,
      questions: normalizedQuestions,
      updatedAt: new Date().toISOString(),
    },
  };
}

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      fields.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function recoverCompleteObjectsFromTruncatedArray(rawText: string): unknown[] {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('[')) return [];

  const recovered: unknown[] = [];
  let inString = false;
  let escaped = false;
  let braceDepth = 0;
  let objStart = -1;

  for (let i = 1; i < trimmed.length; i++) {
    const ch = trimmed[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }

    if (ch === '{') {
      if (braceDepth === 0) {
        objStart = i;
      }
      braceDepth++;
    } else if (ch === '}') {
      if (braceDepth > 0) {
        braceDepth--;
        if (braceDepth === 0 && objStart >= 0) {
          const slice = trimmed.slice(objStart, i + 1);
          try {
            const parsedObj = JSON.parse(slice);
            if (parsedObj && typeof parsedObj === 'object' && !Array.isArray(parsedObj)) {
              recovered.push(parsedObj);
            }
          } catch {
            // Skip malformed object
          }
          objStart = -1;
        }
      }
    }
  }

  return recovered;
}

function stripImportArtifacts(rawText: string): string {
  let cleaned = rawText.replace(/^\uFEFF/, '').trim();
  const fenceMatch = /^```(?:json|csv)?\s*\n([\s\S]*?)\n?```$/i.exec(cleaned);
  if (fenceMatch) {
    cleaned = fenceMatch[1].trim();
  }
  return cleaned;
}

function parseJsonWithRecovery(rawText: string): {
  ok: boolean;
  value?: unknown;
  warning?: string;
} {
  const trimmed = stripImportArtifacts(rawText);
  if (!trimmed) {
    return { ok: false };
  }

  try {
    return { ok: true, value: JSON.parse(trimmed) };
  } catch {
    const withoutTrailingCommas = trimmed.replace(/,\s*([}\]])/g, '$1');
    if (withoutTrailingCommas !== trimmed) {
      try {
        return { ok: true, value: JSON.parse(withoutTrailingCommas) };
      } catch {
        // Continue to truncated array recovery
      }
    }

    if (trimmed.startsWith('[')) {
      const recovered = recoverCompleteObjectsFromTruncatedArray(withoutTrailingCommas);
      if (recovered.length > 0) {
        return {
          ok: true,
          value: recovered,
          warning: `Recovered ${recovered.length} complete questions (an incomplete trailing item in the truncated JSON file was skipped).`,
        };
      }
    }
    return { ok: false };
  }
}

function unwrapJsonPayload(
  parsed: unknown,
  depth = 0,
): { value: unknown; warning?: string } {
  if (depth >= 3 || !parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { value: parsed };
  }

  const obj = parsed as Record<string, unknown>;
  const stringKeys = ['content', 'body', 'payload', 'json', 'rawJson', 'questionsJson'];
  for (const key of stringKeys) {
    const candidate = obj[key];
    if (typeof candidate === 'string') {
      const trimmed = stripImportArtifacts(candidate);
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        const inner = parseJsonWithRecovery(trimmed);
        if (inner.ok) {
          const nested = unwrapJsonPayload(inner.value, depth + 1);
          return {
            value: nested.value,
            warning: nested.warning ?? inner.warning,
          };
        }
      }
    }
  }

  return { value: parsed };
}

function extractQuestionsFromJsonObject(
  obj: Record<string, unknown>,
  injectFallbacks = true,
): {
  questions: unknown[] | null;
  hasExplicitPaperKeys: boolean;
  hasExplicitMultiPaperKeys: boolean;
} {
  if (Array.isArray(obj.questions)) {
    return { questions: obj.questions, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
  }
  if (Array.isArray(obj.items)) {
    return { questions: obj.items, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
  }
  if (Array.isArray(obj.data)) {
    return { questions: obj.data, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
  }
  if (Array.isArray(obj.quiz)) {
    return { questions: obj.quiz, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
  }
  if (Array.isArray(obj.records)) {
    return { questions: obj.records, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
  }
  if (Array.isArray(obj.bank)) {
    return { questions: obj.bank, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
  }

  const paper1Arr = obj.paper1 ?? obj.paperOne ?? obj.paper_1;
  const paper2Arr = obj.paper2 ?? obj.paperTwo ?? obj.paper_2;
  const classicalArr = obj.classical ?? obj.classic ?? obj.classifical ?? obj.paper3 ?? obj.paper_3;
  const basicsArr = obj.basics ?? obj.basic;
  const communitiesArr = obj.communities ?? obj.community;

  if (
    Array.isArray(paper1Arr) ||
    Array.isArray(paper2Arr) ||
    Array.isArray(classicalArr) ||
    Array.isArray(basicsArr) ||
    Array.isArray(communitiesArr)
  ) {
    const combined: unknown[] = [];
    const pushTagged = (
      arr: unknown,
      paper: QuizPaperGroup,
      fallbackCategory: 'basics' | 'communities' | null,
    ) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          const resolvedCategory =
            rec.category ?? (fallbackCategory ?? undefined);
          combined.push({
            ...rec,
            paper: rec.paper ?? paper,
            ...(resolvedCategory !== undefined ? { category: resolvedCategory } : {}),
          });
        }
      }
    };

    pushTagged(paper1Arr, 'paper1', injectFallbacks ? 'basics' : null);
    pushTagged(paper2Arr, 'paper2', injectFallbacks ? 'communities' : null);
    pushTagged(classicalArr, 'classical', injectFallbacks ? 'basics' : null);
    pushTagged(basicsArr, 'paper1', 'basics');
    pushTagged(communitiesArr, 'paper2', 'communities');

    return {
      questions: combined,
      hasExplicitPaperKeys: true,
      hasExplicitMultiPaperKeys: Array.isArray(classicalArr) || Array.isArray(paper1Arr) || Array.isArray(paper2Arr),
    };
  }

  // Fallback: merge any array properties whose elements look like question objects
  const dynamicEntries = Object.entries(obj).filter(([, val]) => Array.isArray(val));
  if (dynamicEntries.length > 0) {
    const combined: unknown[] = [];
    for (const [key, arr] of dynamicEntries) {
      const mappedPaper = normalizeQuizPaperGroup(key);
      const keyLower = key.trim().toLowerCase();
      const explicitKeyCat =
        keyLower === 'basics' || keyLower === 'basic'
          ? 'basics'
          : keyLower === 'communities' || keyLower === 'community'
            ? 'communities'
            : null;
      const mappedCat = explicitKeyCat ?? (injectFallbacks ? normalizePaperCategory(key) : undefined);
      for (const item of arr as unknown[]) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          const resolvedCat = rec.category ?? rec.section ?? mappedCat;
          combined.push({
            ...rec,
            ...(mappedPaper && !rec.paper ? { paper: mappedPaper } : {}),
            ...(resolvedCat !== undefined ? { category: resolvedCat } : {}),
          });
        }
      }
    }
    if (combined.length > 0) {
      return {
        questions: combined,
        hasExplicitPaperKeys: dynamicEntries.length > 1,
        hasExplicitMultiPaperKeys: dynamicEntries.length > 1,
      };
    }
  }

  return { questions: null, hasExplicitPaperKeys: false, hasExplicitMultiPaperKeys: false };
}

export function parseQuizImportText(
  content: string,
  filename = 'quiz.json',
): {
  valid: boolean;
  error: string | null;
  warning?: string;
  partial?: {
    title?: string;
    description?: string;
    timerEnabled?: boolean;
    timerMode?: QuizTimerMode;
    timerSeconds?: number;
    questions: QuizQuestion[];
  };
} {
  const trimmed = stripImportArtifacts(content);
  if (!trimmed) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }

  const isCsv =
    filename.toLowerCase().endsWith('.csv') || (!trimmed.startsWith('{') && !trimmed.startsWith('['));

  if (!isCsv) {
    const initial = parseJsonWithRecovery(trimmed);
    if (!initial.ok) {
      return { valid: false, error: 'Invalid JSON format.' };
    }

    const unwrapped = unwrapJsonPayload(initial.value);
    const warning = unwrapped.warning ?? initial.warning;
    const parsed = unwrapped.value;

    if (Array.isArray(parsed)) {
      const check = validateAndNormalizeQuizConfig({
        ...DEFAULT_QUIZ_CONFIG,
        questions: parsed,
      });
      if (!check.valid || !check.config) {
        return { valid: false, error: check.error || 'Invalid quiz questions JSON.' };
      }
      return { valid: true, error: null, warning, partial: { questions: check.config.questions } };
    }

    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Record<string, unknown>;
      const extracted = extractQuestionsFromJsonObject(obj);
      const candidate = {
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title : DEFAULT_QUIZ_CONFIG.title,
        description:
          typeof obj.description === 'string' ? obj.description : DEFAULT_QUIZ_CONFIG.description,
        timerEnabled: obj.timerEnabled !== undefined ? Boolean(obj.timerEnabled) : true,
        timerMode: obj.timerMode === 'per_question' ? 'per_question' : 'per_quiz',
        timerSeconds: obj.timerSeconds !== undefined ? Number(obj.timerSeconds) : 300,
        questions: extracted.questions,
      };
      const check = validateAndNormalizeQuizConfig(candidate);
      if (!check.valid || !check.config) {
        return { valid: false, error: check.error || 'Invalid quiz JSON payload.' };
      }
      return {
        valid: true,
        error: null,
        warning,
        partial: {
          title: typeof obj.title === 'string' && obj.title.trim() ? check.config.title : undefined,
          description: typeof obj.description === 'string' ? check.config.description : undefined,
          timerEnabled: obj.timerEnabled !== undefined ? check.config.timerEnabled : undefined,
          timerMode: obj.timerMode !== undefined ? check.config.timerMode : undefined,
          timerSeconds: obj.timerSeconds !== undefined ? check.config.timerSeconds : undefined,
          questions: check.config.questions,
        },
      };
    }

    return { valid: false, error: 'JSON must be an array of questions or a quiz object.' };
  }

  // Flexible CSV parsing supporting both headered and headerless CSV files
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { valid: false, error: 'CSV file contains no rows.' };
  }

  const firstRowCols = splitCsvLine(lines[0]).map((c) => c.trim().toLowerCase());
  const isKnownCsvHeader = firstRowCols.some((col) =>
    [
      'prompt',
      'question',
      'stem',
      'option1',
      'optiona',
      'option_a',
      'a',
      'choice1',
      'correctindex',
      'correct_index',
      'correctanswer',
      'correct_answer',
      'answer',
    ].includes(col.replace(/[^a-z0-9_]/g, '')),
  );

  const startIndex = isKnownCsvHeader ? 1 : 0;

  if (lines.length <= startIndex) {
    return { valid: false, error: 'CSV must include at least one question row.' };
  }

  const parsedQuestions: QuizQuestion[] = [];
  if (isKnownCsvHeader) {
    const colIndex = (aliases: string[]): number =>
      firstRowCols.findIndex((h) => aliases.includes(h.replace(/[^a-z0-9_]/g, '')));

    const idxCategory = colIndex(['category', 'section', 'topic', 'group', 'type']);
    const idxPaper = colIndex(['paper', 'papergroup', 'paper_group', 'exampaper', 'exam_paper']);
    const idxQNum = colIndex(['question_number', 'questionnumber', 'qnum', 'no', 'number', 'num']);
    const idxPrompt = colIndex(['prompt', 'question', 'stem', 'text', 'title']);
    const idxCorrect = colIndex([
      'correctindex',
      'correct_index',
      'answerindex',
      'answer_index',
      'correctanswer',
      'correct_answer',
      'correctoption',
      'correct_option',
      'correct',
      'answer',
      'ans',
    ]);
    const idxExplanation = colIndex([
      'explanation',
      'rationale',
      'reason',
      'feedback',
      'note',
      'solution',
    ]);

    const optionColSets = [
      ['option1', 'option2', 'option3', 'option4', 'option5', 'option6', 'option7', 'option8'],
      ['optiona', 'optionb', 'optionc', 'optiond', 'optione', 'optionf'],
      ['option_a', 'option_b', 'option_c', 'option_d', 'option_e', 'option_f'],
      ['choice1', 'choice2', 'choice3', 'choice4', 'choice5', 'choice6'],
      ['a', 'b', 'c', 'd', 'e', 'f'],
    ];

    let optionColIndices: number[] = [];
    for (const set of optionColSets) {
      const matched = set
        .map((name) => firstRowCols.findIndex((h) => h.replace(/[^a-z0-9_]/g, '') === name))
        .filter((i) => i >= 0);
      if (matched.length >= 2) {
        optionColIndices = matched;
        break;
      }
    }

    if (idxPrompt < 0 || optionColIndices.length < 2 || idxCorrect < 0) {
      return {
        valid: false,
        error:
          'CSV header must include prompt/question, at least two option columns (e.g. option1..option4 or a..d), and correctIndex/answer.',
      };
    }

    for (let rowIdx = startIndex; rowIdx < lines.length; rowIdx++) {
      const cols = splitCsvLine(lines[rowIdx]);
      const rawCategory = idxCategory >= 0 ? (cols[idxCategory] ?? '').trim() : '';
      const rawPaper = idxPaper >= 0 ? normalizeQuizPaperGroup(cols[idxPaper]) : null;
      const rawQNum = idxQNum >= 0 ? (cols[idxQNum] ?? '').trim() : '';
      const rawPrompt = (cols[idxPrompt] ?? '').trim();
      const options = optionColIndices.map((i) => (cols[i] ?? '').trim()).filter(Boolean);
      const rawCorrect = (cols[idxCorrect] ?? '').trim();
      const explanation =
        idxExplanation >= 0 ? (cols[idxExplanation] ?? '').trim() : '';

      const correctIndex = resolveFlexibleCorrectIndex({ answer: rawCorrect }, options);

      const qObj: QuizQuestion = {
        id: `csv-${rowIdx + 1}`,
        category: rawCategory || 'basics',
        prompt: rawPrompt,
        options,
        correctIndex,
        explanation: explanation || 'Verified answer.',
      };
      if (rawPaper) qObj.paper = rawPaper;
      if (rawQNum) qObj.questionNumber = rawQNum;
      parsedQuestions.push(qObj);
    }
  } else {
    for (let rowIdx = startIndex; rowIdx < lines.length; rowIdx++) {
      const cols = splitCsvLine(lines[rowIdx]);
      if (cols.length < 5) {
        return {
          valid: false,
          error: `CSV row ${rowIdx + 1} needs at least: category, prompt, option1, option2, correctIndex.`,
        };
      }

      const [rawCategory, rawPrompt, opt1, opt2, opt3, opt4, rawCorrect, rawExplanation] = cols;
      let options: string[];
      let correctStr: string;
      let explanation: string;

      if (cols.length >= 7) {
        options = [opt1, opt2, opt3, opt4].filter((o) => typeof o === 'string' && o.length > 0);
        correctStr = rawCorrect ?? '0';
        explanation = rawExplanation || '';
      } else {
        options = cols.slice(2, cols.length - 1).filter(Boolean);
        correctStr = cols[cols.length - 1] ?? '0';
        explanation = '';
      }

      const correctIndex = resolveFlexibleCorrectIndex({ answer: correctStr }, options);

      parsedQuestions.push({
        id: `csv-${rowIdx + 1}`,
        category: rawCategory || 'basics',
        prompt: rawPrompt || '',
        options,
        correctIndex,
        explanation: explanation || 'Verified answer.',
      });
    }
  }

  const check = validateAndNormalizeQuizConfig({
    ...DEFAULT_QUIZ_CONFIG,
    questions: parsedQuestions,
  });

  if (!check.valid || !check.config) {
    return { valid: false, error: check.error || 'Invalid CSV rows.' };
  }

  return { valid: true, error: null, partial: { questions: check.config.questions } };
}

function normalizeCsvInputIfCategoryMissing(
  trimmed: string,
  fallbackCategory: 'basics' | 'communities',
): {
  normalizedContent: string;
  explicitMeta: Array<{ hasCategory: boolean; rawCategory: string; hasPaper: boolean }>;
} {
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return { normalizedContent: trimmed, explicitMeta: [] };
  }

  const headerCols = splitCsvLine(lines[0]).map((c) =>
    c.trim().toLowerCase().replace(/[^a-z0-9_]/g, ''),
  );
  const categoryIdx = headerCols.findIndex((c) =>
    ['category', 'section', 'topic', 'group', 'type'].includes(c),
  );
  const paperIdx = headerCols.findIndex((c) =>
    ['paper', 'papergroup', 'paper_group', 'exampaper', 'exam_paper'].includes(c),
  );
  const hasHeaderKeywords = headerCols.some((c) =>
    [
      'prompt',
      'question',
      'stem',
      'option1',
      'optiona',
      'option_a',
      'a',
      'choice1',
      'correctindex',
      'correct_index',
      'correctanswer',
      'correct_answer',
      'answer',
    ].includes(c),
  );

  if (hasHeaderKeywords) {
    const explicitMeta = lines.slice(1).map((line) => {
      const cols = splitCsvLine(line);
      const rawCat = categoryIdx >= 0 ? (cols[categoryIdx] ?? '').trim() : '';
      return {
        hasCategory: rawCat.length > 0,
        rawCategory: rawCat,
        hasPaper: paperIdx >= 0 && (cols[paperIdx] ?? '').trim().length > 0,
      };
    });
    return { normalizedContent: trimmed, explicitMeta };
  }

  const firstToken = normalizePaperCategory(headerCols[0] || '');
  const firstColIsCategory =
    headerCols[0] === 'basics' ||
    headerCols[0] === 'basic' ||
    headerCols[0] === 'communities' ||
    headerCols[0] === 'community';

  if (!firstColIsCategory && firstToken !== 'basics' && firstToken !== 'communities') {
    const normalizedContent = lines.map((line) => `${fallbackCategory},${line}`).join('\n');
    const explicitMeta = lines.map(() => ({
      hasCategory: false,
      rawCategory: '',
      hasPaper: false,
    }));
    return { normalizedContent, explicitMeta };
  }

  const explicitMeta = lines.map((line) => {
    const cols = splitCsvLine(line);
    const rawCat = (cols[0] ?? '').trim();
    return {
      hasCategory: rawCat.length > 0,
      rawCategory: rawCat,
      hasPaper: false,
    };
  });
  return { normalizedContent: trimmed, explicitMeta };
}

function getRawQuestionExplicitMetadata(content: string): Array<{
  hasCategory: boolean;
  rawCategory: string;
  hasPaper: boolean;
}> | null {
  const trimmed = stripImportArtifacts(content);
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return null;
  }
  const initial = parseJsonWithRecovery(trimmed);
  if (!initial.ok) return null;
  const unwrapped = unwrapJsonPayload(initial.value).value;
  const rawArray = Array.isArray(unwrapped)
    ? unwrapped
    : unwrapped && typeof unwrapped === 'object'
      ? extractQuestionsFromJsonObject(unwrapped as Record<string, unknown>, false).questions
      : null;
  if (!Array.isArray(rawArray)) return null;
  return rawArray.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { hasCategory: false, rawCategory: '', hasPaper: false };
    }
    const rec = item as Record<string, unknown>;
    const rawCatVal = rec.category ?? rec.section ?? rec.topic ?? rec.group ?? rec.type;
    const rawPaperVal = rec.paper ?? rec.paperGroup ?? rec.paper_group ?? rec.examPaper ?? rec.exam_paper;
    return {
      hasCategory: rawCatVal !== undefined && rawCatVal !== null && String(rawCatVal).trim() !== '',
      rawCategory: rawCatVal ? String(rawCatVal).trim() : '',
      hasPaper: rawPaperVal !== undefined && rawPaperVal !== null && String(rawPaperVal).trim() !== '',
    };
  });
}

function validateAndResolveStrictCategory(
  q: QuizQuestion,
  index: number,
  meta: { hasCategory: boolean; rawCategory: string } | undefined,
  strategy: QuizCategoryStrategy,
  strictCategory: boolean,
): { valid: boolean; error?: string; category?: 'basics' | 'communities' } {
  const displayRef = q.questionNumber ? `Question #${q.questionNumber}` : `Question ${index + 1}`;
  const isRecognizedStrictCat = q.category === 'basics' || q.category === 'communities';

  if (meta?.hasCategory && strictCategory && !isRecognizedStrictCat) {
    return {
      valid: false,
      error: `Strict validation failed: ${displayRef} specifies unrecognized category "${meta.rawCategory}". Only Basic Questions ("basics") or Community Questions ("communities") are permitted.`,
    };
  }

  if (strategy === 'basics') {
    if (strictCategory && meta?.hasCategory && q.category === 'communities') {
      return {
        valid: false,
        error: `Strict validation failed: ${displayRef} is explicitly marked "${meta.rawCategory}" (Community Questions), which conflicts with Basic Questions Only.`,
      };
    }
    return { valid: true, category: 'basics' };
  }

  if (strategy === 'communities') {
    if (strictCategory && meta?.hasCategory && q.category === 'basics') {
      return {
        valid: false,
        error: `Strict validation failed: ${displayRef} is explicitly marked "${meta.rawCategory}" (Basic Questions), which conflicts with Community Questions Only.`,
      };
    }
    return { valid: true, category: 'communities' };
  }

  if (meta?.hasCategory && isRecognizedStrictCat) {
    return {
      valid: true,
      category: q.category === 'communities' ? 'communities' : 'basics',
    };
  }

  return {
    valid: true,
    category: classifyQuestionCategory(q.prompt, q.options, q.explanation),
  };
}

export function parsePaperQuizImportText(
  content: string,
  targetPaper: QuizPaperGroup,
  categoryStrategy: QuizCategoryStrategy = 'basics',
  filename = 'questions.json',
  options?: { strictCategory?: boolean },
): {
  valid: boolean;
  error: string | null;
  warning?: string;
  questions?: QuizQuestion[];
  basicsCount?: number;
  communitiesCount?: number;
} {
  const strictCategory = options?.strictCategory ?? true;
  const trimmed = stripImportArtifacts(content);
  if (!trimmed) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }

  const isCsv =
    filename.toLowerCase().endsWith('.csv') || (!trimmed.startsWith('{') && !trimmed.startsWith('['));

  let contentToParse = content;
  let explicitMeta = getRawQuestionExplicitMetadata(content);

  if (isCsv) {
    const csvPrep = normalizeCsvInputIfCategoryMissing(
      trimmed,
      categoryStrategy === 'communities' ? 'communities' : 'basics',
    );
    contentToParse = csvPrep.normalizedContent;
    explicitMeta = csvPrep.explicitMeta;
  }

  const parsed = parseQuizImportText(contentToParse, filename);
  if (!parsed.valid || !parsed.partial) {
    return { valid: false, error: parsed.error || 'Invalid quiz questions file.' };
  }

  const batchSeed = `${targetPaper}-${Date.now().toString(36)}`;

  let basicsCount = 0;
  let communitiesCount = 0;
  const scopedQuestions: QuizQuestion[] = [];

  for (let index = 0; index < parsed.partial.questions.length; index++) {
    const q = parsed.partial.questions[index];
    const catCheck = validateAndResolveStrictCategory(
      q,
      index,
      explicitMeta?.[index],
      categoryStrategy,
      strictCategory,
    );
    if (!catCheck.valid || !catCheck.category) {
      return { valid: false, error: catCheck.error || 'Category validation failed.' };
    }

    if (catCheck.category === 'communities') {
      communitiesCount += 1;
    } else {
      basicsCount += 1;
    }

    scopedQuestions.push({
      ...q,
      id: `${batchSeed}-${index + 1}`,
      paper: targetPaper,
      category: catCheck.category,
    });
  }

  return {
    valid: true,
    error: null,
    warning: parsed.warning,
    questions: scopedQuestions,
    basicsCount,
    communitiesCount,
  };
}

export function parseCombinedMultiPaperImportText(
  content: string,
  categoryStrategy: QuizCategoryStrategy = 'auto',
  filename = 'questions.json',
  options?: { strictCategory?: boolean },
): {
  valid: boolean;
  error: string | null;
  warning?: string;
  paper1Questions?: QuizQuestion[];
  paper2Questions?: QuizQuestion[];
  classicalQuestions?: QuizQuestion[];
  basicsCount?: number;
  communitiesCount?: number;
  classificationMode?: 'explicit_labels' | 'split_three_papers';
} {
  const strictCategory = options?.strictCategory ?? true;
  const parsed = parseQuizImportText(content, filename);
  if (!parsed.valid || !parsed.partial) {
    return { valid: false, error: parsed.error || 'Invalid quiz questions file.' };
  }

  const allQuestions = parsed.partial.questions;
  const explicitMeta = getRawQuestionExplicitMetadata(content);
  const hasExplicitPaperAssignments = allQuestions.some((q) => Boolean(q.paper));
  const batchSeed = Date.now().toString(36);

  const paper1Questions: QuizQuestion[] = [];
  const paper2Questions: QuizQuestion[] = [];
  const classicalQuestions: QuizQuestion[] = [];

  let basicsCount = 0;
  let communitiesCount = 0;

  for (let idx = 0; idx < allQuestions.length; idx++) {
    const q = allQuestions[idx];
    const catCheck = validateAndResolveStrictCategory(
      q,
      idx,
      explicitMeta?.[idx],
      categoryStrategy,
      strictCategory,
    );
    if (!catCheck.valid || !catCheck.category) {
      return { valid: false, error: catCheck.error || 'Category validation failed.' };
    }

    const resolvedCategory = catCheck.category;
    if (resolvedCategory === 'communities') {
      communitiesCount += 1;
    } else {
      basicsCount += 1;
    }

    let resolvedPaper: QuizPaperGroup;
    if (hasExplicitPaperAssignments && q.paper) {
      resolvedPaper = q.paper;
    } else {
      const third = Math.ceil(allQuestions.length / 3);
      if (idx < third) {
        resolvedPaper = 'paper1';
      } else if (idx < third * 2) {
        resolvedPaper = 'paper2';
      } else {
        resolvedPaper = 'classical';
      }
    }

    const mapped: QuizQuestion = {
      ...q,
      id: `${resolvedPaper}-${resolvedCategory}-${batchSeed}-${idx + 1}`,
      paper: resolvedPaper,
      category: resolvedCategory,
    };

    if (resolvedPaper === 'paper1') paper1Questions.push(mapped);
    else if (resolvedPaper === 'paper2') paper2Questions.push(mapped);
    else classicalQuestions.push(mapped);
  }

  return {
    valid: true,
    error: null,
    warning: parsed.warning,
    paper1Questions,
    paper2Questions,
    classicalQuestions,
    basicsCount,
    communitiesCount,
    classificationMode: hasExplicitPaperAssignments ? 'explicit_labels' : 'split_three_papers',
  };
}

export function parseCategoryQuizImportText(
  content: string,
  targetCategory: 'basics' | 'communities',
  filename = 'questions.json',
): {
  valid: boolean;
  error: string | null;
  warning?: string;
  questions?: QuizQuestion[];
} {
  const trimmed = content.trim();
  if (!trimmed) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }

  const isCsv =
    filename.toLowerCase().endsWith('.csv') ||
    (!trimmed.startsWith('{') && !trimmed.startsWith('['));

  let normalizedContent = trimmed;
  if (isCsv) {
    const lines = trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) {
      return { valid: false, error: 'CSV file contains no rows.' };
    }
    const headerCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
    const hasCategoryCol = headerCols[0] === 'category' || headerCols[0] === 'paper';
    const looksLikePromptHeader =
      headerCols[0] === 'prompt' || headerCols[0] === 'question';

    if (looksLikePromptHeader && !hasCategoryCol) {
      normalizedContent = lines
        .map((line, idx) => (idx === 0 ? `category,${line}` : `${targetCategory},${line}`))
        .join('\n');
    } else if (!looksLikePromptHeader && !hasCategoryCol) {
      const firstToken = normalizePaperCategory(headerCols[0] || '');
      if (firstToken !== 'basics' && firstToken !== 'communities') {
        normalizedContent = lines.map((line) => `${targetCategory},${line}`).join('\n');
      }
    }
  }

  const parsed = parseQuizImportText(normalizedContent, filename);
  if (!parsed.valid || !parsed.partial) {
    return { valid: false, error: parsed.error || 'Invalid quiz questions file.' };
  }

  const batchPrefix = `${targetCategory}-${Date.now().toString(36)}`;
  const scopedQuestions: QuizQuestion[] = parsed.partial.questions.map((q, index) => ({
    ...q,
    id: `${batchPrefix}-${index + 1}`,
    category: targetCategory,
    paper: q.paper ?? (targetCategory === 'communities' ? 'paper2' : 'paper1'),
  }));

  return {
    valid: true,
    error: null,
    warning: parsed.warning,
    questions: scopedQuestions,
  };
}

export function parseAndClassifyQuizImportText(
  content: string,
  filename = 'questions.json',
): {
  valid: boolean;
  error: string | null;
  warning?: string;
  paper1Questions?: QuizQuestion[];
  paper2Questions?: QuizQuestion[];
  classificationMode?: 'explicit_labels' | 'split_halves';
} {
  const parsed = parseQuizImportText(content, filename);
  if (!parsed.valid || !parsed.partial) {
    return { valid: false, error: parsed.error || 'Invalid quiz questions file.' };
  }

  const allQuestions = parsed.partial.questions;
  const hasAnyCommunities = allQuestions.some((q) => q.category === 'communities');
  const hasAnyExplicitNonDefault = allQuestions.some(
    (q) => q.category === 'communities' || q.category !== 'basics',
  );

  // Also check raw JSON for explicit category/paper keys before defaulting to 'basics'
  let rawExplicitCount = 0;
  const trimmed = content.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const initial = parseJsonWithRecovery(trimmed);
    if (initial.ok) {
      const unwrapped = unwrapJsonPayload(initial.value).value;
      const rawArray = Array.isArray(unwrapped)
        ? unwrapped
        : unwrapped && typeof unwrapped === 'object'
          ? extractQuestionsFromJsonObject(unwrapped as Record<string, unknown>).questions
          : null;
      if (Array.isArray(rawArray)) {
        rawExplicitCount = rawArray.filter((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
          const rec = item as Record<string, unknown>;
          return Boolean(rec.category ?? rec.paper ?? rec.section ?? rec.topic ?? rec.group);
        }).length;
      }
    }
  } else {
    rawExplicitCount = hasAnyExplicitNonDefault ? allQuestions.length : 0;
  }

  const batchSeed = Date.now().toString(36);
  const useExplicitLabels = hasAnyCommunities || (rawExplicitCount > 0 && hasAnyExplicitNonDefault);

  if (useExplicitLabels) {
    const paper1Questions: QuizQuestion[] = [];
    const paper2Questions: QuizQuestion[] = [];

    allQuestions.forEach((q, idx) => {
      if (q.category === 'communities') {
        paper2Questions.push({
          ...q,
          id: `communities-${batchSeed}-${idx + 1}`,
          category: 'communities',
          paper: q.paper ?? 'paper2',
        });
      } else {
        paper1Questions.push({
          ...q,
          id: `basics-${batchSeed}-${idx + 1}`,
          category: 'basics',
          paper: q.paper ?? 'paper1',
        });
      }
    });

    return {
      valid: true,
      error: null,
      warning: parsed.warning,
      paper1Questions,
      paper2Questions,
      classificationMode: 'explicit_labels',
    };
  }

  // Group first half into Paper 1 (Basic Questions) and second half into Paper 2 (Community Questions)
  const splitIdx = Math.ceil(allQuestions.length / 2);
  const paper1Questions: QuizQuestion[] = allQuestions.slice(0, splitIdx).map((q, idx) => ({
    ...q,
    id: `basics-${batchSeed}-${idx + 1}`,
    category: 'basics',
    paper: q.paper ?? 'paper1',
  }));
  const paper2Questions: QuizQuestion[] = allQuestions.slice(splitIdx).map((q, idx) => ({
    ...q,
    id: `communities-${batchSeed}-${idx + 1}`,
    category: 'communities',
    paper: q.paper ?? 'paper2',
  }));

  return {
    valid: true,
    error: null,
    warning: parsed.warning,
    paper1Questions,
    paper2Questions,
    classificationMode: 'split_halves',
  };
}
