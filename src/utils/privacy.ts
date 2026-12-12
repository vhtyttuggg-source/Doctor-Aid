export const OTP_CODE_LENGTH = 8;

export function sanitizeOtpInput(raw: string): string {
  return raw.replace(/\D+/g, '').slice(0, OTP_CODE_LENGTH);
}

export function isValidOtpCode(raw: string): boolean {
  return /^\d{8}$/.test(raw.replace(/\s+/g, ''));
}

export function maskEmail(email: string | null | undefined): string {
  const clean = (email ?? '').trim();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 0 || atIndex === clean.length - 1) {
    return 'Protected Account';
  }
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  const dotIndex = domain.lastIndexOf('.');
  const visibleLocal = local.slice(0, Math.min(2, local.length));
  const domainHead = dotIndex > 0 ? domain.slice(0, dotIndex) : domain;
  const domainTail = dotIndex > 0 ? domain.slice(dotIndex) : '';
  const visibleDomain = domainHead.slice(0, 1);
  return `${visibleLocal}***@${visibleDomain}***${domainTail}`;
}

export function maskPersonName(name: string | null | undefined): string {
  const parts = (name ?? '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) {
    return 'Verified Member';
  }
  return parts.map((part) => `${part.slice(0, 1)}***`).join(' ');
}

export interface CaptureKeyEventLike {
  key?: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
}

export type CaptureBlockReason = 'screenshot' | 'print' | 'copy' | 'inspect';

export function isBlockedCaptureShortcut(
  eventLike: CaptureKeyEventLike,
  isEditableTarget: boolean,
): { blocked: boolean; reason: CaptureBlockReason | null } {
  const rawKey = eventLike.key ?? '';
  const lowerKey = rawKey.toLowerCase();
  const code = eventLike.code ?? '';
  const hasModifier = Boolean(eventLike.ctrlKey || eventLike.metaKey);
  const hasShift = Boolean(eventLike.shiftKey);

  if (rawKey === 'PrintScreen' || rawKey === 'Snapshot' || code === 'PrintScreen') {
    return { blocked: true, reason: 'screenshot' };
  }

  if (hasModifier && hasShift && ['3', '4', '5', 's', '#','$','%'].includes(lowerKey)) {
    return { blocked: true, reason: 'screenshot' };
  }

  if (hasModifier && !hasShift && (lowerKey === 'p' || lowerKey === 's')) {
    return { blocked: true, reason: 'print' };
  }

  if (
    rawKey === 'F12' ||
    (hasModifier && hasShift && ['i', 'j', 'c'].includes(lowerKey)) ||
    (hasModifier && !hasShift && lowerKey === 'u')
  ) {
    return { blocked: true, reason: 'inspect' };
  }

  if (!isEditableTarget && hasModifier && !hasShift && ['c', 'x', 'a'].includes(lowerKey)) {
    return { blocked: true, reason: 'copy' };
  }

  return { blocked: false, reason: null };
}
