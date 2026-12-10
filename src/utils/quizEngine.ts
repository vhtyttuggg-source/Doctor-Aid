import type { QuizCategory, QuizQuestion } from '../data/basicsCommunitiesQuiz';

export type QuizTopicFilter = 'all' | QuizCategory;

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
    return 'Focus on clear communication, confidentiality, and verifying workspace rules before acting.';
  }
  if (normalized === 'communities') {
    return 'Focus on welcoming newcomers, constructive disagreement, shared norms, and respectful feedback.';
  }
  return 'Read each scenario carefully, weigh practical impact, and apply core principles.';
}
