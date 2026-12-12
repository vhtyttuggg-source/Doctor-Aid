/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { checkUserIsAdmin, syncUserProfile } from './services/accessService';
import { AccessStatusView } from './components/AccessStatusView';
import { VerificationGateModal } from './components/VerificationGateModal';

const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard })),
);
import {
  BOOK_PAGES,
  getNextBookColor,
  isAdminEmail,
  isDoubleTap,
  type BookPageColor,
} from './utils/bookGate';

function extractAuthCallbackError(): string | null {
  if (typeof window === 'undefined') return null;

  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const searchParams = new URLSearchParams(window.location.search);

  const errorDesc =
    hashParams.get('error_description') ||
    searchParams.get('error_description') ||
    hashParams.get('error') ||
    searchParams.get('error');

  if (!errorDesc) return null;

  window.history.replaceState(null, '', window.location.pathname);
  return errorDesc.replace(/\+/g, ' ');
}

export default function App() {
  const [authReady, setAuthReady] = useState(!isSupabaseConfigured);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminCheckedUid, setAdminCheckedUid] = useState<string | null>(null);

  const [pageColor, setPageColor] = useState<BookPageColor>('neutral');
  const [flipTick, setFlipTick] = useState(0);
  const [showSignInModal, setShowSignInModal] = useState(false);
  const [authCallbackError, setAuthCallbackError] = useState<string | null>(null);
  const lastTapAtRef = useRef<number>(0);

  useEffect(() => {
    const callbackError = extractAuthCallbackError();
    if (callbackError) {
      setAuthCallbackError(callbackError);
      setShowSignInModal(true);
    }

    if (!supabase) {
      setAuthReady(true);
      return;
    }

    let active = true;

    void supabase.auth
      .getSession()
      .then(({ data }) => {
        if (!active) return;
        const nextUser = data.session?.user ?? null;
        setUser(nextUser);
        setIsAdmin(
          nextUser
            ? isAdminEmail(
                nextUser.email,
                Boolean(nextUser.email_confirmed_at || nextUser.confirmed_at),
              )
            : false,
        );
        if (!nextUser) {
          setAdminCheckedUid(null);
        }
        setAuthReady(true);
      })
      .catch(() => {
        if (active) {
          setAuthReady(true);
        }
      });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setIsAdmin(
        nextUser
          ? isAdminEmail(
              nextUser.email,
              Boolean(nextUser.email_confirmed_at || nextUser.confirmed_at),
            )
          : false,
      );
      if (!nextUser) {
        setAdminCheckedUid(null);
      }
      setAuthReady(true);

      if (
        event === 'SIGNED_IN' &&
        (window.location.hash.includes('access_token=') ||
          window.location.search.includes('code='))
      ) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      return;
    }
    let active = true;

    if (user.email) {
      void syncUserProfile(user.id, user.email).catch(() => {
        // Non-fatal if profile sync retries on next request
      });
    }

    void checkUserIsAdmin(user)
      .then((adminFlag) => {
        if (active) {
          setIsAdmin(adminFlag);
        }
      })
      .catch(() => {
        // Keep initial admin evaluation
      })
      .finally(() => {
        if (active) {
          setAdminCheckedUid(user.id);
        }
      });

    return () => {
      active = false;
    };
  }, [authReady, user]);

  const resetToBook = () => {
    lastTapAtRef.current = 0;
    setPageColor('neutral');
    setShowSignInModal(false);
    setAuthCallbackError(null);
  };

  const handleBookTap = () => {
    const now = Date.now();
    if (isDoubleTap(lastTapAtRef.current, now)) {
      lastTapAtRef.current = 0;
      setShowSignInModal(true);
      return;
    }

    lastTapAtRef.current = now;
    setPageColor((prev) => getNextBookColor(prev));
    setFlipTick((t) => t + 1);
  };

  const handleBookDoubleClick = () => {
    lastTapAtRef.current = 0;
    if (!showSignInModal) {
      setShowSignInModal(true);
    }
  };

  if (authReady && user) {
    if (isAdmin) {
      return (
        <Suspense
          fallback={
            <main className="min-h-dvh w-full bg-white flex items-center justify-center p-6">
              <div className="text-center space-y-3">
                <div className="text-5xl animate-pulse" aria-hidden="true">📕</div>
                <p className="text-sm text-neutral-600">Loading admin dashboard...</p>
              </div>
            </main>
          }
        >
          <AdminDashboard adminUser={user} onResetToBook={resetToBook} />
        </Suspense>
      );
    }
    if (adminCheckedUid !== user.id) {
      return (
        <main className="min-h-dvh w-full bg-white flex items-center justify-center p-6">
          <div className="text-center space-y-3">
            <div className="text-5xl animate-pulse" aria-hidden="true">📕</div>
            <p className="text-sm text-neutral-600">Checking account status...</p>
          </div>
        </main>
      );
    }
    return <AccessStatusView user={user} onResetToBook={resetToBook} />;
  }

  const currentSpec = BOOK_PAGES[pageColor];

  return (
    <main
      data-page-state={pageColor}
      className="min-h-dvh w-full bg-white flex items-center justify-center overflow-hidden select-none"
    >
      <button
        type="button"
        onClick={handleBookTap}
        onDoubleClick={handleBookDoubleClick}
        aria-label={currentSpec.label}
        data-testid="book-emoji"
        className="w-64 h-64 sm:w-80 sm:h-80 flex items-center justify-center rounded-full focus:outline-none cursor-pointer touch-manipulation"
      >
        <span className="inline-block animate-book-float">
          <span
            key={flipTick}
            className={`text-[clamp(6rem,22vw,14rem)] leading-none inline-block ${
              flipTick > 0 ? 'animate-book-flip' : ''
            }`}
          >
            {currentSpec.emoji}
          </span>
        </span>
      </button>

      {showSignInModal && (
        <VerificationGateModal
          initialError={authCallbackError}
          onClose={() => {
            setAuthCallbackError(null);
            setShowSignInModal(false);
          }}
          onSubmitted={() => {
            setAuthCallbackError(null);
            setShowSignInModal(false);
          }}
        />
      )}
    </main>
  );
}
