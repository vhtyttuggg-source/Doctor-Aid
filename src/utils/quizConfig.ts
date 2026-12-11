import { BASICS_COMMUNITIES_QUESTIONS, type QuizQuestion } from '../data/basicsCommunitiesQuiz.ts';

export type QuizTimerMode = 'per_quiz' | 'per_question';

export interface QuizConfig {
  title: string;
  description: string;
  timerEnabled: boolean;
  timerMode: QuizTimerMode;
  timerSeconds: number;
  timerSoundUrl: string | null;
  questions: QuizQuestion[];
  updatedAt: string;
}

export const MIN_TIMER_SECONDS = 5;
export const MAX_TIMER_SECONDS = 7200;
export const MAX_QUIZ_QUESTIONS = 100;

export const DEFAULT_QUIZ_CONFIG: QuizConfig = {
  title: 'Basics & Communities Quiz',
  description: 'Interactive educational assessment covering core workspace principles and community standards.',
  timerEnabled: true,
  timerMode: 'per_quiz',
  timerSeconds: 300,
  timerSoundUrl: null,
  questions: BASICS_COMMUNITIES_QUESTIONS,
  updatedAt: '2026-01-01T00:00:00.000Z',
};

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

  const timerSoundUrlRaw = typeof raw.timerSoundUrl === 'string' && raw.timerSoundUrl.trim()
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
    const prompt = typeof q.prompt === 'string' ? q.prompt.trim() : '';
    if (!prompt || prompt.length > 500) {
      return { valid: false, error: `Question ${i + 1} must have a prompt (1–500 characters).` };
    }

    const rawCategory = typeof q.category === 'string' ? q.category.trim().toLowerCase() : 'basics';
    const category = rawCategory.replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'basics';

    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 6) {
      return { valid: false, error: `Question ${i + 1} must have between 2 and 6 answer options.` };
    }
    const options: string[] = [];
    for (let optIdx = 0; optIdx < q.options.length; optIdx++) {
      const opt = typeof q.options[optIdx] === 'string' ? (q.options[optIdx] as string).trim() : '';
      if (!opt || opt.length > 250) {
        return {
          valid: false,
          error: `Question ${i + 1}, option ${optIdx + 1} must be 1–250 characters.`,
        };
      }
      options.push(opt);
    }

    const correctIndex = Number(q.correctIndex);
    if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
      return {
        valid: false,
        error: `Question ${i + 1} has an invalid correct answer index.`,
      };
    }

    const explanation =
      typeof q.explanation === 'string' && q.explanation.trim()
        ? q.explanation.trim().slice(0, 500)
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
      timerSeconds: Math.round(parsedSeconds),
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

  const isCsv = filename.toLowerCase().endsWith('.csv') || (!trimmed.startsWith('{') && !trimmed.startsWith('['));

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
      const candidate = {
        title: typeof obj.title === 'string' && obj.title.trim() ? obj.title : DEFAULT_QUIZ_CONFIG.title,
        description:
          typeof obj.description === 'string' ? obj.description : DEFAULT_QUIZ_CONFIG.description,
        timerEnabled: obj.timerEnabled !== undefined ? Boolean(obj.timerEnabled) : false,
        timerMode: obj.timerMode === 'per_question' ? 'per_question' : 'per_quiz',
        timerSeconds: obj.timerSeconds !== undefined ? Number(obj.timerSeconds) : 300,
        questions: obj.questions,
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
    // Support either 4-option rows (8 cols) or 2-3 option rows where correctIndex sits at col 4/5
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
    const hasCategoryCol = headerCols[0] === 'category';
    const looksLikePromptHeader =
      headerCols[0] === 'prompt' || headerCols[0] === 'question';

    if (looksLikePromptHeader && !hasCategoryCol) {
      normalizedContent = lines
        .map((line, idx) => (idx === 0 ? `category,${line}` : `${targetCategory},${line}`))
        .join('\n');
    } else if (!looksLikePromptHeader && !hasCategoryCol) {
      // Headerless CSV: check whether first column is already a category ('basics'/'communities')
      const firstToken = (headerCols[0] || '').trim();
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

