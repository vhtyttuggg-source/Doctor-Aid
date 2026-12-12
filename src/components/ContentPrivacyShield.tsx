import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { EyeOff, ShieldAlert, ShieldCheck } from 'lucide-react';
import { isBlockedCaptureShortcut } from '../utils/privacy';

interface ContentPrivacyShieldProps {
  maskedIdentity: string;
  children: ReactNode;
  blurOnFocusLoss?: boolean;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return Boolean(target.isContentEditable);
}

export function ContentPrivacyShield({
  maskedIdentity,
  children,
  blurOnFocusLoss = true,
}: ContentPrivacyShieldProps) {
  const [temporaryNotice, setTemporaryNotice] = useState<string | null>(null);
  const [isWindowBlurred, setIsWindowBlurred] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false,
  );
  const [isPrinting, setIsPrinting] = useState(false);
  const clearTimerRef = useRef<number | null>(null);

  const triggerTemporaryShield = useCallback((message: string) => {
    setTemporaryNotice(message);
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
    }
    clearTimerRef.current = window.setTimeout(() => {
      clearTimerRef.current = null;
      setTemporaryNotice(null);
    }, 1800);
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const editable = isEditableElement(event.target);
      const result = isBlockedCaptureShortcut(
        {
          key: event.key,
          code: event.code,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
        },
        editable,
      );

      if (!result.blocked) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();

      if (result.reason === 'screenshot') {
        triggerTemporaryShield(
          'Screen capture and screenshot shortcuts are restricted during protected sessions.',
        );
      } else if (result.reason === 'print') {
        triggerTemporaryShield('Printing or saving protected pages is disabled.');
      } else if (result.reason === 'inspect') {
        triggerTemporaryShield('Developer inspection shortcuts are restricted.');
      } else {
        triggerTemporaryShield('Copying protected session content is disabled.');
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (
        event.key === 'PrintScreen' ||
        event.key === 'Snapshot' ||
        event.code === 'PrintScreen'
      ) {
        event.preventDefault();
        triggerTemporaryShield('Screenshot shortcuts are restricted during protected sessions.');
        try {
          if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
            void navigator.clipboard.writeText('').catch(() => {
              // Ignore clipboard write rejection
            });
          }
        } catch {
          // Ignore clipboard unavailable error
        }
      }
    };

    const handleContextMenu = (event: MouseEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }
      event.preventDefault();
      triggerTemporaryShield('Right-click actions are disabled during protected sessions.');
    };

    const handleCopyOrCut = (event: ClipboardEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }
      event.preventDefault();
      triggerTemporaryShield('Copying protected session content is disabled.');
    };

    const handleDragStart = (event: DragEvent) => {
      if (isEditableElement(event.target)) {
        return;
      }
      event.preventDefault();
    };

    const handleVisibilityChange = () => {
      if (!blurOnFocusLoss) return;
      if (document.visibilityState === 'hidden') {
        setIsWindowBlurred(true);
      } else if (document.hasFocus()) {
        setIsWindowBlurred(false);
      }
    };

    const handleBlur = () => {
      if (!blurOnFocusLoss) return;
      setIsWindowBlurred(true);
    };

    const handleFocus = () => {
      if (!blurOnFocusLoss) return;
      setIsWindowBlurred(false);
    };

    const handleBeforePrint = () => {
      setIsPrinting(true);
    };

    const handleAfterPrint = () => {
      setIsPrinting(false);
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keyup', handleKeyUp, { capture: true });
    window.addEventListener('contextmenu', handleContextMenu, { capture: true });
    window.addEventListener('copy', handleCopyOrCut, { capture: true });
    window.addEventListener('cut', handleCopyOrCut, { capture: true });
    window.addEventListener('dragstart', handleDragStart, { capture: true });
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    return () => {
      if (clearTimerRef.current !== null) {
        window.clearTimeout(clearTimerRef.current);
      }
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keyup', handleKeyUp, { capture: true });
      window.removeEventListener('contextmenu', handleContextMenu, { capture: true });
      window.removeEventListener('copy', handleCopyOrCut, { capture: true });
      window.removeEventListener('cut', handleCopyOrCut, { capture: true });
      window.removeEventListener('dragstart', handleDragStart, { capture: true });
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, [blurOnFocusLoss, triggerTemporaryShield]);

  const curtainActive = Boolean(temporaryNotice) || isPrinting || (blurOnFocusLoss && isWindowBlurred);

  return (
    <div className="protected-no-capture relative min-h-dvh w-full">
      <div className="protected-session-content relative min-h-dvh w-full">
        {children}

        <div
          aria-hidden="true"
          className="pointer-events-none select-none fixed inset-0 z-30 overflow-hidden opacity-[0.045]"
        >
          <div className="w-[140%] h-[140%] -translate-x-[15%] -translate-y-[15%] -rotate-12 grid grid-cols-3 gap-12 p-8 content-center">
            {Array.from({ length: 12 }).map((_, idx) => (
              <div
                key={idx}
                className="text-xs font-mono font-semibold tracking-wider text-neutral-900 whitespace-nowrap text-center"
              >
                PROTECTED · {maskedIdentity}
              </div>
            ))}
          </div>
        </div>
      </div>

      <div
        role="alert"
        className="protected-print-warning fixed inset-0 z-50 bg-white items-center justify-center p-8 text-center"
      >
        <div className="max-w-md space-y-2 border border-neutral-300 rounded-2xl p-6">
          <p className="text-base font-semibold text-neutral-900">Protected Session</p>
          <p className="text-xs text-neutral-600">
            Printing or exporting protected pages and personal details is disabled.
          </p>
        </div>
      </div>

      {temporaryNotice && !isPrinting && (
        <div
          role="status"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[60] max-w-md w-[calc(100%-2rem)] bg-neutral-900 text-white border border-neutral-700 rounded-xl px-4 py-2.5 text-xs font-medium flex items-center gap-2 shadow-lg"
        >
          <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
          <span>{temporaryNotice}</span>
        </div>
      )}

      {curtainActive && (
        <div
          aria-live="polite"
          data-testid="privacy-shield-curtain"
          className="fixed inset-0 z-50 bg-neutral-950/92 backdrop-blur-xl flex items-center justify-center p-6 text-center text-white"
        >
          <div className="max-w-md w-full bg-neutral-900 border border-neutral-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="w-11 h-11 rounded-xl bg-neutral-800 border border-neutral-700 flex items-center justify-center mx-auto text-emerald-400">
              {temporaryNotice ? (
                <ShieldAlert className="w-5 h-5 text-amber-400" />
              ) : (
                <EyeOff className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">
                {temporaryNotice
                  ? 'Capture Action Blocked'
                  : isPrinting
                    ? 'Printing Disabled'
                    : 'Protected View Paused'}
              </h2>
              <p className="text-xs text-neutral-300 leading-relaxed">
                {temporaryNotice
                  ? temporaryNotice
                  : isPrinting
                    ? 'Printing protected assessment views is not permitted.'
                    : 'Content is hidden while this window is inactive or minimized to protect your session details.'}
              </p>
            </div>
            {!isPrinting && (
              <button
                type="button"
                onClick={() => {
                  setIsWindowBlurred(false);
                  setTemporaryNotice(null);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-white text-neutral-900 text-xs font-semibold hover:bg-neutral-200 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Resume Protected Session
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
