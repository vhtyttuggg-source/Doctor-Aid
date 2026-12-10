import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Download,
  Eye,
  Image as ImageIcon,
  Loader2,
  Music,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  fetchProtectedMediaObjectUrl,
  type AccessRequestDoc,
  type AdminMediaItem,
  type UserDirectoryEntry,
} from '../../services/accessService';
import { AuthMedia } from '../AuthMedia';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface PicturesPanelProps {
  items: AdminMediaItem[];
  requestsByUid: Map<string, AccessRequestDoc>;
  usersByUid: Map<string, UserDirectoryEntry>;
  busyActionId: string | null;
  onUploadPhoto: (blob: Blob, label: string) => Promise<void>;
  onDeleteMedia: (uid: string, filename: string) => Promise<void>;
  onDecision: (uid: string, decision: 'approved' | 'rejected') => Promise<void>;
}

export function PicturesPanel({
  items,
  requestsByUid,
  usersByUid,
  busyActionId,
  onUploadPhoto,
  onDeleteMedia,
  onDecision,
}: PicturesPanelProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [previewItem, setPreviewItem] = useState<AdminMediaItem | null>(null);

  const [showCameraModal, setShowCameraModal] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [capturedUrl, setCapturedUrl] = useState<string | null>(null);
  const [photoLabel, setPhotoLabel] = useState('');
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [photoUploadError, setPhotoUploadError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopAdminCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const startAdminCamera = useCallback(async () => {
    setCameraError(null);
    setCameraStarting(true);
    setCapturedBlob(null);
    if (capturedUrl) {
      URL.revokeObjectURL(capturedUrl);
      setCapturedUrl(null);
    }

    try {
      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        throw new Error('Camera access is unavailable in this browser context.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      streamRef.current = stream;
      setCameraActive(true);
    } catch (err) {
      setCameraError(
        err instanceof Error && err.message
          ? err.message
          : 'Camera permission was denied. Allow camera access or upload an image file.',
      );
      setCameraActive(false);
    } finally {
      setCameraStarting(false);
    }
  }, [capturedUrl]);

  useEffect(() => {
    if (!cameraActive || !videoRef.current || !streamRef.current) {
      return;
    }
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => {});
  }, [cameraActive]);

  useEffect(() => {
    return () => {
      stopAdminCamera();
      if (capturedUrl) {
        URL.revokeObjectURL(capturedUrl);
      }
    };
  }, [stopAdminCamera, capturedUrl]);

  const handleOpenCamera = () => {
    setShowCameraModal(true);
    setPhotoLabel('');
    void startAdminCamera();
  };

  const handleCloseCamera = () => {
    stopAdminCamera();
    if (capturedUrl) {
      URL.revokeObjectURL(capturedUrl);
      setCapturedUrl(null);
    }
    setCapturedBlob(null);
    setCameraError(null);
    setShowCameraModal(false);
  };

  const handleCaptureFrame = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) {
      setCameraError('Camera stream is still warming up. Please try again.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((res) => resolve(res), 'image/jpeg', 0.88);
    });
    if (!blob || blob.size === 0) {
      setCameraError('Could not capture frame from camera.');
      return;
    }

    stopAdminCamera();
    if (capturedUrl) {
      URL.revokeObjectURL(capturedUrl);
    }
    setCapturedBlob(blob);
    setCapturedUrl(URL.createObjectURL(blob));
  };

  const handleSaveCapturedPhoto = async () => {
    if (!capturedBlob) return;
    setSavingPhoto(true);
    setCameraError(null);
    setPhotoUploadError(null);
    try {
      await onUploadPhoto(capturedBlob, photoLabel.trim() || 'admin-photo');
      setStatusFilter('all');
      handleCloseCamera();
    } catch (err) {
      setCameraError(err instanceof Error ? err.message : 'Unable to save picture to database.');
    } finally {
      setSavingPhoto(false);
    }
  };

  const handleFileUploadPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSavingPhoto(true);
    setPhotoUploadError(null);
    try {
      const label = file.name.replace(/\.[^.]+$/, '');
      await onUploadPhoto(file, label);
      setStatusFilter('all');
    } catch (err) {
      setPhotoUploadError(err instanceof Error ? err.message : 'Unable to save picture to database.');
    } finally {
      setSavingPhoto(false);
    }
  };

  const photos = items.filter((item) => item.kind === 'photo');

  const filtered = photos.filter((item) => {
    const req = requestsByUid.get(item.uid);
    const user = usersByUid.get(item.uid);
    if (statusFilter !== 'all') {
      if (!req || req.status !== statusFilter) return false;
    }
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const haystack = [req?.name, req?.email, user?.email, item.uid, item.filename]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  const handleDownload = async (item: AdminMediaItem) => {
    const objectUrl = await fetchProtectedMediaObjectUrl(item.url);
    try {
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = item.filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    }
  };

  return (
    <section aria-label="Verification pictures" className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-neutral-900">Pictures</h2>
          <p className="text-xs text-neutral-500">
            Take a picture directly from your camera, upload photos, or review user verification pictures.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleOpenCamera}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Camera className="w-3.5 h-3.5" />
            Take Picture
          </button>

          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-neutral-200 bg-white text-neutral-800 text-xs font-medium hover:bg-neutral-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>{savingPhoto ? 'Saving...' : 'Upload Photo'}</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={handleFileUploadPhoto}
              disabled={savingPhoto}
              className="sr-only"
            />
          </label>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user or filename..."
              aria-label="Search pictures"
              className="pl-8 pr-3 py-1.5 w-52 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-neutral-100 rounded-lg">
            {(['all', 'pending', 'approved', 'rejected'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`px-2.5 py-1 text-xs font-medium capitalize rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-600 hover:text-neutral-900'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>
      </div>

      {photoUploadError && (
        <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {photoUploadError}
        </p>
      )}

      {showCameraModal && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Admin take picture"
        >
          <div className="bg-white border border-neutral-200 rounded-xl max-w-lg w-full overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
              <span className="text-sm font-semibold text-neutral-900">Take Picture</span>
              <button
                type="button"
                onClick={handleCloseCamera}
                aria-label="Close camera capture"
                className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4">
              {cameraError && (
                <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {cameraError}
                </p>
              )}

              <div className="rounded-xl overflow-hidden bg-neutral-950 aspect-video flex items-center justify-center">
                {capturedUrl ? (
                  <img
                    src={capturedUrl}
                    alt="Captured admin snapshot"
                    className="w-full h-full object-cover"
                  />
                ) : cameraActive ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="text-xs text-neutral-400 flex items-center gap-2">
                    {cameraStarting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Starting camera...</span>
                      </>
                    ) : (
                      <span>Camera inactive</span>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="admin-photo-label" className="block text-xs font-medium text-neutral-700 mb-1">
                  Photo Label (optional)
                </label>
                <input
                  id="admin-photo-label"
                  type="text"
                  value={photoLabel}
                  onChange={(e) => setPhotoLabel(e.target.value)}
                  maxLength={32}
                  placeholder="e.g. Verification Check"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2">
                {capturedUrl ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void startAdminCamera()}
                      disabled={savingPhoto}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-neutral-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Retake
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveCapturedPhoto()}
                      disabled={savingPhoto}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-neutral-900 text-white text-xs font-medium hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
                    >
                      {savingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                      {savingPhoto ? 'Saving...' : 'Save Picture'}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleCaptureFrame()}
                    disabled={!cameraActive || cameraStarting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Capture Photo
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {filtered.length === 0 ? (
        <div className="bg-white border border-neutral-200 rounded-xl p-12 text-center space-y-2">
          <ImageIcon className="w-6 h-6 text-neutral-400 mx-auto" />
          <p className="text-sm font-medium text-neutral-800">No pictures match this view</p>
          <p className="text-xs text-neutral-500">
            User verification snapshots will appear here once submitted.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((item) => {
            const req = requestsByUid.get(item.uid);
            const user = usersByUid.get(item.uid);
            const displayName = req?.name || user?.email || item.uid;
            const displayEmail = req?.email || user?.email || '';
            const isDeleting = busyActionId === `delete:${item.id}`;
            const isReviewing = busyActionId === `review:${item.uid}`;

            return (
              <article
                key={item.id}
                className="bg-white border border-neutral-200 rounded-xl overflow-hidden flex flex-col"
              >
                <div className="relative bg-neutral-100 h-48">
                  <AuthMedia
                    kind="photo"
                    url={item.url}
                    alt={`Verification picture for ${displayName}`}
                    className="w-full h-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPreviewItem(item)}
                    aria-label={`Inspect picture for ${displayName}`}
                    className="absolute top-2.5 right-2.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/95 border border-neutral-200 text-xs font-medium text-neutral-800 hover:bg-white transition-colors cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect
                  </button>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold text-neutral-900 truncate">
                        {displayName}
                      </h3>
                      {req ? (
                        <span
                          className={`text-xs font-medium capitalize shrink-0 ${
                            req.status === 'approved'
                              ? 'text-emerald-700'
                              : req.status === 'rejected'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {req.status}
                        </span>
                      ) : (
                        <span className="text-xs font-medium text-neutral-500 shrink-0">
                          Admin Capture
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-500 truncate">
                      {displayEmail ? `${displayEmail} · ` : ''}
                      <span className="font-mono tabular-nums">{formatBytes(item.sizeBytes)}</span>
                    </p>
                    <p className="text-[11px] text-neutral-400 font-mono tabular-nums">
                      {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-neutral-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      {req && req.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={isReviewing}
                          onClick={() => void onDecision(item.uid, 'approved')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Approve
                        </button>
                      )}
                      {req && req.status === 'pending' && (
                        <button
                          type="button"
                          disabled={isReviewing}
                          onClick={() => void onDecision(item.uid, 'rejected')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-200 text-neutral-700 text-xs font-medium hover:bg-neutral-50 disabled:opacity-40 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                          Deny
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleDownload(item)}
                        aria-label={`Download ${item.filename}`}
                        className="p-1.5 rounded-lg border border-neutral-200 text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>

                      {confirmDeleteId === item.id ? (
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={async () => {
                            await onDeleteMedia(item.uid, item.filename);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-40 cursor-pointer"
                        >
                          {isDeleting ? 'Deleting...' : 'Confirm'}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label={`Delete ${item.filename}`}
                          className="p-1.5 rounded-lg border border-neutral-200 text-red-600 hover:bg-red-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {previewItem && (
        <div
          className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Picture preview"
        >
          <div className="bg-white border border-neutral-200 rounded-xl max-w-2xl w-full overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-200">
              <div className="text-xs text-neutral-700 truncate">
                <span className="font-semibold text-neutral-900">
                  {requestsByUid.get(previewItem.uid)?.name || previewItem.uid}
                </span>
                {' · '}
                <span className="font-mono">{previewItem.filename}</span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                aria-label="Close picture preview"
                className="p-1.5 rounded-lg text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-neutral-950 p-4 flex items-center justify-center max-h-[75dvh]">
              <AuthMedia
                kind="photo"
                url={previewItem.url}
                alt={`Full size verification photo for ${previewItem.uid}`}
                className="max-h-[68dvh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

interface SoundsPanelProps {
  items: AdminMediaItem[];
  requestsByUid: Map<string, AccessRequestDoc>;
  usersByUid: Map<string, UserDirectoryEntry>;
  activeTimerSoundUrl: string | null;
  busyActionId: string | null;
  onUploadSound: (file: File, label: string) => Promise<void>;
  onDeleteMedia: (uid: string, filename: string) => Promise<void>;
  onSelectTimerSound: (soundUrl: string) => Promise<void>;
}

export function SoundsPanel({
  items,
  requestsByUid,
  usersByUid,
  activeTimerSoundUrl,
  busyActionId,
  onUploadSound,
  onDeleteMedia,
  onSelectTimerSound,
}: SoundsPanelProps) {
  const [soundLabel, setSoundLabel] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const uploadedSounds = items.filter((item) => item.kind === 'sound');
  const userRecordings = items.filter((item) => item.kind === 'recording');

  const filteredRecordings = userRecordings.filter((item) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const req = requestsByUid.get(item.uid);
    const user = usersByUid.get(item.uid);
    const haystack = [req?.name, req?.email, user?.email, item.uid, item.filename]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploadError(null);
    setUploading(true);
    try {
      const label = soundLabel.trim() || file.name.replace(/\.[^.]+$/, '');
      await onUploadSound(file, label);
      setSoundLabel('');
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to upload sound.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <section aria-label="Sounds and recordings" className="space-y-8">
      <div className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">Quiz & Alert Sounds</h2>
            <p className="text-xs text-neutral-500">
              Upload audio files (MP3, WAV, OGG, WebM, M4A) to play when the quiz timer runs out.
            </p>
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label htmlFor="sound-label" className="block text-xs font-medium text-neutral-700 mb-1">
              Sound Label (optional)
            </label>
            <input
              id="sound-label"
              type="text"
              value={soundLabel}
              onChange={(e) => setSoundLabel(e.target.value)}
              maxLength={40}
              placeholder="e.g. Timer Chime"
              className="w-full px-3 py-2 rounded-lg border border-neutral-200 text-sm text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>

          <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-neutral-900 text-white text-sm font-medium hover:bg-neutral-800 transition-colors cursor-pointer whitespace-nowrap shrink-0">
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{uploading ? 'Uploading...' : 'Upload Audio File'}</span>
            <input
              type="file"
              accept="audio/mpeg,audio/wav,audio/ogg,audio/webm,audio/mp4,audio/aac,.mp3,.wav,.ogg,.webm,.m4a,.aac"
              onChange={handleFileChange}
              disabled={uploading}
              className="sr-only"
            />
          </label>
        </div>

        {uploadError && (
          <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
            {uploadError}
          </p>
        )}

        {uploadedSounds.length === 0 ? (
          <div className="bg-white border border-neutral-200 rounded-xl p-8 text-center space-y-1.5">
            <Music className="w-5 h-5 text-neutral-400 mx-auto" />
            <p className="text-sm font-medium text-neutral-800">No custom quiz sounds uploaded yet</p>
            <p className="text-xs text-neutral-500">
              Upload an audio clip above or use the built-in quiz chime in Quiz & Timer settings.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-neutral-200 rounded-xl divide-y divide-neutral-200">
            {uploadedSounds.map((item) => {
              const isSelected = activeTimerSoundUrl === item.url;
              const isDeleting = busyActionId === `delete:${item.id}`;
              return (
                <div
                  key={item.id}
                  className="p-4 flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="space-y-1 min-w-[200px]">
                    <div className="flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-neutral-500 shrink-0" />
                      <span className="text-sm font-medium text-neutral-900 font-mono">
                        {item.filename}
                      </span>
                      {isSelected && (
                        <span className="text-xs font-medium text-emerald-700">
                          · Active Timer Sound
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-500 font-mono tabular-nums">
                      {formatBytes(item.sizeBytes)} · {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <AuthMedia
                      kind="sound"
                      url={item.url}
                      alt={`Audio preview for ${item.filename}`}
                      className="h-9 max-w-[240px]"
                    />

                    <button
                      type="button"
                      disabled={isSelected || busyActionId === 'quiz-save'}
                      onClick={() => void onSelectTimerSound(item.url)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 cursor-default'
                          : 'border border-neutral-200 text-neutral-800 hover:bg-neutral-50'
                      }`}
                    >
                      {isSelected ? 'Active Sound' : 'Use for Timer'}
                    </button>

                    {confirmDeleteId === item.id ? (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={async () => {
                          await onDeleteMedia(item.uid, item.filename);
                          setConfirmDeleteId(null);
                        }}
                        className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 cursor-pointer"
                      >
                        {isDeleting ? 'Deleting...' : 'Confirm'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label={`Delete ${item.filename}`}
                        className="p-1.5 rounded-lg border border-neutral-200 text-red-600 hover:bg-red-50 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div className="pt-4 border-t border-neutral-200 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-neutral-900">User Verification Recordings</h2>
            <p className="text-xs text-neutral-500">
              Audio and video recordings captured automatically from user sign-ins.
            </p>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search user recordings..."
              aria-label="Search user recordings"
              className="pl-8 pr-3 py-1.5 w-56 rounded-lg border border-neutral-200 bg-white text-xs text-neutral-900 focus:outline-none focus:ring-2 focus:ring-red-500"
            />
          </div>
        </div>

        {filteredRecordings.length === 0 ? (
          <div className="bg-white border border-neutral-200 rounded-xl p-8 text-center text-xs text-neutral-500">
            No user verification recordings found.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredRecordings.map((item) => {
              const req = requestsByUid.get(item.uid);
              const user = usersByUid.get(item.uid);
              const displayName = req?.name || user?.email || item.uid;
              const displayEmail = req?.email || user?.email || '';
              const isDeleting = busyActionId === `delete:${item.id}`;

              return (
                <article
                  key={item.id}
                  className="bg-white border border-neutral-200 rounded-xl p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-neutral-900 truncate">
                        {displayName}
                      </h3>
                      <p className="text-xs text-neutral-500 truncate">
                        {displayEmail ? `${displayEmail} · ` : ''}
                        <span className="font-mono tabular-nums">{formatBytes(item.sizeBytes)}</span>
                      </p>
                      <p className="text-[11px] text-neutral-400 font-mono tabular-nums">
                        {new Date(item.createdAt).toLocaleString()}
                      </p>
                    </div>

                    {confirmDeleteId === item.id ? (
                      <button
                        type="button"
                        disabled={isDeleting}
                        onClick={async () => {
                          await onDeleteMedia(item.uid, item.filename);
                          setConfirmDeleteId(null);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 cursor-pointer shrink-0"
                      >
                        {isDeleting ? 'Deleting...' : 'Confirm'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(item.id)}
                        aria-label={`Delete recording ${item.filename}`}
                        className="p-1.5 rounded-lg border border-neutral-200 text-red-600 hover:bg-red-50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <AuthMedia
                    kind="recording"
                    url={item.url}
                    alt={`Verification recording for ${displayName}`}
                    className="w-full h-44 rounded-lg bg-neutral-950 object-cover border border-neutral-200"
                  />
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
