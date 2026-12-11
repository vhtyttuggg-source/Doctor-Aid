import { BASICS_COMMUNITIES_QUESTIONS, type QuizQuestion } from '../data/basicsCommunitiesQuiz.ts';

export type QuizTimerMode = 'per_quiz' | 'per_question';

export interface PaperTimerSettings {
  timerEnabled: boolean;
  timerMode: QuizTimerMode;
  timerSeconds: number;
}

export interface QuizConfig {
  title: string;
  description: string;
  timerEnabled: boolean;
  timerMode: QuizTimerMode;
  timerSeconds: number;
  paperTimers?: {
    basics?: PaperTimerSettings;
    communities?: PaperTimerSettings;
  };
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
  timerSoundUrl: null,
  questions: BASICS_COMMUNITIES_QUESTIONS,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export function getEffectivePaperTimer(config: QuizConfig, topic: string): PaperTimerSettings {
  const normalized = normalizePaperCategory(topic);
  const specific =
    normalized === 'communities' ? config.paperTimers?.communities : config.paperTimers?.basics;

  if (specific) {
    return {
      timerEnabled: Boolean(specific.timerEnabled),
      timerMode: specific.timerMode === 'per_question' ? 'per_question' : 'per_quiz',
      timerSeconds: Math.max(
        MIN_TIMER_SECONDS,
        Math.min(MAX_TIMER_SECONDS, Math.round(Number(specific.timerSeconds) || config.timerSeconds || 300)),
      ),
    };
  }

  return {
    timerEnabled: Boolean(config.timerEnabled),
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
    cleaned === '1'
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
    cleaned === '2'
  ) {
    return 'communities';
  }
  return cleaned.replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'basics';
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
      .sort(([a], [b]) => a.localeCompare(b))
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

  if (typeof rawCandidate === 'string') {
    const trimmed = rawCandidate.trim();
    if (/^\d+$/.test(trimmed)) {
      return Number.parseInt(trimmed, 10);
    }
    const letterMatch = /^(?:option\s*)?([a-h])[\).\s]*$/i.exec(trimmed);
    if (letterMatch) {
      return letterMatch[1].toUpperCase().charCodeAt(0) - 65;
    }
    const exactMatchIdx = options.findIndex(
      (opt) => opt.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (exactMatchIdx >= 0) {
      return exactMatchIdx;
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
    return { valid: true, settings: fallback };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Paper timer settings must be an object.' };
  }
  const obj = raw as Record<string, unknown>;
  const timerEnabled = obj.timerEnabled !== undefined ? Boolean(obj.timerEnabled) : fallback.timerEnabled;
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
      timerEnabled,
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
  const timerEnabled = Boolean(raw.timerEnabled);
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
    const basicsCheck = normalizePaperTimerInput(pt.basics, defaultTimer);
    if (!basicsCheck.valid || !basicsCheck.settings) {
      return { valid: false, error: basicsCheck.error || 'Invalid Paper 1 timer settings.' };
    }
    const communitiesCheck = normalizePaperTimerInput(pt.communities, defaultTimer);
    if (!communitiesCheck.valid || !communitiesCheck.settings) {
      return { valid: false, error: communitiesCheck.error || 'Invalid Paper 2 timer settings.' };
    }
    paperTimers = {
      basics: basicsCheck.settings,
      communities: communitiesCheck.settings,
    };
  }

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

    const rawCategoryInput = q.category ?? q.paper ?? q.section ?? q.topic ?? q.group ?? q.type;
    const category = normalizePaperCategory(rawCategoryInput);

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

    normalizedQuestions.push({
      id,
      category,
      prompt,
      options,
      correctIndex,
      explanation,
    });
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

function extractQuestionsFromJsonObject(obj: Record<string, unknown>): {
  questions: unknown[] | null;
  hasExplicitPaperKeys: boolean;
} {
  if (Array.isArray(obj.questions)) {
    return { questions: obj.questions, hasExplicitPaperKeys: false };
  }
  if (Array.isArray(obj.items)) {
    return { questions: obj.items, hasExplicitPaperKeys: false };
  }
  if (Array.isArray(obj.data)) {
    return { questions: obj.data, hasExplicitPaperKeys: false };
  }
  if (Array.isArray(obj.quiz)) {
    return { questions: obj.quiz, hasExplicitPaperKeys: false };
  }
  if (Array.isArray(obj.records)) {
    return { questions: obj.records, hasExplicitPaperKeys: false };
  }
  if (Array.isArray(obj.bank)) {
    return { questions: obj.bank, hasExplicitPaperKeys: false };
  }

  const p1Raw = obj.paper1 ?? obj.paperOne ?? obj.paper_1 ?? obj.basics ?? obj.basic;
  const p2Raw = obj.paper2 ?? obj.paperTwo ?? obj.paper_2 ?? obj.communities ?? obj.community;

  if (Array.isArray(p1Raw) || Array.isArray(p2Raw)) {
    const combined: unknown[] = [];
    if (Array.isArray(p1Raw)) {
      for (const item of p1Raw) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          combined.push({ ...(item as Record<string, unknown>), category: 'basics' });
        }
      }
    }
    if (Array.isArray(p2Raw)) {
      for (const item of p2Raw) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          combined.push({ ...(item as Record<string, unknown>), category: 'communities' });
        }
      }
    }
    return { questions: combined, hasExplicitPaperKeys: true };
  }

  // Fallback: merge any array properties whose elements look like question objects
  const dynamicEntries = Object.entries(obj).filter(([, val]) => Array.isArray(val));
  if (dynamicEntries.length > 0) {
    const combined: unknown[] = [];
    for (const [key, arr] of dynamicEntries) {
      const mappedCat = normalizePaperCategory(key);
      for (const item of arr as unknown[]) {
        if (item && typeof item === 'object' && !Array.isArray(item)) {
          const rec = item as Record<string, unknown>;
          combined.push({
            ...rec,
            category: rec.category ?? rec.paper ?? rec.section ?? mappedCat,
          });
        }
      }
    }
    if (combined.length > 0) {
      return { questions: combined, hasExplicitPaperKeys: dynamicEntries.length > 1 };
    }
  }

  return { questions: null, hasExplicitPaperKeys: false };
}

