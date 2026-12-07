import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { MapPin, Plus, Trash2, CheckCircle2 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

const EMPTY_FORM = {
  label: 'Home',
  recipientName: '',
  phone: '',
  addressLine: '',
  landmark: '',
  city: '',
  state: '',
  postalCode: '',
  isDefault: false,
};

export function AddressesPage() {
  const queryClient = useQueryClient();
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);

  const { data: addresses = [], isLoading } = useQuery({
    queryKey: ['addresses'],
    queryFn: async () => {
      const res = await api.get('/users/addresses');
      return res.data.data.addresses;
    },
  });

  const createMutation = useMutation({
    mutationFn: (payload) => api.post('/users/addresses', payload),
    onSuccess: () => {
      toast.success('Address saved!');
      setForm(EMPTY_FORM);
      setShowForm(false);
      queryClient.invalidateQueries({ queryKey: ['addresses'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const setDefaultMutation = useMutation({
    mutationFn: (id) => api.patch(`/users/addresses/${id}`, { isDefault: true }),
    onSuccess: () => {
      toast.success('Default address updated');
      queryClient.invalidateQueries({ queryKey: ['addresses'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/users/addresses/${id}`),
    onSuccess: () => {
      toast.success('Address removed');
      queryClient.invalidateQueries({ queryKey: ['addresses'] });
    },
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    createMutation.mutate(form);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">Delivery Addresses</h2>
          <p className="text-sm text-stone-500">Save multiple addresses and choose your default</p>
        </div>
        <button type="button" onClick={() => setShowForm((v) => !v)} className="btn-primary">
          <Plus className="h-4 w-4" />
          Add Address
        </button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="card-surface space-y-4 p-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <select
              value={form.label}
              onChange={(e) => setForm({ ...form, label: e.target.value })}
              className="input-field"
            >
              <option value="Home">Home</option>
              <option value="Work">Work</option>
              <option value="Other">Other</option>
            </select>
            <input
              placeholder="Recipient Name *"
              value={form.recipientName}
              onChange={(e) => setForm({ ...form, recipientName: e.target.value })}
              className="input-field"
              required
            />
            <input
              placeholder="Phone Number *"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="input-field"
              required
            />
          </div>
          <input
            placeholder="Street / Flat / Building *"
            value={form.addressLine}
            onChange={(e) => setForm({ ...form, addressLine: e.target.value })}
            className="input-field"
            required
          />
          <div className="grid gap-4 sm:grid-cols-4">
            <input
              placeholder="Landmark"
              value={form.landmark}
              onChange={(e) => setForm({ ...form, landmark: e.target.value })}
              className="input-field"
            />
            <input
              placeholder="City *"
              value={form.city}
              onChange={(e) => setForm({ ...form, city: e.target.value })}
              className="input-field"
              required
            />
            <input
              placeholder="State *"
              value={form.state}
              onChange={(e) => setForm({ ...form, state: e.target.value })}
              className="input-field"
              required
            />
            <input
              placeholder="Postal Code *"
              value={form.postalCode}
              onChange={(e) => setForm({ ...form, postalCode: e.target.value })}
              className="input-field"
              required
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-stone-600">
            <input
              type="checkbox"
              checked={form.isDefault}
              onChange={(e) => setForm({ ...form, isDefault: e.target.checked })}
            />
            Set as default delivery address
          </label>
          <div className="flex gap-2">
            <button type="submit" disabled={createMutation.isPending} className="btn-primary">
              Save Address
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">
              Cancel
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div className="h-32 animate-pulse rounded-2xl bg-stone-200" />
      ) : addresses.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No saved addresses yet. Add one for faster checkout.
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {addresses.map((addr) => (
            <div
              key={addr._id}
              className={`card-surface flex flex-col justify-between p-5 ${
                addr.isDefault ? 'border-primary ring-1 ring-primary/20' : ''
              }`}
            >
              <div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase text-primary">
                    <MapPin className="h-3.5 w-3.5" />
                    {addr.label}
                  </span>
                  {addr.isDefault && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-2.5 py-0.5 text-[11px] font-bold text-success">
                      <CheckCircle2 className="h-3 w-3" />
                      Default
                    </span>
                  )}
                </div>
                <p className="mt-2 font-semibold text-charcoal">
                  {addr.recipientName} • {addr.phone}
                </p>
                <p className="mt-1 text-sm text-stone-600">
                  {addr.addressLine}
                  {addr.landmark ? `, ${addr.landmark}` : ''}
                </p>
                <p className="text-sm text-stone-500">
                  {addr.city}, {addr.state} - {addr.postalCode}
                </p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-stone-100 pt-3">
                {!addr.isDefault ? (
                  <button
                    type="button"
                    onClick={() => setDefaultMutation.mutate(addr._id)}
                    className="text-xs font-semibold text-primary hover:underline"
                  >
                    Set as Default
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(addr._id)}
                  className="text-xs font-semibold text-danger hover:underline inline-flex items-center gap-1"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
