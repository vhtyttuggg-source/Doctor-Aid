import type { QuizCategory, QuizPaperGroup, QuizQuestion } from '../data/basicsCommunitiesQuiz';

export type QuizTopicFilter = 'all' | QuizCategory;
export type QuizPaperFilter = 'all' | QuizPaperGroup;

export interface PaperGroupMeta {
  id: QuizPaperGroup;
  code: string;
  label: string;
  shortLabel: string;
}

export const QUIZ_PAPER_GROUPS: PaperGroupMeta[] = [
  { id: 'paper1', code: 'Paper 1', label: 'Paper 1', shortLabel: 'P1' },
  { id: 'paper2', code: 'Paper 2', label: 'Paper 2', shortLabel: 'P2' },
  { id: 'classical', code: 'Paper 3 (Classical)', label: 'Paper 3 · Classical', shortLabel: 'P3' },
];

export function getPaperGroupLabel(paper: QuizPaperGroup): string {
  if (paper === 'paper2') return 'Paper 2';
  if (paper === 'classical') return 'Paper 3 (Classical)';
  return 'Paper 1';
}

export function getQuestionPaperGroup(question: QuizQuestion): QuizPaperGroup {
  if (question.paper === 'paper1' || question.paper === 'paper2' || question.paper === 'classical') {
    return question.paper;
  }
  return question.category.toLowerCase() === 'communities' ? 'paper2' : 'paper1';
}

export interface CategoryScore {
  correct: number;
  total: number;
}

export interface QuizSummary {
  totalCorrect: number;
  totalQuestions: number;
  percentage: number;
  byCategory: {
    basics: CategoryScore;
    communities: CategoryScore;
    [category: string]: CategoryScore;
  };
}

export function getQuestionsForTopic(
  questions: QuizQuestion[],
  topic: QuizTopicFilter,
): QuizQuestion[] {
  if (topic === 'all') {
    return questions;
  }
  return questions.filter((q) => q.category.toLowerCase() === topic.toLowerCase());
}

export function getQuestionsForTopicAndPaper(
  questions: QuizQuestion[],
  topic: QuizTopicFilter,
  paper: QuizPaperFilter = 'all',
): QuizQuestion[] {
  const byTopic = getQuestionsForTopic(questions, topic);
  if (paper === 'all') {
    return byTopic;
  }
  return byTopic.filter((q) => getQuestionPaperGroup(q) === paper);
}

export interface TopicPaperOption {
  id: QuizPaperGroup;
  code: string;
  label: string;
  questionCount: number;
}

export function getPapersForTopic(
  questions: QuizQuestion[],
  topic: QuizCategory,
): TopicPaperOption[] {
  const topicQuestions = getQuestionsForTopic(questions, topic);
  return QUIZ_PAPER_GROUPS.map((meta) => ({
    id: meta.id,
    code: meta.code,
    label: meta.label,
    questionCount: topicQuestions.filter((q) => getQuestionPaperGroup(q) === meta.id).length,
  })).filter((entry) => entry.questionCount > 0);
}

export function getQuizCategories(questions: QuizQuestion[]): string[] {
  const seen = new Set<string>();
  const categories: string[] = [];
  for (const q of questions) {
    const normalized = q.category.trim().toLowerCase();
    if (normalized && !seen.has(normalized)) {
      seen.add(normalized);
      categories.push(normalized);
    }
  }
  return categories;
}

export function isAnswerCorrect(question: QuizQuestion, selectedIndex: number | undefined): boolean {
  if (selectedIndex === undefined) {
    return false;
  }
  return selectedIndex === question.correctIndex;
}

export function computeQuizSummary(
  questions: QuizQuestion[],
  answers: Record<string, number>,
): QuizSummary {
  const byCategory: {
    basics: CategoryScore;
    communities: CategoryScore;
    [category: string]: CategoryScore;
  } = {
    basics: { correct: 0, total: 0 },
    communities: { correct: 0, total: 0 },
  };

  let totalCorrect = 0;

  for (const question of questions) {
    const key = question.category.trim().toLowerCase() || 'general';
    if (!byCategory[key]) {
      byCategory[key] = { correct: 0, total: 0 };
    }
    byCategory[key].total += 1;
    if (isAnswerCorrect(question, answers[question.id])) {
      totalCorrect += 1;
      byCategory[key].correct += 1;
    }
  }

  const totalQuestions = questions.length;
  const percentage = totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

  return {
    totalCorrect,
    totalQuestions,
    percentage,
    byCategory,
  };
}

export function getCategoryStudyGuide(category: string): string {
  const normalized = category.trim().toLowerCase();
  if (normalized === 'basics') {
    return 'Focus on clear communication, clinical foundations, confidentiality, and core principles before acting.';
  }
  if (normalized === 'communities') {
    return 'Focus on community engagement, public health equity, shared norms, epidemiology, and respectful dialogue.';
  }
  return 'Read each scenario carefully, weigh practical impact, and apply core principles.';
}

export interface QuizTrackOption {
  id: string;
  paperNumber: number;
  paperCode: string;
  label: string;
  paperTitle: string;
  description: string;
  questionCount: number;
}

function toTitleCase(input: string): string {
  return input
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(' ');
}

export function getSelectableQuizTracks(questions: QuizQuestion[]): QuizTrackOption[] {
  const categories = getQuizCategories(questions).sort((a, b) => {
    const order = (cat: string) => (cat === 'basics' ? 0 : cat === 'communities' ? 1 : 2);
    return order(a) - order(b);
  });

  return categories.map((cat, idx) => {
    const count = getQuestionsForTopic(questions, cat).length;
    if (cat === 'basics') {
      return {
        id: 'basics',
        paperNumber: 1,
        paperCode: 'Paper 1',
        label: 'Basic Questions',
        paperTitle: 'Paper 1 · Basic Questions Paper',
        description:
          'Core principles, clinical foundations, guidelines, and communication accuracy.',
        questionCount: count,
      };
    }
    if (cat === 'communities') {
      return {
        id: 'communities',
        paperNumber: 2,
        paperCode: 'Paper 2',
        label: 'Community Questions',
        paperTitle: 'Paper 2 · Community Questions Paper',
        description:
          'Community engagement, population health, shared norms, barriers, and peer standards.',
        questionCount: count,
      };
    }
    const title = toTitleCase(cat);
    const paperNum = idx + 1;
    return {
      id: cat,
      paperNumber: paperNum,
      paperCode: `Paper ${paperNum}`,
      label: `${title} Questions`,
      paperTitle: `Paper ${paperNum} · ${title} Questions Paper`,
      description: getCategoryStudyGuide(cat),
      questionCount: count,
    };
  });
}
