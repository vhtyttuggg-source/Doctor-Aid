export type BookPageColor = 'neutral' | 'blue' | 'green' | 'orange' | 'red';

export interface BookPageSpec {
  color: BookPageColor;
  emoji: string;
  label: string;
}

export const BOOK_PAGES: Record<BookPageColor, BookPageSpec> = {
  neutral: { color: 'neutral', emoji: '📖', label: 'Book' },
  blue: { color: 'blue', emoji: '📘', label: 'Book' },
  green: { color: 'green', emoji: '📗', label: 'Book' },
  orange: { color: 'orange', emoji: '📙', label: 'Book' },
  red: { color: 'red', emoji: '📕', label: 'Book' },
};

export const BOOK_FLIP_SEQUENCE: BookPageColor[] = ['blue', 'green', 'orange', 'red'];

export const DOUBLE_TAP_WINDOW_MS = 320;

export const ADMIN_EMAIL = 'blankdweb@gmail.com';
export const ADMIN_EMAILS = ['blankdweb@gmail.com', 'vhtyttuggg@gmail.com'] as const;

export function isRedPage(color: BookPageColor): boolean {
  return color === 'red';
}

export function getNextBookColor(current: BookPageColor): BookPageColor {
  const idx = BOOK_FLIP_SEQUENCE.indexOf(current);
  if (idx === -1) {
    return BOOK_FLIP_SEQUENCE[0];
  }
  return BOOK_FLIP_SEQUENCE[(idx + 1) % BOOK_FLIP_SEQUENCE.length];
}

export function isDoubleTap(
  lastTapAt: number,
  now: number,
  windowMs = DOUBLE_TAP_WINDOW_MS,
): boolean {
  return lastTapAt > 0 && now >= lastTapAt && now - lastTapAt <= windowMs;
}

export function canOpenSignIn(_color?: BookPageColor): boolean {
  return true;
}

export function isAdminEmail(email: string | null | undefined, emailVerified: boolean | undefined): boolean {
  if (emailVerified !== true || !email) {
    return false;
  }
  const normalized = email.trim().toLowerCase();
  return (ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export interface VerificationFormInput {
  name: string;
  info: string;
  hasCameraAccess: boolean;
  hasPhoto: boolean;
  hasRecording: boolean;
  isFallbackMode?: boolean;
}

export function validateVerificationForm(input: VerificationFormInput): {
  valid: boolean;
  error: string | null;
} {
  if (input.isFallbackMode) {
    if (!input.hasPhoto || !input.hasRecording) {
      return { valid: false, error: 'Please upload a verification photo and recording.' };
    }
  } else if (!input.hasCameraAccess) {
    return { valid: false, error: 'Camera and recording access is required before signing in.' };
  }
  const trimmedName = input.name.trim();
  if (trimmedName.length === 0) {
    return { valid: false, error: 'Please enter your name.' };
  }
  if (trimmedName.length > 100) {
    return { valid: false, error: 'Name must be 100 characters or fewer.' };
  }
  const trimmedInfo = input.info.trim();
  if (trimmedInfo.length === 0) {
    return { valid: false, error: 'Please provide your details or reason for access.' };
  }
  if (trimmedInfo.length > 500) {
    return { valid: false, error: 'Info must be 500 characters or fewer.' };
  }
  return { valid: true, error: null };
}
