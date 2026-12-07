import { useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { UploadCloud, Loader2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

export function ImageUploader({ label = 'Image', value, onChange, folder = 'foodweb/uploads' }) {
  const inputRef = useRef(null);
  const [uploading, setUploading] = useState(false);

  const handleFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('image', file);
    formData.append('folder', folder);
    if (value?.publicId) {
      formData.append('replacePublicId', value.publicId);
    }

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
          'Image upload failed. Configure Cloudinary credentials or paste an image URL.'
        )
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-semibold uppercase tracking-wide text-stone-600">
        {label}
      </label>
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
            onChange={(e) => onChange({ url: e.target.value, publicId: value?.publicId || '' })}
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
          disabled={uploading}
          className="btn-secondary shrink-0 px-3 py-2.5"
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
