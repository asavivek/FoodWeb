import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Trash2, Edit3 } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';

export function RestaurantCategoriesPage() {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [editingId, setEditingId] = useState(null);

  const { data: categories = [], isLoading } = useQuery({
    queryKey: ['restaurant-categories'],
    queryFn: async () => {
      const res = await api.get('/menu/categories');
      return res.data.data.categories;
    },
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      editingId
        ? api.patch(`/menu/categories/${editingId}`, { name, description })
        : api.post('/menu/categories', { name, description }),
    onSuccess: () => {
      toast.success(editingId ? 'Category updated' : 'Category created');
      setName('');
      setDescription('');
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
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Category Name (e.g. Signature Biryanis)"
            className="input-field"
            required
          />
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
                    onClick={() => {
                      setEditingId(cat._id);
                      setName(cat.name);
                      setDescription(cat.description || '');
                    }}
                    className="rounded-lg p-2 text-stone-500 hover:bg-cream hover:text-primary"
                  >
                    <Edit3 className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteMutation.mutate(cat._id)}
                    className="rounded-lg p-2 text-stone-500 hover:bg-red-50 hover:text-danger"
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
