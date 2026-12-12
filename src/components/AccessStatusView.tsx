import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Ban, Clock, LogOut, ShieldAlert } from 'lucide-react';
import { getSupabaseClient, supabase } from '../lib/supabase';
import {
  checkUserBlockedStatus,
  fetchMyAccessRequest,
  type AccessRequestDoc,
} from '../services/accessService';
import { AuthMedia } from './AuthMedia';
import { ContentPrivacyShield } from './ContentPrivacyShield';
import { VerificationGateModal } from './VerificationGateModal';
import { maskEmail } from '../utils/privacy';

const BasicsCommunitiesQuiz = lazy(() =>
  import('./BasicsCommunitiesQuiz').then((m) => ({ default: m.BasicsCommunitiesQuiz })),
);

interface AccessStatusViewProps {
  user: User;
  onResetToBook: () => void;
}

export function AccessStatusView({ user, onResetToBook }: AccessStatusViewProps) {
  const [requestDoc, setRequestDoc] = useState<AccessRequestDoc | null>(null);
  const [blockedState, setBlockedState] = useState<{ blocked: boolean; reason: string | null }>({
    blocked: false,
    reason: null,
  });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showResubmitModal, setShowResubmitModal] = useState(false);

  const refreshStatus = useCallback(async () => {
    try {
      const [nextDoc, blockInfo] = await Promise.all([
        fetchMyAccessRequest(user.id),
        checkUserBlockedStatus(user.id),
      ]);
      setRequestDoc(nextDoc);
      setBlockedState(blockInfo);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to check verification status.');
    } finally {
      setLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    const channel = supabase
      .channel(`access-status-${user.id}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'access_requests',
          filter: `uid=eq.${user.id}`,
        },
        () => {
          void refreshStatus();
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'users',
          filter: `uid=eq.${user.id}`,
        },
        () => {
          void refreshStatus();
        },
      )
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          void supabase?.removeChannel(channel);
        }
      });

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [refreshStatus, user.id]);

  useEffect(() => {
    if (!requestDoc || (requestDoc.status !== 'pending' && requestDoc.status !== 'blocked')) {
      return;
    }
    const timer = window.setInterval(() => {
      void refreshStatus();
    }, 5000);
    return () => {
      window.clearInterval(timer);
    };
  }, [refreshStatus, requestDoc]);

  const handleSignOut = async () => {
    await getSupabaseClient().auth.signOut();
    onResetToBook();
  };

  if (loading) {
    return (
      <main className="min-h-dvh w-full bg-white flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <div className="text-5xl animate-pulse" aria-hidden="true">📕</div>
          <p className="text-sm text-neutral-600">Checking admin permission status...</p>
        </div>
      </main>
    );
  }

  if (blockedState.blocked || requestDoc?.status === 'blocked') {
    const maskedUserEmail = maskEmail(user.email);
    return (
      <ContentPrivacyShield maskedIdentity={maskedUserEmail}>
        <main className="min-h-dvh w-full bg-neutral-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-red-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-red-50 border border-red-200 flex items-center justify-center text-red-700 shrink-0">
                <Ban className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h1 className="text-lg font-semibold text-neutral-900">Account Blocked</h1>
                <p className="text-xs text-neutral-600">
                  Your access has been restricted by an administrator. You cannot enter the waiting room or quiz until unblocked.
                </p>
              </div>
            </div>

            {blockedState.reason && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-800">
                <span className="font-semibold block mb-0.5">Administrator Notice</span>
                <span>{blockedState.reason}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-neutral-100">
              <span className="text-xs text-neutral-500 truncate font-mono">{maskedUserEmail}</span>
              <button
                type="button"
                onClick={handleSignOut}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 text-neutral-800 text-xs font-medium hover:bg-neutral-50 transition-colors cursor-pointer shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </main>
      </ContentPrivacyShield>
    );
  }

  if (loadError && !requestDoc) {
    return (
      <main className="min-h-dvh w-full bg-neutral-50 flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-neutral-200 rounded-2xl p-6 space-y-4 text-center">
          <div className="text-4xl" aria-hidden="true">📕</div>
          <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
            {loadError}
          </p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void refreshStatus()}
              className="px-4 py-2 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 transition-colors cursor-pointer"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 text-neutral-700 text-sm font-medium hover:bg-neutral-50 transition-colors cursor-pointer"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </div>
      </main>
    );
  }

  if (!requestDoc || showResubmitModal) {
    return (
      <ContentPrivacyShield maskedIdentity={maskEmail(user.email)} blurOnFocusLoss={false}>
        <main className="min-h-dvh w-full bg-red-50/40 flex items-center justify-center p-6">
          <VerificationGateModal
            initialUser={{ uid: user.id, email: user.email || '' }}
            onClose={() => setShowResubmitModal(false)}
            onSignOut={() => void handleSignOut()}
            onSubmitted={() => {
              setShowResubmitModal(false);
              void refreshStatus();
            }}
          />
        </main>
      </ContentPrivacyShield>
    );
  }

  if (requestDoc.status === 'approved') {
    return (
      <Suspense
        fallback={
          <main className="min-h-dvh w-full bg-white flex items-center justify-center p-6">
            <div className="text-center space-y-3">
              <div className="text-5xl animate-pulse" aria-hidden="true">📕</div>
              <p className="text-sm text-neutral-600">Loading quiz paper...</p>
            </div>
          </main>
        }
      >
        <BasicsCommunitiesQuiz
          uid={user.id}
          userName={requestDoc.name}
          userEmail={requestDoc.email}
          onBlocked={(reason) => {
            setBlockedState({ blocked: true, reason });
          }}
          onSignOut={handleSignOut}
        />
      </Suspense>
    );
  }

  const isRejected = requestDoc.status === 'rejected';
  const maskedUserEmail = maskEmail(user.email);

  return (
    <ContentPrivacyShield maskedIdentity={maskedUserEmail}>
      <main className="min-h-dvh w-full bg-neutral-50 flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-neutral-200 rounded-2xl p-6 space-y-5">
        {loadError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            {loadError}
          </p>
        )}

        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-3xl" aria-hidden="true">📕</span>
            <div>
              <h1 className="text-lg font-semibold text-neutral-900">
                {isRejected ? 'Access Not Approved' : 'Waiting Room — Pending Admin Approval'}
              </h1>
              <p className="text-xs text-neutral-600">
                {isRejected
                  ? 'The administrator declined this request. You may resubmit updated verification.'
                  : 'You are in the waiting room. Once the admin approves your request, you will be taken straight to the quiz.'}
              </p>
            </div>
          </div>
          <span
            className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${
              isRejected ? 'text-red-700' : 'text-amber-700'
            }`}
          >
            {isRejected ? (
              <ShieldAlert className="w-3.5 h-3.5" />
            ) : (
              <Clock className="w-3.5 h-3.5" />
            )}
            {isRejected ? 'Rejected' : 'Pending'}
          </span>
        </div>

        <div className="rounded-xl bg-neutral-50 border border-neutral-200 p-4 space-y-2 text-sm">
          <div>
            <span className="text-xs font-medium text-neutral-500 block">Name</span>
            <span
              data-testid="masked-waiting-name"
              className="text-neutral-500 font-medium tracking-widest select-none"
            >
              •••••• (visible to admin only)
            </span>
          </div>
          <div>
            <span className="text-xs font-medium text-neutral-500 block">Info</span>
            <span
              data-testid="masked-waiting-info"
              className="text-neutral-500 text-xs font-medium select-none"
            >
              Details submitted securely (visible to administrator only)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <p className="text-xs font-medium text-neutral-600">Submitted Picture</p>
            <AuthMedia
              kind="photo"
              url={requestDoc.photoUrl}
              alt="Submitted verification photo"
              className="w-full h-36 object-cover rounded-xl border border-neutral-200"
            />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium text-neutral-600">Submitted Recording</p>
            <AuthMedia
              kind="recording"
              url={requestDoc.recordingUrl}
              alt="Submitted verification recording"
              className="w-full h-36 object-cover rounded-xl border border-neutral-200 bg-black"
            />
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2">
          {isRejected ? (
            <button
              type="button"
              onClick={() => setShowResubmitModal(true)}
              className="px-4 py-2 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors cursor-pointer"
            >
              Resubmit Verification
            </button>
          ) : (
            <span className="text-xs text-neutral-500">
              This page updates automatically once approved.
            </span>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 text-neutral-700 text-sm font-medium hover:bg-neutral-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
        </div>
      </main>
    </ContentPrivacyShield>
  );
}
