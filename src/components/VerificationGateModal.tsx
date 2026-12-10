import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabase';
import {
  checkUserIsAdmin,
  reportCameraBlockedFeedback,
  submitAccessRequest,
  uploadMedia,
} from '../services/accessService';
import { validateVerificationForm } from '../utils/bookGate';

interface VerificationGateModalProps {
  onClose: () => void;
  onSubmitted: () => void;
  onSignOut?: () => void;
  initialUser?: { uid: string; email: string } | null;
  initialError?: string | null;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function VerificationGateModal({
  onClose,
  onSubmitted,
  onSignOut,
  initialUser = null,
  initialError = null,
}: VerificationGateModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const photoBlobRef = useRef<Blob | null>(null);
  const recordingBlobRef = useRef<Blob | null>(null);
  const recordingPromiseRef = useRef<Promise<Blob | null> | null>(null);
  const resolveRecordingRef = useRef<((blob: Blob | null) => void) | null>(null);

  const autoRequestedCameraRef = useRef(false);
  const autoCaptureTimerRef = useRef<number | null>(null);

  const [hasCameraAccess, setHasCameraAccess] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraErrorName, setCameraErrorName] = useState<string>('BlockedError');
  const [feedbackSent, setFeedbackSent] = useState(false);
  const [feedbackNote, setFeedbackNote] = useState('');
  const [noteSending, setNoteSending] = useState(false);
  const [noteSentSuccess, setNoteSentSuccess] = useState(false);
  const [isRequestingMedia, setIsRequestingMedia] = useState(false);
  const [isFallbackMode, setIsFallbackMode] = useState(false);

  const [name, setName] = useState('');
  const [info, setInfo] = useState('');
  const [email, setEmail] = useState(initialUser?.email ?? '');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [signInMethod, setSignInMethod] = useState<'code' | 'password'>('code');
  const [passwordMode, setPasswordMode] = useState<'signin' | 'signup'>('signin');
  const [isAdminSignInMode, setIsAdminSignInMode] = useState(false);
  const [codeSentTo, setCodeSentTo] = useState<string | null>(null);

  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState<string | null>(null);
  const [recordingBlob, setRecordingBlob] = useState<Blob | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [submitError, setSubmitError] = useState<string | null>(initialError);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  useEffect(() => {
    if (initialError) {
      setSubmitError(initialError);
    }
  }, [initialError]);

