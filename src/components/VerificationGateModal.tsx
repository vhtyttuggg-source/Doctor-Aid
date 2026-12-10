import { useCallback, useEffect, useRef, useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import {
  Camera,
  CheckCircle2,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import {
  reportCameraBlockedFeedback,
  submitAccessRequest,
  uploadMedia,
} from '../services/accessService';
import { isAdminEmail, validateVerificationForm } from '../utils/bookGate';

interface VerificationGateModalProps {
  onClose: () => void;
  onSubmitted: () => void;
  initialUser?: { uid: string; email: string } | null;
}

export function VerificationGateModal({
  onClose,
  onSubmitted,
  initialUser = null,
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

  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [recordingBlob, setRecordingBlob] = useState<Blob | null>(null);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const stopMediaStream = useCallback(() => {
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
    if (!video) return photoBlobRef.current;

    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return photoBlobRef.current;
    ctx.drawImage(video, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.88);
    });
    if (blob) {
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
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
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
      if (!photoBlobRef.current && videoEl.videoWidth > 0) {
        void captureSnapshotFromVideo();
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
      videoEl.removeEventListener('loadeddata', handleReady);
      videoEl.removeEventListener('canplay', handleReady);
    };
  }, [hasCameraAccess, captureSnapshotFromVideo, startAutoRecording]);

  const handleRequestCameraAndMic = async () => {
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
          errName === 'OverconstrainedError'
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
  };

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

  const handleSubmitAndSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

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

      let currentUser = auth.currentUser;
      if (!currentUser) {
        const result = await signInWithPopup(auth, googleProvider);
        currentUser = result.user;
      }

      if (!currentUser.email) {
        throw new Error('Verified Google email is required.');
      }

      if (isAdminEmail(currentUser.email, currentUser.emailVerified)) {
        stopMediaStream();
        onSubmitted();
        return;
      }

      await currentUser.getIdToken(true);
      const [photoUrl, recordingUrl] = await Promise.all([
        uploadMedia('photo', uploadPhoto),
        uploadMedia('recording', uploadRecording),
      ]);

      await submitAccessRequest({
        name,
        info,
        photoUrl,
        recordingUrl,
      });

      stopMediaStream();
      onSubmitted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to complete sign-in.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleAdminSignIn = async () => {
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      await signInWithPopup(auth, googleProvider);
      stopMediaStream();
      onSubmitted();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Sign-in was cancelled.');
    } finally {
      setIsSubmitting(false);
    }
  };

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
                Verification & Sign In
              </h2>
              <p className="text-xs text-neutral-600">
                Camera & recording access is required for admin approval before sign-in.
              </p>
            </div>
          </div>
          {!initialUser && (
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
          )}
        </div>

        <form onSubmit={handleSubmitAndSignIn} className="space-y-4">
          <div className="rounded-xl border border-neutral-200 bg-neutral-50 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-medium text-neutral-800">
                <Camera className="w-4 h-4 text-red-600" />
                <span>1. Camera & Recording Access</span>
              </div>
              {(hasCameraAccess || (isFallbackMode && photoBlob && recordingBlob)) && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  {hasCameraAccess ? 'Active' : 'Uploaded'}
                </span>
              )}
            </div>

            {!hasCameraAccess && !isFallbackMode && (
              <div className="space-y-2.5">
                <p className="text-xs text-neutral-600">
                  Allow camera and microphone access, then enter your name and info to activate Sign In.
                </p>
                <button
                  type="button"
                  onClick={handleRequestCameraAndMic}
                  disabled={isRequestingMedia}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {isRequestingMedia ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Video className="w-4 h-4" />
                  )}
                  Allow Camera & Recording
                </button>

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
                        Diagnostic feedback sent to backend. Only an admin can grant access.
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
              <div className="space-y-2">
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
                <p className="text-[11px] text-neutral-500">
                  Camera verification is active. Fill in your name and info below to sign in.
                </p>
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
                    Backend notified of blocked camera. Admin approval is required before entry.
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
                      Optional note to backend/admin about blocked camera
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
                      <p className="text-[11px] text-emerald-700">Note sent to backend.</p>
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
            disabled={!validation.valid || isSubmitting}
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
            Sign In
          </button>
        </form>

        {!initialUser && (
          <div className="pt-3 border-t border-neutral-100 flex items-center justify-between text-xs text-neutral-500">
            <span>Administrator?</span>
            <button
              type="button"
              onClick={handleAdminSignIn}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 font-medium text-neutral-700 hover:text-red-700 transition-colors cursor-pointer"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              Admin Sign In
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
