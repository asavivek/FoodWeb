import { useState } from 'react';
import toast from 'react-hot-toast';
import { api, getApiErrorMessage } from '../../services/api';
import { useAuthStore } from '../../store/authStore';
import { ImageUploader } from '../../components/common/ImageUploader';

export function ProfilePage() {
  const { user, refreshMe } = useAuthStore();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [profileImage, setProfileImage] = useState(user?.profileImage || { url: '', publicId: '' });
  const [saving, setSaving] = useState(false);

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.patch('/users/profile', { name, phone, profileImage });
      await refreshMe();
      toast.success('Profile updated!');
    } catch (err) {
      toast.error(getApiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="card-surface p-6">
      <h2 className="font-display text-xl font-bold text-charcoal">Personal Profile</h2>
      <p className="mt-1 text-sm text-stone-500">Keep your contact details and avatar up to date</p>

      <form onSubmit={handleSave} className="mt-6 max-w-lg space-y-4">
        <ImageUploader
          label="Profile Photo"
          value={profileImage}
          onChange={setProfileImage}
          folder="foodweb/avatars"
        />

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Full Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} className="input-field" required />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Email</label>
          <input value={user?.email || ''} disabled className="input-field bg-stone-100 text-stone-500" />
        </div>

        <div>
          <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">Phone</label>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} className="input-field" required />
        </div>

        <button type="submit" disabled={saving} className="btn-primary">
          {saving ? 'Saving...' : 'Save Changes'}
        </button>
      </form>
    </div>
  );
}
