export type QuizCategory = 'basics' | 'communities' | (string & {});
export type QuizPaperGroup = 'paper1' | 'paper2' | 'classical';

export interface QuizQuestion {
  id: string;
  category: QuizCategory;
  paper?: QuizPaperGroup;
  questionNumber?: string;
  prompt: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export const BASICS_COMMUNITIES_QUESTIONS: QuizQuestion[] = [
  {
    id: 'basics-1',
    category: 'basics',
    paper: 'paper1',
    prompt: 'What is the best first step before participating in a new shared space or group?',
    options: [
      'Post multiple announcements immediately',
      'Read the core guidelines and expectations',
      'Message every member individually',
      'Change your display name repeatedly',
    ],
    correctIndex: 1,
    explanation: 'Reading the core guidelines ensures you understand shared expectations and standards from the start.',
  },
  {
    id: 'basics-2',
    category: 'basics',
    paper: 'paper1',
    prompt: 'When sharing information with others, what makes a message easiest to act on?',
    options: [
      'Keeping the purpose clear, concise, and specific',
      'Writing without context so others guess',
      'Using all capital letters for emphasis',
      'Sending five separate one-word messages',
    ],
    correctIndex: 0,
    explanation: 'Clear, concise messages with relevant context respect everyone’s time and reduce misunderstandings.',
  },
  {
    id: 'basics-3',
    category: 'basics',
    paper: 'paper2',
    prompt: 'How should you handle private or sensitive details shared inside a verified group?',
    options: [
      'Forward screenshots publicly without asking',
      'Keep private information confidential and respect boundaries',
      'Post them in unrelated channels',
      'Store them on public links',
    ],
    correctIndex: 1,
    explanation: 'Respecting privacy and confidentiality protects trust and keeps members safe.',
  },
  {
    id: 'basics-4',
    category: 'basics',
    paper: 'paper2',
    prompt: 'What does active listening involve during a group discussion?',
    options: [
      'Interrupting as soon as you disagree',
      'Reading or listening carefully before responding thoughtfully',
      'Ignoring questions directed to you',
      'Repeating your point without acknowledging others',
    ],
    correctIndex: 1,
    explanation: 'Active listening means understanding someone’s full point before crafting a thoughtful response.',
  },
  {
    id: 'basics-5',
    category: 'basics',
    paper: 'classical',
    prompt: 'If you are unsure whether an action is permitted in a workspace, what should you do?',
    options: [
      'Proceed anyway and ask later',
      'Check the guidelines or ask an admin/moderator first',
      'Create a second account to test it',
      'Ignore feedback from moderators',
    ],
    correctIndex: 1,
    explanation: 'Checking guidelines or asking an admin prevents avoidable issues and keeps the space orderly.',
  },
  {
    id: 'comm-1',
    category: 'communities',
    paper: 'paper1',
    prompt: 'What helps new members feel welcome in a community?',
    options: [
      'Expecting them to already know unwritten rules',
      'Greeting them warmly and pointing them to helpful resources',
      'Ignoring their introductory questions',
      'Correcting minor mistakes harshly in public',
    ],
    correctIndex: 1,
    explanation: 'A warm welcome and clear starting resources help newcomers participate confidently.',
  },
  {
    id: 'comm-2',
    category: 'communities',
    paper: 'paper1',
    prompt: 'What is the most constructive way to handle a disagreement in a community thread?',
    options: [
      'Focus on ideas respectfully rather than attacking people',
      'Escalate with sarcasm until the other person leaves',
      'Rally others to pile on',
      'Change the topic to distract everyone',
    ],
    correctIndex: 0,
    explanation: 'Addressing ideas respectfully keeps discussions productive and preserves community cohesion.',
  },
  {
    id: 'comm-3',
    category: 'communities',
    paper: 'paper2',
    prompt: 'Why do healthy communities rely on shared norms and transparent moderation?',
    options: [
      'To silence all differing viewpoints',
      'To ensure fairness, safety, and consistent expectations for everyone',
      'To make participation harder for beginners',
      'To replace all member discussions',
    ],
    correctIndex: 1,
    explanation: 'Transparent norms and fair moderation build trust and keep spaces welcoming for all members.',
  },
  {
    id: 'comm-4',
    category: 'communities',
    paper: 'paper2',
    prompt: 'When giving feedback on another member’s work, what approach works best?',
    options: [
      'Vague criticism with no suggestions',
      'Balanced, actionable suggestions paired with what works well',
      'Rewriting their work without telling them',
      'Only pointing out typos without addressing the goal',
    ],
    correctIndex: 1,
    explanation: 'Specific, balanced, and actionable feedback helps peers improve while staying encouraged.',
  },
  {
    id: 'comm-5',
    category: 'communities',
    paper: 'classical',
    prompt: 'What strengthens long-term community engagement most effectively?',
    options: [
      'One-way broadcasts with no member input',
      'Shared ownership, open dialogue, and recognizing contributors',
      'Keeping all decisions secret',
      'Only engaging when something goes wrong',
    ],
    correctIndex: 1,
    explanation: 'Communities thrive when members feel heard, recognized, and connected to shared goals.',
  },
];