export function parseQuizImportText(
  content: string,
  filename = 'quiz.json',
): {
  valid: boolean;
  error: string | null;
  partial?: {
    title?: string;
    description?: string;
    timerEnabled?: boolean;
    timerMode?: QuizTimerMode;
    timerSeconds?: number;
    questions: QuizQuestion[];
  };
} {
  const trimmed = content.trim();
  if (!trimmed) {
    return { valid: false, error: 'Uploaded file is empty.' };
  }

  const isCsv =
    filename.toLowerCase().endsWith('.csv') || (!trimmed.startsWith('{') && !trimmed.startsWith('['));

  if (!isCsv) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { valid: false, error: 'Invalid JSON format.' };
    }

    if (Array.isArray(parsed)) {
      const check = validateAndNormalizeQuizConfig({
        ...DEFAULT_QUIZ_CONFIG,
        questions: parsed,
      });
      if (!check.valid || !check.config) {
        return { valid: false, error: check.error || 'Invalid quiz questions JSON.' };
      }
      return { valid: true, error: null, partial: { questions: check.config.questions } };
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

  // CSV parsing: category,prompt,option1,option2,option3,option4,correctIndex,explanation
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return { valid: false, error: 'CSV file contains no rows.' };
  }

  const headerLower = lines[0].toLowerCase();
  const startIndex = headerLower.includes('prompt') && headerLower.includes('option') ? 1 : 0;

  if (lines.length <= startIndex) {
    return { valid: false, error: 'CSV must include at least one question row.' };
  }

  const parsedQuestions: QuizQuestion[] = [];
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

    let correctIndex = Number.parseInt(correctStr, 10);
    if (Number.isNaN(correctIndex) && /^[a-d]$/i.test(correctStr.trim())) {
      correctIndex = correctStr.trim().toUpperCase().charCodeAt(0) - 65;
    }

    parsedQuestions.push({
      id: `csv-${rowIdx + 1}`,
      category: rawCategory || 'basics',
      prompt: rawPrompt || '',
      options,
      correctIndex,
      explanation: explanation || 'Verified answer.',
    });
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

export function parseCategoryQuizImportText(
  content: string,
  targetCategory: 'basics' | 'communities',
  filename = 'questions.json',
): {
  valid: boolean;
  error: string | null;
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
  }));

  return {
    valid: true,
    error: null,
    questions: scopedQuestions,
  };
}

export function parseAndClassifyQuizImportText(
  content: string,
  filename = 'questions.json',
): {
  valid: boolean;
  error: string | null;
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
    try {
      const rawJson = JSON.parse(trimmed) as unknown;
      const rawArray = Array.isArray(rawJson)
        ? rawJson
        : rawJson && typeof rawJson === 'object'
          ? extractQuestionsFromJsonObject(rawJson as Record<string, unknown>).questions
          : null;
      if (Array.isArray(rawArray)) {
        rawExplicitCount = rawArray.filter((item) => {
          if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
          const rec = item as Record<string, unknown>;
          return Boolean(rec.category ?? rec.paper ?? rec.section ?? rec.topic ?? rec.group);
        }).length;
      }
    } catch {
      // Already parsed above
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
        });
      } else {
        paper1Questions.push({
          ...q,
          id: `basics-${batchSeed}-${idx + 1}`,
          category: 'basics',
        });
      }
    });

    return {
      valid: true,
      error: null,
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
  }));
  const paper2Questions: QuizQuestion[] = allQuestions.slice(splitIdx).map((q, idx) => ({
    ...q,
    id: `communities-${batchSeed}-${idx + 1}`,
    category: 'communities',
  }));

  return {
    valid: true,
    error: null,
    paper1Questions,
    paper2Questions,
    classificationMode: 'split_halves',
  };
}

