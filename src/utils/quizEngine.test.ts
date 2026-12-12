import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { BASICS_COMMUNITIES_QUESTIONS } from '../data/basicsCommunitiesQuiz';
import {
  classifyQuestionCategory,
  computeDeadlineMs,
  computeRemainingSecondsFromDeadline,
  DEFAULT_QUIZ_CONFIG,
  filterQuizConfigForActivePapers,
  formatSecondsMMSS,
  getEffectiveActivePaperSlots,
  getEffectivePaperTimer,
  isAllowedSoundUrl,
  isDeadlineExpired,
  isPaperSlotActive,
  parseAndClassifyQuizImportText,
  parseCategoryQuizImportText,
  parseCombinedMultiPaperImportText,
  parsePaperQuizImportText,
  parseQuizImportText,
  validateAndNormalizeQuizConfig,
} from './quizConfig';
import {
  computeQuizSummary,
  getCategoryStudyGuide,
  getPapersForTopic,
  getQuestionsForTopic,
  getQuestionsForTopicAndPaper,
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

test('getSelectableQuizTracks returns Basic and Community tracks with Paper 1, Paper 2, and Classical sub-papers', () => {
  const tracks = getSelectableQuizTracks(BASICS_COMMUNITIES_QUESTIONS);
  assert.equal(tracks.length, 2);
  assert.deepEqual(
    tracks.map((t) => t.id),
    ['basics', 'communities'],
  );
  assert.equal(tracks[0].label, 'Basic Questions');
  assert.equal(tracks[0].questionCount, 5);
  assert.equal(tracks[1].label, 'Community Questions');
  assert.equal(tracks[1].questionCount, 5);

  const basicsPapers = getPapersForTopic(BASICS_COMMUNITIES_QUESTIONS, 'basics');
  assert.deepEqual(
    basicsPapers.map((p) => p.id),
    ['paper1', 'paper2', 'classical'],
  );
  assert.equal(getQuestionsForTopicAndPaper(BASICS_COMMUNITIES_QUESTIONS, 'basics', 'paper1').length, 2);
  assert.equal(getQuestionsForTopicAndPaper(BASICS_COMMUNITIES_QUESTIONS, 'basics', 'paper2').length, 2);
  assert.equal(getQuestionsForTopicAndPaper(BASICS_COMMUNITIES_QUESTIONS, 'basics', 'classical').length, 1);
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

test('supports uploading 260-question JSON files with flexible keys and classifies into Paper 1 and Paper 2', () => {
  const bank260 = Array.from({ length: 260 }, (_, idx) => ({
    id: idx + 1,
    question: `Clinical & foundational scenario #${idx + 1}`,
    choices: ['Choice A', 'Choice B', 'Choice C', 'Choice D'],
    correctAnswer: idx % 2 === 0 ? 'B' : 'Choice C',
    rationale: `Explanation for item ${idx + 1}`,
  }));

  const paper1Import = parseCategoryQuizImportText(
    JSON.stringify({ data: bank260 }),
    'basics',
    'upload-260.json',
  );
  assert.equal(paper1Import.valid, true);
  assert.equal(paper1Import.questions?.length, 260);
  assert.equal(paper1Import.questions?.[0].correctIndex, 1);
  assert.equal(paper1Import.questions?.[1].correctIndex, 2);
  assert.ok(paper1Import.questions?.every((q) => q.category === 'basics'));

  const combinedSplit = parseAndClassifyQuizImportText(JSON.stringify(bank260), 'combined-260.json');
  assert.equal(combinedSplit.valid, true);
  assert.equal(combinedSplit.classificationMode, 'split_halves');
  assert.equal(combinedSplit.paper1Questions?.length, 130);
  assert.equal(combinedSplit.paper2Questions?.length, 130);
  assert.ok(combinedSplit.paper1Questions?.every((q) => q.category === 'basics'));
  assert.ok(combinedSplit.paper2Questions?.every((q) => q.category === 'communities'));

  const explicitPaperJson = JSON.stringify({
    paper1: bank260.slice(0, 140),
    paper2: bank260.slice(140),
  });
  const combinedExplicit = parseAndClassifyQuizImportText(explicitPaperJson, 'papers.json');
  assert.equal(combinedExplicit.valid, true);
  assert.equal(combinedExplicit.classificationMode, 'explicit_labels');
  assert.equal(combinedExplicit.paper1Questions?.length, 140);
  assert.equal(combinedExplicit.paper2Questions?.length, 120);
});

test('recovers wrapped & truncated q4tm3vhs_b8ce8a98.json export, groups into Paper 1, Paper 2, Classical, and differentiates Basic vs Community', () => {
  const fixturePath = path.resolve(process.cwd(), 'public/assets/aistudio/q4tm3vhs_b8ce8a98.json');
  const rawJsonText = fs.readFileSync(fixturePath, 'utf8');

  // 1. Direct upload into Classical paper with Auto-Differentiation
  const classicalUpload = parsePaperQuizImportText(
    rawJsonText,
    'classical',
    'auto',
    'q4tm3vhs_b8ce8a98.json',
  );
  assert.equal(classicalUpload.valid, true);
  assert.equal(classicalUpload.questions?.length, 59);
  assert.ok(classicalUpload.warning?.includes('59'));
  assert.ok(classicalUpload.questions?.every((q) => q.paper === 'classical'));
  assert.ok((classicalUpload.basicsCount ?? 0) > 30);
  assert.ok((classicalUpload.communitiesCount ?? 0) >= 10);

  // Specific spot checks for domain differentiation
  const threeDelaysQ = classicalUpload.questions?.find((q) =>
    q.prompt.includes('Three Delays model'),
  );
  assert.equal(threeDelaysQ?.category, 'communities');
  const uterusQ = classicalUpload.questions?.find((q) =>
    q.prompt.includes('non-pregnant uterus'),
  );
  assert.equal(uterusQ?.category, 'basics');
  assert.equal(
    classifyQuestionCategory(
      'In a rural community, the prevalence of hypertension among pregnant women is 8%.',
      ['Option A', 'Option B'],
    ),
    'communities',
  );

  // 2. Combined 3-way paper upload into Paper 1, Paper 2, and Classical
  const multiPaperUpload = parseCombinedMultiPaperImportText(
    rawJsonText,
    'auto',
    'q4tm3vhs_b8ce8a98.json',
  );
  assert.equal(multiPaperUpload.valid, true);
  assert.equal(multiPaperUpload.classificationMode, 'split_three_papers');
  assert.equal(
    (multiPaperUpload.paper1Questions?.length ?? 0) +
      (multiPaperUpload.paper2Questions?.length ?? 0) +
      (multiPaperUpload.classicalQuestions?.length ?? 0),
    59,
  );
  assert.ok((multiPaperUpload.paper1Questions?.length ?? 0) >= 19);
  assert.ok((multiPaperUpload.paper2Questions?.length ?? 0) >= 19);
  assert.ok((multiPaperUpload.classicalQuestions?.length ?? 0) >= 19);
  assert.ok(multiPaperUpload.paper1Questions?.every((q) => q.paper === 'paper1'));
  assert.ok(multiPaperUpload.paper2Questions?.every((q) => q.paper === 'paper2'));
  assert.ok(multiPaperUpload.classicalQuestions?.every((q) => q.paper === 'classical'));
});

test('getEffectivePaperTimer always enforces timers independently for Paper 1, Paper 2, and Classical', () => {
  const validation = validateAndNormalizeQuizConfig({
    ...DEFAULT_QUIZ_CONFIG,
    timerEnabled: false,
    paperTimers: {
      paper1: { timerEnabled: false, timerMode: 'per_quiz', timerSeconds: 600 },
      paper2: { timerEnabled: true, timerMode: 'per_question', timerSeconds: 45 },
      classical: { timerEnabled: false, timerMode: 'per_quiz', timerSeconds: 900 },
      basics: { timerEnabled: false, timerMode: 'per_quiz', timerSeconds: 600 },
      communities: { timerEnabled: true, timerMode: 'per_question', timerSeconds: 45 },
    },
  });
  assert.equal(validation.valid, true);
  assert.ok(validation.config);
  assert.equal(validation.config?.timerEnabled, true);

  const p1Timer = getEffectivePaperTimer(validation.config!, 'paper1');
  const p2Timer = getEffectivePaperTimer(validation.config!, 'paper2');
  const clTimer = getEffectivePaperTimer(validation.config!, 'classical');
  assert.deepEqual(p1Timer, { timerEnabled: true, timerMode: 'per_quiz', timerSeconds: 600 });
  assert.deepEqual(p2Timer, { timerEnabled: true, timerMode: 'per_question', timerSeconds: 45 });
  assert.deepEqual(clTimer, { timerEnabled: true, timerMode: 'per_quiz', timerSeconds: 900 });
});

test('Basic Paper 1 default upload keeps 100% of q4tm3vhs_b8ce8a98.json in basics and enforces strict validation', () => {
  const fixturePath = path.resolve(process.cwd(), 'public/assets/aistudio/q4tm3vhs_b8ce8a98.json');
  const rawJsonText = fs.readFileSync(fixturePath, 'utf8');

  const basicPaper1Upload = parsePaperQuizImportText(
    rawJsonText,
    'paper1',
    undefined,
    'q4tm3vhs_b8ce8a98.json',
  );
  assert.equal(basicPaper1Upload.valid, true);
  assert.equal(basicPaper1Upload.basicsCount, 59);
  assert.equal(basicPaper1Upload.communitiesCount, 0);
  assert.ok(basicPaper1Upload.questions?.every((q) => q.paper === 'paper1' && q.category === 'basics'));

  // Strict conflict: explicit Community item inside Basic Paper 1 upload is rejected
  const conflictingCommunityJson = JSON.stringify([
    {
      category: 'communities',
      prompt: 'Which community outreach approach improves ANC attendance?',
      options: ['Home visits with local leaders', 'No follow-up'],
      correctIndex: 0,
    },
  ]);
  const strictBasicReject = parsePaperQuizImportText(
    conflictingCommunityJson,
    'paper1',
    'basics',
    'mixed.json',
  );
  assert.equal(strictBasicReject.valid, false);
  assert.ok(strictBasicReject.error?.includes('Strict validation failed'));

  // Strict conflict: explicit Basic item inside Community Paper 2 upload is rejected
  const conflictingBasicJson = JSON.stringify([
    {
      category: 'basics',
      prompt: 'Normal hemoglobin range?',
      options: ['11-16 g/dL', '2-4 g/dL'],
      correctIndex: 0,
    },
  ]);
  const strictCommunityReject = parsePaperQuizImportText(
    conflictingBasicJson,
    'paper2',
    'communities',
    'basics-in-p2.json',
  );
  assert.equal(strictCommunityReject.valid, false);
  assert.ok(strictCommunityReject.error?.includes('Strict validation failed'));

  // Strict conflict: unrecognized explicit category rejected in strict mode
  const unrecognizedCatJson = JSON.stringify([
    {
      category: 'general_trivia',
      prompt: 'Sample prompt?',
      options: ['Option A', 'Option B'],
      correctIndex: 0,
    },
  ]);
  const unrecognizedReject = parsePaperQuizImportText(
    unrecognizedCatJson,
    'paper1',
    'auto',
    'bad-cat.json',
  );
  assert.equal(unrecognizedReject.valid, false);
  assert.ok(unrecognizedReject.error?.includes('Strict validation failed'));

  // BOM + markdown code fence + trailing comma + wrapped paper1 without false conflict + prefixed answer
  const fencedWrappedJson = `\uFEFF\`\`\`json
{
  "paper1": [
    {
      "prompt": "Which letter format is supported?",
      "options": {"1": "First", "2": "Second", "10": "Tenth"},
      "correctAnswer": "(B)",
    },
  ]
}
\`\`\``;
  const wrappedOk = parsePaperQuizImportText(fencedWrappedJson, 'paper1', 'communities', 'wrapped.json');
  assert.equal(wrappedOk.valid, true);
  assert.equal(wrappedOk.questions?.length, 1);
  assert.equal(wrappedOk.questions?.[0].correctIndex, 1);
  assert.equal(wrappedOk.questions?.[0].options[2], 'Tenth');
  assert.equal(wrappedOk.communitiesCount, 1);
});

test('supports Basic Paper 2 and Basic Paper 3 (Classical) CSV uploads with flexible headers and strict validation', () => {
  const basicPaper2Csv = [
    'question_number,question,A,B,C,D,answer,explanation',
    '1,"What is the normal gestational age at term?","28-32 weeks","37-42 weeks","43-45 weeks","20-24 weeks","B","Term gestation is 37 to 42 completed weeks."',
    '2,"Which vitamin prevents neural tube defects?","Vitamin C","Folic acid","Vitamin K","Vitamin D","Folic acid","Periconceptional folic acid lowers NTD risk."',
  ].join('\n');

  const p2Upload = parsePaperQuizImportText(basicPaper2Csv, 'paper2', 'basics', 'basic-paper2.csv');
  assert.equal(p2Upload.valid, true);
  assert.equal(p2Upload.questions?.length, 2);
  assert.equal(p2Upload.basicsCount, 2);
  assert.equal(p2Upload.communitiesCount, 0);
  assert.equal(p2Upload.questions?.[0].paper, 'paper2');
  assert.equal(p2Upload.questions?.[0].category, 'basics');
  assert.equal(p2Upload.questions?.[0].correctIndex, 1);
  assert.equal(p2Upload.questions?.[1].correctIndex, 1);

  const basicPaper3Csv = [
    'prompt,option1,option2,option3,option4,correctIndex,explanation',
    '"Which ligament supports the uterus laterally?","Round ligament","Broad ligament","Ovarian ligament","Uterosacral ligament",1,"Broad ligament provides lateral support."',
  ].join('\n');

  const p3Upload = parsePaperQuizImportText(
    basicPaper3Csv,
    'classical',
    'basics',
    'basic-paper3.csv',
  );
  assert.equal(p3Upload.valid, true);
  assert.equal(p3Upload.questions?.length, 1);
  assert.equal(p3Upload.questions?.[0].paper, 'classical');
  assert.equal(p3Upload.questions?.[0].category, 'basics');

  const conflictingCsv = [
    'category,prompt,option1,option2,option3,option4,correctIndex,explanation',
    'communities,"Which outreach policy helps clinics?","Door-to-door","None","Delay","Ignore",0,"Outreach helps."',
  ].join('\n');
  const strictRejectCsv = parsePaperQuizImportText(
    conflictingCsv,
    'paper2',
    'basics',
    'wrong-cat.csv',
  );
  assert.equal(strictRejectCsv.valid, false);
  assert.ok(strictRejectCsv.error?.includes('Strict validation failed'));
});

test('activePapers and activePaperSlots filter learner-accessible tracks and papers while defaulting omitted configs to active', () => {
  // Backward compatibility when activePapers and activePaperSlots are omitted
  const legacySlots = getEffectiveActivePaperSlots({});
  assert.equal(legacySlots['basics:paper1'], true);
  assert.equal(legacySlots['basics:paper2'], true);
  assert.equal(legacySlots['basics:classical'], true);
  assert.equal(legacySlots['communities:paper1'], true);
  assert.equal(legacySlots['communities:paper2'], true);
  assert.equal(legacySlots['communities:classical'], true);

  // Deactivating paper2 at paper-level hides both basics:paper2 and communities:paper2
  const normalizedPaperLevel = validateAndNormalizeQuizConfig({
    ...DEFAULT_QUIZ_CONFIG,
    activePapers: { paper1: true, paper2: false, classical: true },
  });
  assert.equal(normalizedPaperLevel.valid, true);
  assert.ok(normalizedPaperLevel.config);
  assert.equal(normalizedPaperLevel.config?.activePapers?.paper2, false);
  assert.equal(isPaperSlotActive(normalizedPaperLevel.config!, 'basics', 'paper2'), false);
  assert.equal(isPaperSlotActive(normalizedPaperLevel.config!, 'communities', 'paper2'), false);
  assert.equal(isPaperSlotActive(normalizedPaperLevel.config!, 'basics', 'paper1'), true);

  const filteredPaperLevel = filterQuizConfigForActivePapers(normalizedPaperLevel.config!);
  assert.equal(
    filteredPaperLevel.questions.some((q) => (q.paper ?? (q.category === 'communities' ? 'paper2' : 'paper1')) === 'paper2'),
    false,
  );
  assert.deepEqual(
    getPapersForTopic(filteredPaperLevel.questions, 'basics').map((p) => p.id),
    ['paper1', 'classical'],
  );

  // Per-slot granularity: enable Basic Paper 1 only, and disable all Community slots
  const normalizedPerSlot = validateAndNormalizeQuizConfig({
    ...DEFAULT_QUIZ_CONFIG,
    activePaperSlots: {
      'basics:paper1': true,
      'basics:paper2': false,
      'basics:classical': false,
      'communities:paper1': false,
      'communities:paper2': false,
      'communities:classical': false,
    },
  });
  assert.equal(normalizedPerSlot.valid, true);
  assert.ok(normalizedPerSlot.config);
  const filteredSlots = filterQuizConfigForActivePapers(normalizedPerSlot.config!);
  assert.deepEqual(
    getSelectableQuizTracks(filteredSlots.questions).map((t) => t.id),
    ['basics'],
  );
  assert.deepEqual(
    getPapersForTopic(filteredSlots.questions, 'basics').map((p) => p.id),
    ['paper1'],
  );
  assert.equal(filteredSlots.activePapers?.paper1, true);
  assert.equal(filteredSlots.activePapers?.paper2, false);
  assert.equal(filteredSlots.activePapers?.classical, false);
});
