import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { UploadCloud, Loader2, X, RefreshCw } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024;

export function ImageUploader({ label = 'Image', value, onChange, folder = 'foodweb/avatars' }) {
  const inputRef = useRef(null);
  const sessionUploadedIdsRef = useRef(new Set());
  const [uploading, setUploading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [progress, setProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [cleanupFailedPublicId, setCleanupFailedPublicId] = useState('');

  const {
    data: uploadStatus,
    isLoading: statusLoading,
    isError: statusError,
    refetch: refetchStatus,
  } = useQuery({
    queryKey: ['upload-status'],
    queryFn: async () => {
      const res = await api.get('/uploads/status');
      return res.data?.data;
    },
    staleTime: 60000,
    retry: false,
  });

  const cloudinaryReady = uploadStatus?.cloudinaryConfigured === true;
  const hasValue = Boolean(value?.url || value?.publicId);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || uploading) return;

    setUploadError('');

    if (!ALLOWED_TYPES.includes(file.type)) {
      const msg = 'Only JPEG, PNG, and WebP images are supported.';
      setUploadError(msg);
      toast.error(msg);
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      const msg = 'Image must be 5 MB or smaller.';
      setUploadError(msg);
      toast.error(msg);
      return;
    }

    const formData = new FormData();
    formData.append('image', file);
    formData.append('folder', folder);

    setUploading(true);
    setProgress(0);
    try {
      const res = await api.post('/uploads/image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (progressEvent) => {
          if (progressEvent.total) {
            const pct = Math.min(99, Math.round((progressEvent.loaded * 100) / progressEvent.total));
            setProgress(pct);
          }
        },
      });
      const uploaded = res.data.data;
      const previousPublicId = value?.publicId ? String(value.publicId).trim() : '';
      if (
        previousPublicId &&
        previousPublicId !== uploaded?.publicId &&
        sessionUploadedIdsRef.current.has(previousPublicId)
      ) {
        sessionUploadedIdsRef.current.delete(previousPublicId);
        deleteRemoteAsset(previousPublicId);
      }
      if (uploaded?.publicId) {
        sessionUploadedIdsRef.current.add(uploaded.publicId);
      }
      setProgress(100);
      setCleanupFailedPublicId('');
      onChange(uploaded);
      toast.success('Image uploaded!');
    } catch (err) {
      const msg = getApiErrorMessage(
        err,
        'Image upload failed. Please retry or provide an HTTPS image URL.'
      );
      setUploadError(msg);
      toast.error(msg);
    } finally {
      setUploading(false);
    }
  };

  const deleteRemoteAsset = async (targetPublicId) => {
    if (!targetPublicId || typeof api.delete !== 'function') return true;
    try {
      await api.delete('/uploads/image', {
        params: { publicId: targetPublicId },
        data: { publicId: targetPublicId },
      });
      setCleanupFailedPublicId('');
      return true;
    } catch (err) {
      const status = err?.response?.status;
      // 404 (untracked/legacy) or 409 (attached to saved entity) will be handled on parent Save
      if (status === 404 || status === 409) {
        setCleanupFailedPublicId('');
        return true;
      }
      setCleanupFailedPublicId(targetPublicId);
      return false;
    }
  };

  const handleClear = async () => {
    const targetPublicId = value?.publicId ? String(value.publicId).trim() : '';
    setUploadError('');
    setProgress(0);
    onChange({ url: '', publicId: '' });

    if (targetPublicId) {
      sessionUploadedIdsRef.current.delete(targetPublicId);
      setClearing(true);
      await deleteRemoteAsset(targetPublicId);
      setClearing(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600">
          {label}
        </label>
        {statusLoading ? (
          <span className="text-[11px] font-medium text-stone-400">Checking upload service...</span>
        ) : statusError ? (
          <button
            type="button"
            onClick={() => refetchStatus()}
            className="inline-flex items-center gap-1 text-[11px] font-semibold text-primary hover:underline"
          >
            <RefreshCw className="h-3 w-3" /> Retry upload check
          </button>
        ) : (
          !cloudinaryReady && (
            <span className="text-[11px] font-medium text-amber-700">
              Cloudinary unconfigured — paste HTTPS image URL
            </span>
          )
        )}
      </div>
      <div className="flex items-center gap-2.5">
        {value?.url && (
          <img
            src={value.url}
            alt={label}
            className="h-14 w-14 shrink-0 rounded-xl border border-stone-200 object-cover"
          />
        )}
        <div className="flex-1 space-y-2">
          <input
            type="url"
            value={value?.url || ''}
            onChange={(e) => {
              setUploadError('');
              onChange({ url: e.target.value, publicId: '' });
            }}
            placeholder={
              value?.isPrivate || value?.publicId
                ? 'Private asset stored securely'
                : 'https://... or upload via Cloudinary'
            }
            className="input-field"
          />
        </div>
        {hasValue && !uploading && (
          <button
            type="button"
            onClick={handleClear}
            disabled={clearing}
            aria-label={`Clear ${label}`}
            title="Clear image"
            className="btn-secondary shrink-0 px-2.5 py-2.5 text-stone-500 hover:text-danger disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={handleFileChange}
          className="hidden"
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={uploading || statusLoading || !cloudinaryReady}
          title={
            cloudinaryReady
              ? 'Upload image via Cloudinary'
              : 'Cloudinary credentials not configured'
          }
          className="btn-secondary shrink-0 px-3 py-2.5 disabled:cursor-not-allowed disabled:opacity-55"
        >
          {uploading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <UploadCloud className="h-4 w-4 text-primary" />
          )}
          <span className="hidden sm:inline">
            {uploading ? `${progress}%` : 'Upload'}
          </span>
        </button>
      </div>

      {uploading && (
        <div className="space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-stone-200">
            <div
              className="h-full bg-primary transition-all duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-[11px] font-medium text-stone-500">Uploading... {progress}%</p>
        </div>
      )}

      {uploadError && !uploading && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-red-50 px-3 py-1.5 text-[11px] text-danger">
          <span>{uploadError}</span>
          {cloudinaryReady && (
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              className="font-bold underline shrink-0"
            >
              Retry Upload
            </button>
          )}
        </div>
      )}
      {cleanupFailedPublicId && !clearing && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
          <span>Remote image cleanup failed and is pending retry.</span>
          <button
            type="button"
            onClick={async () => {
              setClearing(true);
              await deleteRemoteAsset(cleanupFailedPublicId);
              setClearing(false);
            }}
            className="font-bold underline shrink-0"
          >
            Retry Delete
          </button>
        </div>
      )}
    </div>
  );
}
