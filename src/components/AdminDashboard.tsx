import { useCallback, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { AlertTriangle, Check, LogOut, ShieldCheck, X } from 'lucide-react';
import { getSupabaseClient, supabase } from '../lib/supabase';
import {
  fetchAllAccessRequests,
  fetchCameraFeedback,
  reviewAccessRequest,
  type AccessRequestDoc,
  type AccessStatus,
  type CameraFeedbackEntry,
} from '../services/accessService';
import { AuthMedia } from './AuthMedia';

interface AdminDashboardProps {
  adminUser: User;
  onResetToBook: () => void;
}

type FilterTab = 'all' | AccessStatus;

export function AdminDashboard({ adminUser, onResetToBook }: AdminDashboardProps) {
  const [requests, setRequests] = useState<AccessRequestDoc[]>([]);
  const [cameraFeedback, setCameraFeedback] = useState<CameraFeedbackEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterTab>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    try {
      const list = await fetchAllAccessRequests();
      setRequests(list);
      setActionError(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load access requests.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRequests();
    const timer = window.setInterval(() => {
      void loadRequests();
    }, 8000);
    return () => {
      window.clearInterval(timer);
    };
  }, [loadRequests]);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    const channel = supabase
      .channel('admin-access-requests')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'access_requests',
        },
        () => {
          void loadRequests();
        },
      )
      .subscribe();

    return () => {
      void supabase?.removeChannel(channel);
    };
  }, [loadRequests]);

  useEffect(() => {
    let active = true;
    async function loadFeedback() {
      try {
        const items = await fetchCameraFeedback();
        if (active) {
          setCameraFeedback(items);
        }
      } catch {
        // Non-fatal if feedback list unavailable
      }
    }
    void loadFeedback();
    return () => {
      active = false;
    };
  }, [adminUser.id]);

  const handleDecision = async (requestId: string, decision: 'approved' | 'rejected') => {
    setBusyId(requestId);
    setActionError(null);
    try {
      const updated = await reviewAccessRequest(requestId, adminUser.id, decision);
      setRequests((prev) =>
        prev.map((item) => (item.uid === requestId ? updated : item)),
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleSignOut = async () => {
    await getSupabaseClient().auth.signOut();
    onResetToBook();
  };

  const filteredRequests =
    filter === 'all' ? requests : requests.filter((r) => r.status === filter);

  const pendingCount = requests.filter((r) => r.status === 'pending').length;

  return (
    <main className="min-h-dvh w-full bg-neutral-50 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4 bg-white border border-neutral-200 rounded-2xl p-5">
          <div className="flex items-center gap-3">
            <span className="text-3xl" aria-hidden="true">📕</span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold text-neutral-900">
                  Admin Access Review
                </h1>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200 text-xs font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Admin
                </span>
              </div>
              <p className="text-xs text-neutral-600">{adminUser.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleSignOut}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 bg-white text-neutral-800 text-sm font-medium hover:bg-neutral-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </header>

        <div className="flex flex-wrap items-center gap-2">
          {(['pending', 'approved', 'rejected', 'all'] as FilterTab[]).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              className={`px-3.5 py-1.5 rounded-xl text-sm font-medium capitalize transition-colors cursor-pointer ${
                filter === tab
                  ? 'bg-neutral-900 text-white'
                  : 'bg-white border border-neutral-200 text-neutral-700 hover:bg-neutral-100'
              }`}
            >
              {tab}
              {tab === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
            </button>
          ))}
        </div>

        {actionError && (
          <p role="alert" className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-2.5">
            {actionError}
          </p>
        )}

        {loading ? (
          <div className="bg-white border border-neutral-200 rounded-2xl p-12 text-center text-sm text-neutral-500">
            Loading verification submissions...
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="bg-white border border-neutral-200 rounded-2xl p-12 text-center text-sm text-neutral-500">
            No {filter === 'all' ? '' : filter} sign-in requests right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4">
            {filteredRequests.map((req) => (
              <article
                key={req.uid}
                className="bg-white border border-neutral-200 rounded-2xl p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-base font-semibold text-neutral-900">{req.name}</h2>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-xs font-medium capitalize ${
                          req.status === 'approved'
                            ? 'bg-emerald-100 text-emerald-800'
                            : req.status === 'rejected'
                              ? 'bg-red-100 text-red-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {req.status}
                      </span>
                    </div>
                    <p className="text-xs text-neutral-500">{req.email}</p>
                    <p className="text-sm text-neutral-700 pt-1 whitespace-pre-wrap">{req.info}</p>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyId === req.uid || req.status === 'approved'}
                      onClick={() => handleDecision(req.uid, 'approved')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Approve
                    </button>
                    <button
                      type="button"
                      disabled={busyId === req.uid || req.status === 'rejected'}
                      onClick={() => handleDecision(req.uid, 'rejected')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      Deny
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-neutral-600">User Picture</p>
                    <AuthMedia
                      kind="photo"
                      url={req.photoUrl}
                      alt={`Verification photo for ${req.name}`}
                      className="w-full h-52 object-cover rounded-xl border border-neutral-200 bg-neutral-100"
                    />
                  </div>
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-neutral-600">User Recording</p>
                    <AuthMedia
                      kind="recording"
                      url={req.recordingUrl}
                      alt={`Verification recording for ${req.name}`}
                      className="w-full h-52 object-cover rounded-xl border border-neutral-200 bg-black"
                    />
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        {cameraFeedback.length > 0 && (
          <section
            aria-label="Camera blocked feedback"
            className="bg-white border border-neutral-200 rounded-2xl p-5 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              <h2>Recent Blocked-Camera Feedback ({cameraFeedback.length})</h2>
            </div>
            <div className="space-y-2">
              {cameraFeedback.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl bg-neutral-50 border border-neutral-200 px-3.5 py-2.5 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-neutral-800">{entry.errorName}</span>
                    <span className="text-neutral-500">
                      {new Date(entry.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-neutral-600">{entry.reason}</p>
                  {entry.note && (
                    <p className="text-neutral-800 font-medium">User note: {entry.note}</p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
