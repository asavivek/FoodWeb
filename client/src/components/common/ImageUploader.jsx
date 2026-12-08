import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { UploadCloud, Loader2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE_BYTES = 5 * 1024 * 1024;

export function ImageUploader({ label = 'Image', value, onChange, folder = 'foodweb/uploads' }) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const { data: uploadStatus } = useQuery({
    queryKey: ['upload-status'],
    queryFn: async () => {
      const res = await api.get('/uploads/status');
      return res.data?.data;
    },
    staleTime: 60000,
    retry: false,
  });

  const cloudinaryReady = uploadStatus?.cloudinaryConfigured !== false;

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error('Only JPEG, PNG, and WebP images are supported.');
      return;
    }
    if (file.size > MAX_SIZE_BYTES) {
      toast.error('Image must be 5 MB or smaller.');
      return;
    }

    const formData = new FormData();
    formData.append('image', file);
    formData.append('folder', folder);

    setUploading(true);
    try {
      const res = await api.post('/uploads/image', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      onChange(res.data.data);
      toast.success('Image uploaded!');
    } catch (err) {
      toast.error(
        getApiErrorMessage(
          err,
          'Image upload failed. Configure Cloudinary credentials or paste an HTTPS image URL.'
        )
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600">
          {label}
        </label>
        {uploadStatus && !cloudinaryReady && (
          <span className="text-[11px] font-medium text-amber-700">
            Cloudinary unconfigured — paste HTTPS image URL
          </span>
        )}
      </div>
      <div className="flex items-center gap-3">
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
            onChange={(e) => onChange({ url: e.target.value, publicId: '' })}
            placeholder="https://... or upload via Cloudinary"
            className="input-field"
          />
        </div>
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
          disabled={uploading || !cloudinaryReady}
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
          <span className="hidden sm:inline">{uploading ? 'Uploading' : 'Upload'}</span>
        </button>
      </div>
    </div>
  );
}
