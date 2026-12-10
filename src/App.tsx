/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from './lib/firebase';
import { fetchAuthSession } from './services/accessService';
import { AccessStatusView } from './components/AccessStatusView';
import { AdminDashboard } from './components/AdminDashboard';
import { VerificationGateModal } from './components/VerificationGateModal';
import {
  BOOK_PAGES,
  COLOR_DURATION_MS,
  canOpenSignIn,
  getNextBookColor,
  isAdminEmail,
  type BookPageColor,
} from './utils/bookGate';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [pageColor, setPageColor] = useState<BookPageColor>('neutral');
  const [isCycling, setIsCycling] = useState(false);
  const [flipTick, setFlipTick] = useState(0);
  const [showSignInModal, setShowSignInModal] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setIsAdmin(nextUser ? isAdminEmail(nextUser.email, nextUser.emailVerified) : false);
      setAuthReady(true);
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!authReady || !user) {
      return;
    }
    let active = true;
    void fetchAuthSession()
      .then((session) => {
        if (active) {
          setIsAdmin(session.isAdmin);
        }
      })
      .catch(() => {
        // Fallback to email check if session check fails temporarily
      });
    return () => {
      active = false;
    };
  }, [authReady, user]);

  useEffect(() => {
    if (!isCycling || showSignInModal) {
      return;
    }

    const timer = window.setTimeout(() => {
      setPageColor((prev) => getNextBookColor(prev));
      setFlipTick((t) => t + 1);
    }, COLOR_DURATION_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [isCycling, pageColor, showSignInModal]);

  const resetToBook = () => {
    setIsCycling(false);
    setPageColor('neutral');
    setShowSignInModal(false);
  };

  const handleBookClick = () => {
    // Until the page shows red, clicking does nothing beyond starting the page-flip cycle.
    if (canOpenSignIn(pageColor)) {
      setShowSignInModal(true);
      return;
    }

    if (!isCycling) {
      setPageColor(getNextBookColor('neutral'));
      setFlipTick((t) => t + 1);
      setIsCycling(true);
    }
  };

  if (authReady && user) {
    if (isAdmin) {
      return <AdminDashboard adminUser={user} onResetToBook={resetToBook} />;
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
        onClick={handleBookClick}
        aria-label={currentSpec.label}
        data-testid="book-emoji"
        className="w-64 h-64 sm:w-80 sm:h-80 flex items-center justify-center rounded-full focus:outline-none cursor-pointer"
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

      {showSignInModal && canOpenSignIn(pageColor) && (
        <VerificationGateModal
          onClose={() => setShowSignInModal(false)}
          onSubmitted={() => setShowSignInModal(false)}
        />
      )}
    </main>
  );
}
