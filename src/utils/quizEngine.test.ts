import test from 'node:test';
import assert from 'node:assert/strict';
import { BASICS_COMMUNITIES_QUESTIONS } from '../data/basicsCommunitiesQuiz';
import {
  computeDeadlineMs,
  computeRemainingSecondsFromDeadline,
  DEFAULT_QUIZ_CONFIG,
  formatSecondsMMSS,
  isAllowedSoundUrl,
  isDeadlineExpired,
  parseCategoryQuizImportText,
  parseQuizImportText,
  validateAndNormalizeQuizConfig,
} from './quizConfig';
import {
  computeQuizSummary,
  getCategoryStudyGuide,
  getQuestionsForTopic,
  getSelectableQuizTracks,
  isAnswerCorrect,
} from './quizEngine';

test('topic filter returns all, basics, or communities questions', () => {
  const all = getQuestionsForTopic(BASICS_COMMUNITIES_QUESTIONS, 'all');
  const basics = getQuestionsForTopic(BASICS_COMMUNITIES_QUESTIONS, 'basics');
  const communities = getQuestionsForTopic(BASICS_COMMUNITIES_QUESTIONS, 'communities');

  assert.equal(all.length, 10);
  assert.equal(basics.length, 5);
  assert.equal(communities.length, 5);
  assert.ok(basics.every((q) => q.category === 'basics'));
  assert.ok(communities.every((q) => q.category === 'communities'));
});

test('isAnswerCorrect evaluates selected option accurately', () => {
  const q = BASICS_COMMUNITIES_QUESTIONS[0];
  assert.equal(isAnswerCorrect(q, q.correctIndex), true);
  assert.equal(isAnswerCorrect(q, (q.correctIndex + 1) % q.options.length), false);
  assert.equal(isAnswerCorrect(q, undefined), false);
});

test('computeQuizSummary computes overall and per-category scores', () => {
  const answers: Record<string, number> = {};
  for (const q of BASICS_COMMUNITIES_QUESTIONS) {
    // Answer all basics correctly, and first 2 communities correctly
    if (q.category === 'basics') {
      answers[q.id] = q.correctIndex;
    } else if (q.id === 'comm-1' || q.id === 'comm-2') {
      answers[q.id] = q.correctIndex;
    } else {
      answers[q.id] = (q.correctIndex + 1) % q.options.length;
    }
  }

  const summary = computeQuizSummary(BASICS_COMMUNITIES_QUESTIONS, answers);
  assert.equal(summary.totalCorrect, 7);
  assert.equal(summary.totalQuestions, 10);
  assert.equal(summary.percentage, 70);
  assert.deepEqual(summary.byCategory.basics, { correct: 5, total: 5 });
  assert.deepEqual(summary.byCategory.communities, { correct: 2, total: 5 });
});

test('formatSecondsMMSS formats countdown durations cleanly', () => {
  assert.equal(formatSecondsMMSS(0), '00:00');
  assert.equal(formatSecondsMMSS(65), '01:05');
  assert.equal(formatSecondsMMSS(300), '05:00');
});

test('isAllowedSoundUrl allows empty or safe sound paths and rejects untrusted URLs', () => {
  assert.equal(isAllowedSoundUrl(null), true);
  assert.equal(isAllowedSoundUrl('/api/media/sounds/sound_chime_abc123.mp3'), true);
  assert.equal(isAllowedSoundUrl('javascript:alert(1)'), false);
  assert.equal(isAllowedSoundUrl('https://evil.example/sound.mp3'), false);
});

test('parseQuizImportText parses valid JSON and CSV quizzes and rejects invalid ones', () => {
  const csv = [
    'category,prompt,option1,option2,option3,option4,correctIndex,explanation',
    'safety,"Wear PPE?","Never","Always","Only Fridays","Optional",1,"Always wear PPE."',
  ].join('\n');

  const csvResult = parseQuizImportText(csv, 'safety.csv');
  assert.equal(csvResult.valid, true);
  assert.equal(csvResult.partial?.questions.length, 1);
  assert.equal(csvResult.partial?.questions[0].category, 'safety');
  assert.equal(csvResult.partial?.questions[0].correctIndex, 1);

  const jsonResult = parseQuizImportText(JSON.stringify(DEFAULT_QUIZ_CONFIG), 'quiz.json');
  assert.equal(jsonResult.valid, true);
  assert.equal(jsonResult.partial?.questions.length, 10);

  const badValidation = validateAndNormalizeQuizConfig({
    ...DEFAULT_QUIZ_CONFIG,
    timerSeconds: 2,
  });
  assert.equal(badValidation.valid, false);
});

test('timer law helpers enforce deadlines accurately across time elapsed', () => {
  const started = 1_000_000;
  const deadline = computeDeadlineMs(started, 60);
  assert.equal(deadline, started + 60_000);
  assert.equal(computeRemainingSecondsFromDeadline(deadline, started + 15_000), 45);
  assert.equal(isDeadlineExpired(deadline, started + 59_500), false);
  assert.equal(computeRemainingSecondsFromDeadline(deadline, started + 60_000), 0);
  assert.equal(isDeadlineExpired(deadline, started + 60_000), true);
  assert.equal(isDeadlineExpired(deadline, started + 90_000), true);
});

test('getCategoryStudyGuide provides educational guidance for quiz topics', () => {
  assert.ok(getCategoryStudyGuide('basics').length > 10);
  assert.ok(getCategoryStudyGuide('communities').length > 10);
  assert.ok(getCategoryStudyGuide('custom').length > 10);
});

test('getSelectableQuizTracks returns separate Basic and Community tracks without an All track', () => {
  const tracks = getSelectableQuizTracks(BASICS_COMMUNITIES_QUESTIONS);
  assert.equal(tracks.length, 2);
  assert.deepEqual(
    tracks.map((t) => t.id),
    ['basics', 'communities'],
  );
  assert.equal(tracks[0].label, 'Basic Questions');
  assert.equal(tracks[0].paperTitle, 'Basic Questions Paper');
  assert.equal(tracks[0].questionCount, 5);
  assert.equal(tracks[1].label, 'Community Questions');
  assert.equal(tracks[1].paperTitle, 'Community Questions Paper');
  assert.equal(tracks[1].questionCount, 5);
});

test('parseCategoryQuizImportText scopes imported CSV and JSON questions to target category', () => {
  const basicsCsvWithoutCatCol = [
    'prompt,option1,option2,option3,option4,correctIndex,explanation',
    '"What keeps channels orderly?","Ignore rules","Read guidelines first","Spam links","Guess norms",1,"Always read guidelines first."',
  ].join('\n');

  const basicsResult = parseCategoryQuizImportText(basicsCsvWithoutCatCol, 'basics', 'basics.csv');
  assert.equal(basicsResult.valid, true);
  assert.equal(basicsResult.questions?.length, 1);
  assert.equal(basicsResult.questions?.[0].category, 'basics');
  assert.equal(basicsResult.questions?.[0].correctIndex, 1);

  const communityJson = JSON.stringify([
    {
      category: 'basics',
      prompt: 'How should peers resolve disagreements?',
      options: ['Respectful dialogue', 'Personal attacks'],
      correctIndex: 0,
      explanation: 'Address ideas respectfully.',
    },
  ]);

  const communityResult = parseCategoryQuizImportText(communityJson, 'communities', 'community.json');
  assert.equal(communityResult.valid, true);
  assert.equal(communityResult.questions?.length, 1);
  assert.equal(communityResult.questions?.[0].category, 'communities');
});