  useEffect(() => {
    if (!photoBlob) {
      setPhotoPreviewUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(photoBlob);
    setPhotoPreviewUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [photoBlob]);

  const stopMediaStream = useCallback(() => {
    if (autoCaptureTimerRef.current !== null) {
      window.clearTimeout(autoCaptureTimerRef.current);
      autoCaptureTimerRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore stop errors during teardown
      }
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopMediaStream();
    };
  }, [stopMediaStream]);

  const captureSnapshotFromVideo = useCallback(async (): Promise<Blob | null> => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      return photoBlobRef.current;
    }

    const width = video.videoWidth;
    const height = video.videoHeight;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return photoBlobRef.current;
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.88);
    });
    if (blob && blob.size > 0) {
      photoBlobRef.current = blob;
      setPhotoBlob(blob);
    }
    return blob;
  }, []);

  const stopAutoRecording = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        if (typeof recorderRef.current.requestData === 'function') {
          recorderRef.current.requestData();
        }
      } catch {
        // Ignore flush error
      }
      try {
        recorderRef.current.stop();
      } catch {
        // Ignore stop error
      }
    }
    setIsRecording(false);
  }, []);

  const startAutoRecording = useCallback((stream: MediaStream) => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      return;
    }

    chunksRef.current = [];
    setRecordSeconds(0);

    const hasAudio = stream.getAudioTracks().length > 0;
    const preferredTypes = hasAudio
      ? ['video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
      : ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
    const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    let recorder: MediaRecorder;
    try {
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 300000, audioBitsPerSecond: 64000 })
        : new MediaRecorder(stream, { videoBitsPerSecond: 300000 });
    } catch {
      recorder = new MediaRecorder(stream);
    }

    recordingPromiseRef.current = new Promise<Blob | null>((resolve) => {
      resolveRecordingRef.current = resolve;
    });

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      const finalType = (recorder.mimeType || 'video/webm').split(';')[0];
      const blob =
        chunksRef.current.length > 0
          ? new Blob(chunksRef.current, { type: finalType })
          : null;
      if (blob && blob.size > 0) {
        recordingBlobRef.current = blob;
        setRecordingBlob(blob);
      }
      resolveRecordingRef.current?.(blob);
      resolveRecordingRef.current = null;
      setIsRecording(false);
    };

    recorderRef.current = recorder;
    recorder.start(250);
    setIsRecording(true);

    timerRef.current = window.setInterval(() => {
      setRecordSeconds((prev) => {
        if (prev + 1 >= 5) {
          stopAutoRecording();
          return 5;
        }
        return prev + 1;
      });
    }, 1000);
  }, [stopAutoRecording]);

  useEffect(() => {
    if (!hasCameraAccess || !videoRef.current || !streamRef.current) {
      return;
    }
    const videoEl = videoRef.current;
    const stream = streamRef.current;
    videoEl.srcObject = stream;
    void videoEl.play().catch(() => {
      // Autoplay may be handled by attribute
    });

    const handleReady = () => {
      if (!photoBlobRef.current && videoEl.videoWidth > 0 && autoCaptureTimerRef.current === null) {
        autoCaptureTimerRef.current = window.setTimeout(() => {
          autoCaptureTimerRef.current = null;
          if (!photoBlobRef.current) {
            void captureSnapshotFromVideo();
          }
        }, 350);
      }
      if (!recordingBlobRef.current && (!recorderRef.current || recorderRef.current.state === 'inactive')) {
        startAutoRecording(stream);
      }
    };

    videoEl.addEventListener('loadeddata', handleReady);
    videoEl.addEventListener('canplay', handleReady);
    if (videoEl.readyState >= 2) {
      handleReady();
    }

    return () => {
      if (autoCaptureTimerRef.current !== null) {
        window.clearTimeout(autoCaptureTimerRef.current);
        autoCaptureTimerRef.current = null;
      }
      videoEl.removeEventListener('loadeddata', handleReady);
      videoEl.removeEventListener('canplay', handleReady);
    };
  }, [hasCameraAccess, captureSnapshotFromVideo, startAutoRecording]);

  const handleRequestCameraAndMic = useCallback(async () => {
    setCameraError(null);
    setIsRequestingMedia(true);
    const mediaDevicesAvailable =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices) &&
      typeof navigator.mediaDevices.getUserMedia === 'function';

    try {
      if (!mediaDevicesAvailable) {
        throw new Error('navigator.mediaDevices is unavailable or blocked in this browser context.');
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: true,
          audio: true,
        });
      } catch (primaryErr) {
        const errName = primaryErr instanceof DOMException ? primaryErr.name : '';
        if (
          errName === 'NotFoundError' ||
          errName === 'DevicesNotFoundError' ||
          errName === 'OverconstrainedError' ||
          errName === 'SecurityError'
        ) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        } else {
          throw primaryErr;
        }
      }

      streamRef.current = stream;
      setIsFallbackMode(false);
      setHasCameraAccess(true);
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : 'MediaDevicesUnavailable';
      let msg =
        err instanceof Error && err.message
          ? err.message
          : 'Camera and microphone access was denied.';
      if (
        errName === 'NotAllowedError' ||
        errName === 'PermissionDeniedError' ||
        errName === 'SecurityError'
      ) {
        msg =
          'Camera & recording access was blocked by your browser or frame settings. Allow permissions and retry, or use the file upload fallback below.';
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        msg = 'No camera device was detected. Connect a camera or use the file upload fallback below.';
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        msg = 'Your camera is currently in use by another application.';
      }
      setCameraErrorName(errName);
      setCameraError(msg);
      setHasCameraAccess(false);

      void reportCameraBlockedFeedback({
        errorName: errName,
        reason: msg,
        mediaDevicesAvailable,
      })
        .then(() => {
          setFeedbackSent(true);
        })
        .catch(() => {
          // Non-fatal if feedback endpoint is temporarily unreachable
        });
    } finally {
      setIsRequestingMedia(false);
    }
  }, []);

  useEffect(() => {
    if (!initialUser || autoRequestedCameraRef.current || hasCameraAccess || isFallbackMode) {
      return;
    }
    autoRequestedCameraRef.current = true;
    void handleRequestCameraAndMic();
  }, [initialUser, hasCameraAccess, isFallbackMode, handleRequestCameraAndMic]);

  const handleSendFeedbackNote = async () => {
    if (!feedbackNote.trim() || noteSending) return;
    setNoteSending(true);
    try {
      await reportCameraBlockedFeedback({
        errorName: cameraErrorName,
        reason: cameraError || 'Camera blocked in browser',
        mediaDevicesAvailable:
          typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices),
        note: feedbackNote.trim(),
      });
      setFeedbackSent(true);
      setNoteSentSuccess(true);
      setFeedbackNote('');
    } catch {
      // Keep quiet if retryable
    } finally {
      setNoteSending(false);
    }
  };

  const finalizeLiveMedia = async (): Promise<{ photo: Blob; recording: Blob }> => {
    let finalPhoto = photoBlobRef.current;
    if (!finalPhoto) {
      finalPhoto = await captureSnapshotFromVideo();
    }
    if (!finalPhoto) {
      throw new Error('Could not capture verification picture from camera.');
    }

    let finalRecording = recordingBlobRef.current;
    if (!finalRecording) {
      if (recorderRef.current && recorderRef.current.state === 'recording') {
        stopAutoRecording();
        finalRecording = (await recordingPromiseRef.current) || recordingBlobRef.current;
      } else if (streamRef.current) {
        startAutoRecording(streamRef.current);
        await new Promise((r) => window.setTimeout(r, 450));
        stopAutoRecording();
        finalRecording = (await recordingPromiseRef.current) || recordingBlobRef.current;
      }
    }

    if (!finalRecording || finalRecording.size === 0) {
      throw new Error('Could not capture verification recording.');
    }

    return { photo: finalPhoto, recording: finalRecording };
  };

  const validation = validateVerificationForm({
    name,
    info,
    hasCameraAccess,
    isFallbackMode,
    hasPhoto: Boolean(photoBlob),
    hasRecording: Boolean(recordingBlob),
  });

  const sendVerificationCode = async (targetEmail: string, isResend = false) => {
    setSubmitError(null);
    setStatusNotice(null);

    if (!isSupabaseConfigured) {
      setSubmitError(
        'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.',
      );
      return;
    }

    const trimmedEmail = targetEmail.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setSubmitError('Please enter a valid email address.');
      return;
    }

    if (resendCooldown > 0) {
      setSubmitError(`Please wait ${resendCooldown}s before requesting another code.`);
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { error } = await supabase.auth.signInWithOtp({
        email: trimmedEmail,
        options: {
          shouldCreateUser: true,
        },
      });
      if (error) {
        if (error.status === 429 || /rate limit|too many|security purposes/i.test(error.message)) {
          setResendCooldown(60);
          throw new Error(
            'Email rate limit reached (429). Please wait 60 seconds before requesting another code, or sign in with Password.',
          );
        }
        throw new Error(error.message);
      }
      setOtpCode('');
      setCodeSentTo(trimmedEmail);
      setResendCooldown(60);
      if (isResend) {
        setStatusNotice(`A new verification code was sent to ${trimmedEmail}.`);
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to send verification code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendOtpCode = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendVerificationCode(email, false);
  };

  const handleVerifyOtpCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setStatusNotice(null);

    const trimmedEmail = (codeSentTo || email).trim();
    const trimmedCode = otpCode.replace(/\s+/g, '');
    if (!EMAIL_PATTERN.test(trimmedEmail) || trimmedCode.length < 6) {
      setSubmitError('Enter the verification code sent to your email.');
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      const { data, error } = await supabase.auth.verifyOtp({
        email: trimmedEmail,
        token: trimmedCode,
        type: 'email',
      });
      if (error) {
        throw new Error(error.message);
      }
      if (!data.session) {
        throw new Error('Verification succeeded, but no active session was returned. Please retry.');
      }
      onSubmitted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Invalid or expired verification code.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePasswordAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setStatusNotice(null);

    if (!isSupabaseConfigured) {
      setSubmitError(
        'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.',
      );
      return;
    }

    const trimmedEmail = email.trim();
    if (!EMAIL_PATTERN.test(trimmedEmail)) {
      setSubmitError('Please enter a valid email address.');
      return;
    }
    if (password.length < 6) {
      setSubmitError('Password must be at least 6 characters.');
      return;
    }

    setIsSubmitting(true);
    try {
      const supabase = getSupabaseClient();
      if (passwordMode === 'signup' && !isAdminSignInMode) {
        const { data, error } = await supabase.auth.signUp({
          email: trimmedEmail,
          password,
          options: {
            emailRedirectTo: window.location.origin,
          },
        });
        if (error) {
          throw new Error(error.message);
        }
        if (!data.session) {
          setStatusNotice('Account created. Check your email to confirm, then sign in.');
          setPasswordMode('signin');
          return;
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          throw new Error(error.message);
        }
      }
      onSubmitted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (!isSupabaseConfigured) {
      setSubmitError(
        'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.',
      );
      return;
    }

    if (!validation.valid) {
      setSubmitError(validation.error || 'Please complete all required fields.');
      return;
    }

    setIsSubmitting(true);
    try {
      let uploadPhoto: Blob;
      let uploadRecording: Blob;

      if (isFallbackMode) {
        if (!photoBlob || !recordingBlob) {
          throw new Error('Please upload both a photo and a recording.');
        }
        uploadPhoto = photoBlob;
        uploadRecording = recordingBlob;
      } else {
        const live = await finalizeLiveMedia();
        uploadPhoto = live.photo;
        uploadRecording = live.recording;
      }

      const supabase = getSupabaseClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const currentUser = session?.user;

      if (!currentUser || !currentUser.email) {
        throw new Error('Your sign-in session expired. Please sign in again.');
      }

      if (await checkUserIsAdmin(currentUser)) {
        stopMediaStream();
        onSubmitted();
        return;
      }

      const [photoUrl, recordingUrl] = await Promise.all([
        uploadMedia('photo', uploadPhoto),
        uploadMedia('recording', uploadRecording),
      ]);

      await submitAccessRequest({
        uid: currentUser.id,
        email: currentUser.email,
        name,
        info,
        photoUrl,
        recordingUrl,
      });

      stopMediaStream();
      onSubmitted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to submit verification.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const showVerificationStep = Boolean(initialUser);

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gate-modal-title"
    >
      <div className="bg-white border border-red-200 rounded-2xl shadow-2xl max-w-lg w-full max-h-[92dvh] overflow-y-auto p-6 my-auto space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-3xl leading-none" aria-hidden="true">📕</span>
            <div>
              <h2 id="gate-modal-title" className="text-lg font-semibold text-neutral-900">
                {showVerificationStep
                  ? 'Complete Verification'
                  : isAdminSignInMode
                    ? 'Administrator Sign In'
                    : 'Sign In'}
              </h2>
              <p className="text-xs text-neutral-600">
                {showVerificationStep
                  ? `Email verified (${initialUser?.email}). Your picture is captured automatically—fill in your info below to continue to the waiting room.`
                  : isAdminSignInMode
                    ? 'Sign in with your administrator email to go straight to the Admin Dashboard.'
                    : 'Sign in with an email verification code or password, then complete camera verification.'}
              </p>
            </div>
          </div>
          {!initialUser ? (
            <button
              type="button"
              onClick={() => {
                stopMediaStream();
                onClose();
              }}
              aria-label="Close sign-in dialog"
              className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          ) : (
            onSignOut && (
              <button
                type="button"
                onClick={() => {
                  stopMediaStream();
                  onSignOut();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            )
          )}
        </div>

        {!isSupabaseConfigured && (
          <div
            role="alert"
            className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800"
          >
            Supabase is not configured. Set <code className="font-mono">NEXT_PUBLIC_SUPABASE_URL</code> and{' '}
            <code className="font-mono">NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY</code> in <code className="font-mono">.env</code>.
          </div>
        )}

        {!showVerificationStep ? (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-neutral-100" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={signInMethod === 'code'}
                onClick={() => {
                  setSignInMethod('code');
                  setSubmitError(null);
                  setStatusNotice(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  signInMethod === 'code'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                <Mail className="w-3.5 h-3.5" />
                Email Code
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={signInMethod === 'password'}
                onClick={() => {
                  setSignInMethod('password');
                  setSubmitError(null);
                  setStatusNotice(null);
                }}
                className={`flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  signInMethod === 'password'
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" />
                Password
              </button>
            </div>

            {signInMethod === 'code' ? (
              !codeSentTo ? (
                <form onSubmit={handleSendOtpCode} className="space-y-4">
                  <div>
                    <label htmlFor="otp-email" className="block text-xs font-medium text-neutral-700 mb-1">
                      {isAdminSignInMode ? 'Admin Email Address' : 'Email Address'}
                    </label>
                    <input
                      id="otp-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder={isAdminSignInMode ? 'admin@example.com' : 'you@example.com'}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>

                  {submitError && (
                    <p role="alert" className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                      {submitError}
                    </p>
                  )}

                  <button
                    type="submit"
                    disabled={!isSupabaseConfigured || !EMAIL_PATTERN.test(email.trim()) || isSubmitting || resendCooldown > 0}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    {isSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Mail className="w-4 h-4" />
                    )}
                    {resendCooldown > 0
                      ? `Wait ${resendCooldown}s Before Requesting`
                      : 'Send Verification Code'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleVerifyOtpCode} className="space-y-4">
                  <div
                    role="status"
                    className="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
                        Code sent to {codeSentTo}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setCodeSentTo(null);
                          setOtpCode('');
                          setSubmitError(null);
                          setStatusNotice(null);
                        }}
                        disabled={isSubmitting}
                        className="text-xs font-medium text-emerald-800 hover:underline cursor-pointer shrink-0"
                      >
                        Change email
                      </button>
                    </div>
                    <p className="text-[11px] text-emerald-800">
                      Enter the verification code from your email below. If your email only shows a link, set your Supabase Auth Magic Link template to display{' '}
                      <code className="font-mono">{'{{ .Token }}'}</code>.
                    </p>
                  </div>

                  <div>
                    <label htmlFor="otp-code" className="block text-xs font-medium text-neutral-700 mb-1">
                      Verification Code
                    </label>
                    <input
                      id="otp-code"
                      type="text"
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      autoFocus
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\s+/g, ''))}
                      minLength={6}
                      maxLength={12}
                      required
                      placeholder="Enter 6-digit code"
                      className="w-full px-3 py-2.5 rounded-xl border border-neutral-300 text-center tracking-[0.25em] font-mono text-base text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>

                  {statusNotice && (
                    <p role="status" className="text-xs text-emerald-700 font-medium bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                      {statusNotice}
                    </p>
                  )}

                  {submitError && (
                    <p role="alert" className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                      {submitError}
                    </p>
                  )}

                  <div className="space-y-2">
                    <button
                      type="submit"
                      disabled={!isSupabaseConfigured || otpCode.trim().length < 6 || isSubmitting}
                      className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      {isSubmitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      Verify Code & Sign In
                    </button>

                    <button
                      type="button"
                      onClick={() => void sendVerificationCode(codeSentTo, true)}
                      disabled={!isSupabaseConfigured || isSubmitting || resendCooldown > 0}
                      className="w-full py-2 rounded-xl border border-neutral-200 text-xs font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      {resendCooldown > 0
                        ? `Resend Verification Code (${resendCooldown}s)`
                        : 'Resend Verification Code'}
                    </button>
                  </div>
                </form>
              )
            ) : (
              <form onSubmit={handlePasswordAuth} className="space-y-4">
                {!isAdminSignInMode && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-neutral-700">
                      {passwordMode === 'signin' ? 'Sign in to your account' : 'Create a new account'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setPasswordMode((m) => (m === 'signin' ? 'signup' : 'signin'));
                        setSubmitError(null);
                        setStatusNotice(null);
                      }}
                      className="font-medium text-red-600 hover:underline cursor-pointer"
                    >
                      {passwordMode === 'signin' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
                    </button>
                  </div>
                )}

                <div className="space-y-3">
                  <div>
                    <label htmlFor="pw-email" className="block text-xs font-medium text-neutral-700 mb-1">
                      {isAdminSignInMode ? 'Admin Email Address' : 'Email Address'}
                    </label>
                    <input
                      id="pw-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                      placeholder={isAdminSignInMode ? 'admin@example.com' : 'you@example.com'}
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="pw-password" className="block text-xs font-medium text-neutral-700 mb-1">
                      Password
                    </label>
                    <input
                      id="pw-password"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      minLength={6}
                      placeholder="Minimum 6 characters"
                      className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                    />
                  </div>
                </div>

                {statusNotice && (
                  <p role="status" className="text-xs text-emerald-700 font-medium bg-emerald-50 border border-emerald-200 rounded-xl px-3 py-2">
                    {statusNotice}
                  </p>
                )}

                {submitError && (
                  <p role="alert" className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                    {submitError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={!isSupabaseConfigured || !EMAIL_PATTERN.test(email.trim()) || password.length < 6 || isSubmitting}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {isAdminSignInMode
                    ? 'Sign In as Admin'
                    : passwordMode === 'signup'
                      ? 'Create Account'
                      : 'Sign In'}
                </button>
              </form>
            )}

            <div className="pt-3 border-t border-neutral-100 flex items-center justify-between text-xs text-neutral-500">
              <span>{isAdminSignInMode ? 'Regular user?' : 'Administrator?'}</span>
              <button
                type="button"
                onClick={() => {
                  setIsAdminSignInMode((prev) => !prev);
                  setSubmitError(null);
                  setStatusNotice(null);
                  setCodeSentTo(null);
                  setOtpCode('');
                }}
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 font-medium text-neutral-700 hover:text-red-700 transition-colors cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                {isAdminSignInMode ? 'User Sign In' : 'Admin Sign In'}
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmitVerification} className="space-y-4">
            <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                  <Camera className="w-4 h-4 text-red-600" />
                  <span>1. Automatic Picture Capture</span>
                </div>
                {(hasCameraAccess || (isFallbackMode && photoBlob && recordingBlob)) && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {photoBlob ? 'Picture Captured' : hasCameraAccess ? 'Capturing...' : 'Uploaded'}
                  </span>
                )}
              </div>

              {!hasCameraAccess && !isFallbackMode && (
                <div className="space-y-2.5">
                  {isRequestingMedia ? (
                    <div className="flex items-center justify-center gap-2 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-xs font-medium text-neutral-700">
                      <Loader2 className="w-4 h-4 animate-spin text-red-600" />
                      <span>Opening camera to capture your verification picture...</span>
                    </div>
                  ) : (
                    <>
                      <p className="text-xs text-neutral-600">
                        Allow camera and microphone access so your verification picture can be captured automatically.
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleRequestCameraAndMic()}
                        disabled={isRequestingMedia}
                        className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:opacity-60 transition-colors cursor-pointer"
                      >
                        <Video className="w-4 h-4" />
                        Allow Camera & Capture Picture
                      </button>
                    </>
                  )}

                  {cameraError && (
                    <div
                      role="alert"
                      className="rounded-xl bg-red-50 border border-red-200 p-3 space-y-2"
                    >
                      <div className="flex items-start gap-2 text-xs text-red-700">
                        <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{cameraError}</span>
                      </div>
                      {feedbackSent && (
                        <p className="text-[11px] font-medium text-emerald-700">
                          Diagnostic feedback saved. Only an admin can grant access.
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsFallbackMode(true);
                          photoBlobRef.current = null;
                          recordingBlobRef.current = null;
                          setPhotoBlob(null);
                          setRecordingBlob(null);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-red-200 text-xs font-medium text-red-700 hover:bg-red-100 transition-colors cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Use File Upload Fallback
                      </button>
                    </div>
                  )}
                </div>
              )}

              {hasCameraAccess && (
                <div className="space-y-2.5">
                  <div className="relative rounded-xl overflow-hidden bg-neutral-900 aspect-video">
                    <video
                      ref={videoRef}
                      autoPlay
                      muted
                      playsInline
                      className="w-full h-full object-cover"
                    />
                    {isRecording && (
                      <div className="absolute top-2.5 left-2.5 inline-flex items-center gap-1.5 bg-red-600 text-white text-xs font-semibold px-2.5 py-1 rounded-full">
                        <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                        REC 00:0{recordSeconds}
                      </div>
                    )}
                  </div>

                  {photoPreviewUrl ? (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-2.5">
                      <div className="flex items-center gap-2.5">
                        <img
                          src={photoPreviewUrl}
                          alt="Automatically captured verification snapshot"
                          className="w-12 h-9 rounded-lg object-cover border border-emerald-200 bg-neutral-900"
                        />
                        <div className="text-xs">
                          <p className="font-medium text-emerald-900">Picture captured automatically</p>
                          <p className="text-[11px] text-emerald-700">Fill in your details below to enter the waiting room.</p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void captureSnapshotFromVideo()}
                        className="px-2.5 py-1 rounded-lg bg-white border border-emerald-300 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer shrink-0"
                      >
                        Retake
                      </button>
                    </div>
                  ) : (
                    <p className="text-[11px] text-neutral-500">
                      Capturing verification picture automatically... Fill in your details below to continue.
                    </p>
                  )}
                </div>
              )}

              {isFallbackMode && !hasCameraAccess && (
                <div className="space-y-3 rounded-xl bg-white border border-neutral-200 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-neutral-800">
                      Camera blocked fallback — upload verification files
                    </p>
                    <button
                      type="button"
                      onClick={handleRequestCameraAndMic}
                      className="text-xs font-medium text-red-600 hover:underline cursor-pointer"
                    >
                      Retry Camera
                    </button>
                  </div>

                  {feedbackSent && (
                    <p className="text-[11px] text-emerald-700 font-medium">
                      Blocked camera noted. Admin approval is required before entry.
                    </p>
                  )}

                  <div className="space-y-2">
                    <div>
                      <label
                        htmlFor="fallback-photo"
                        className="block text-[11px] font-medium text-neutral-600 mb-1"
                      >
                        Verification Picture (JPG, PNG, or WebP)
                      </label>
                      <input
                        id="fallback-photo"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          photoBlobRef.current = file;
                          setPhotoBlob(file);
                        }}
                        className="block w-full text-xs text-neutral-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-neutral-100 file:text-neutral-800 file:font-medium hover:file:bg-neutral-200"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="fallback-recording"
                        className="block text-[11px] font-medium text-neutral-600 mb-1"
                      >
                        Verification Recording (WebM or MP4)
                      </label>
                      <input
                        id="fallback-recording"
                        type="file"
                        accept="video/webm,video/mp4"
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          recordingBlobRef.current = file;
                          setRecordingBlob(file);
                        }}
                        className="block w-full text-xs text-neutral-700 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-neutral-100 file:text-neutral-800 file:font-medium hover:file:bg-neutral-200"
                      />
                    </div>

                    <div className="pt-1 border-t border-neutral-100 space-y-1.5">
                      <label
                        htmlFor="camera-feedback-note"
                        className="block text-[11px] font-medium text-neutral-600"
                      >
                        Optional note to admin about blocked camera
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          id="camera-feedback-note"
                          type="text"
                          value={feedbackNote}
                          onChange={(e) => setFeedbackNote(e.target.value)}
                          maxLength={300}
                          placeholder="Describe browser or device issue..."
                          className="flex-1 px-2.5 py-1.5 rounded-lg border border-neutral-300 text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                        />
                        <button
                          type="button"
                          onClick={handleSendFeedbackNote}
                          disabled={!feedbackNote.trim() || noteSending}
                          className="px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
                        >
                          {noteSending ? 'Sending...' : 'Send Note'}
                        </button>
                      </div>
                      {noteSentSuccess && (
                        <p className="text-[11px] text-emerald-700">Note saved.</p>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="user-name" className="block text-xs font-medium text-neutral-700 mb-1">
                  Full Name
                </label>
                <input
                  id="user-name"
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={100}
                  required
                  placeholder="Enter your name"
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500"
                />
              </div>

              <div>
                <label htmlFor="user-info" className="block text-xs font-medium text-neutral-700 mb-1">
                  Your Info / Reason for Access
                </label>
                <textarea
                  id="user-info"
                  value={info}
                  onChange={(e) => setInfo(e.target.value)}
                  maxLength={500}
                  rows={3}
                  required
                  placeholder="Share your details or reason for requesting admin permission..."
                  className="w-full px-3 py-2 rounded-xl border border-neutral-300 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-red-500 resize-none"
                />
              </div>
            </div>

            {submitError && (
              <p role="alert" className="text-xs text-red-600 font-medium bg-red-50 border border-red-200 rounded-xl px-3 py-2">
                {submitError}
              </p>
            )}

            <button
              type="submit"
              disabled={!validation.valid || !isSupabaseConfigured || isSubmitting}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              {isSubmitting ? 'Entering Waiting Room...' : 'Continue to Waiting Room'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
