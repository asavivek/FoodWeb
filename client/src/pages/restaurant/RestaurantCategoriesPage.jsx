import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Trash2, Edit3 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

export function RestaurantCategoriesPage() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [displayOrder, setDisplayOrder] = useState(0);
  const [editingId, setEditingId] = useState(null);

  const { data: categories = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: ['restaurant-categories'],
    queryFn: async () => {
      const res = await api.get('/menu/categories');
      return res.data.data.categories;
    },
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = { name, description, displayOrder: Number(displayOrder) || 0 };
      return editingId
        ? api.patch(`/menu/categories/${editingId}`, payload)
        : api.post('/menu/categories', payload);
    },
    onSuccess: () => {
      toast.success(editingId ? 'Category updated' : 'Category created');
      setName('');
      setDescription('');
      setDisplayOrder(0);
      setEditingId(null);
      queryClient.invalidateQueries({ queryKey: ['restaurant-categories'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/menu/categories/${id}`),
    onSuccess: () => {
      toast.success('Category deleted');
      queryClient.invalidateQueries({ queryKey: ['restaurant-categories'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  if (isError && error?.response?.status === 404) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Register your restaurant profile first</p>
        <p className="mt-1 text-sm text-stone-500">
          Set up your kitchen profile before creating menu categories.
        </p>
        <Link to="/restaurant/profile" className="btn-primary mt-4 inline-flex">
          Set Up Restaurant Profile
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="card-surface max-w-xl p-6">
        <h2 className="font-display text-lg font-bold text-charcoal">
          {editingId ? 'Edit Menu Category' : 'Add Menu Category'}
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="mt-4 space-y-3"
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Category Name (e.g. Signature Biryanis)"
              className="input-field sm:col-span-2"
              required
            />
            <input
              type="number"
              min="0"
              value={displayOrder}
              onChange={(e) => setDisplayOrder(e.target.value)}
              placeholder="Order"
              title="Display order"
              className="input-field"
            />
          </div>
          <input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Short description (optional)"
            className="input-field"
          />
          <div className="flex gap-2">
            <button type="submit" disabled={saveMutation.isPending} className="btn-primary">
              <Plus className="h-4 w-4" />
              {editingId ? 'Update Category' : 'Create Category'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={() => {
                  setEditingId(null);
                  setName('');
                  setDescription('');
                  setDisplayOrder(0);
                }}
                className="btn-secondary"
              >
                Cancel
              </button>
            )}
          </div>
        </form>
      </div>

      <div className="card-surface overflow-hidden">
        <div className="border-b border-stone-100 px-6 py-4">
          <h3 className="font-display text-base font-bold text-charcoal">Your Categories</h3>
        </div>
        {isLoading ? (
          <div className="p-6 text-sm text-stone-500">Loading categories...</div>
        ) : isError ? (
          <div className="p-6 text-sm text-danger">
            Unable to load categories.{' '}
            <button type="button" onClick={() => refetch()} className="font-bold underline">
              Retry
            </button>
          </div>
        ) : categories.length === 0 ? (
          <div className="p-6 text-sm text-stone-500">No categories created yet.</div>
        ) : (
          <div className="divide-y divide-stone-100">
            {categories.map((cat) => (
              <div key={cat._id} className="flex items-center justify-between px-6 py-4">
                <div>
                  <p className="font-semibold text-charcoal">{cat.name}</p>
                  {cat.description && <p className="text-xs text-stone-500">{cat.description}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={`Edit ${cat.name}`}
                    onClick={() => {
                      setEditingId(cat._id);
                      setName(cat.name);
                      setDescription(cat.description || '');
                      setDisplayOrder(cat.displayOrder || 0);
                    }}
                    className="rounded-lg p-2 text-stone-500 hover:bg-cream hover:text-primary"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${cat.name}`}
                    disabled={deleteMutation.isPending}
                    onClick={() => deleteMutation.mutate(cat._id)}
                    className="rounded-lg p-2 text-stone-500 hover:bg-red-50 hover:text-danger disabled:opacity-40"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
