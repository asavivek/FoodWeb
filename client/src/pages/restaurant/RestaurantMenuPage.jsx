import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Trash2, Edit3, Power, X, Search } from 'lucide-react';
import { api, getApiErrorMessage } from '../../services/api';
import { ImageUploader } from '../../components/common/ImageUploader';

const EMPTY_ITEM = {
  categoryId: '',
  name: '',
  description: '',
  price: '',
  foodType: 'VEG',
  preparationTime: 15,
  isBestseller: false,
  image: { url: '', publicId: '' },
  customizations: [],
  addOns: [],
};

export function RestaurantMenuPage() {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_ITEM);
  const [editingId, setEditingId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const { data: categories = [] } = useQuery({
    queryKey: ['restaurant-categories'],
    queryFn: async () => {
      const res = await api.get('/menu/categories');
      return res.data.data.categories;
    },
    retry: false,
  });

  const {
    data: items = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['restaurant-menu-items'],
    queryFn: async () => {
      const res = await api.get('/menu/my-items');
      return res.data.data.items;
    },
    retry: false,
  });

  const saveMutation = useMutation({
    mutationFn: () => {
      const payload = {
        ...form,
        price: Number(form.price),
        preparationTime: Number(form.preparationTime),
      };
      return editingId ? api.patch(`/menu/${editingId}`, payload) : api.post('/menu', payload);
    },
    onSuccess: () => {
      toast.success(editingId ? 'Menu item updated' : 'Menu item added');
      setForm(EMPTY_ITEM);
      setEditingId(null);
      setShowForm(false);
      queryClient.invalidateQueries({ queryKey: ['restaurant-menu-items'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, availability }) => api.patch(`/menu/${id}/availability`, { availability }),
    onSuccess: (res) => {
      toast.success(res.data?.message || 'Availability updated');
      queryClient.invalidateQueries({ queryKey: ['restaurant-menu-items'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/menu/${id}`),
    onSuccess: () => {
      toast.success('Dish removed');
      queryClient.invalidateQueries({ queryKey: ['restaurant-menu-items'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err)),
  });

  const addCustomizationGroup = () => {
    setForm((prev) => ({
      ...prev,
      customizations: [
        ...prev.customizations,
        { groupName: 'Portion Size', required: true, maxSelections: 1, options: [{ name: 'Regular', priceDelta: 0 }] },
      ],
    }));
  };

  const addAddOn = () => {
    setForm((prev) => ({
      ...prev,
      addOns: [...prev.addOns, { name: '', price: 30, isVeg: true }],
    }));
  };

  const filteredItems = items.filter((item) => {
    if (categoryFilter && (item.categoryId?._id || item.categoryId) !== categoryFilter) return false;
    if (searchTerm && !item.name.toLowerCase().includes(searchTerm.toLowerCase())) return false;
    return true;
  });

  if (isError && error?.response?.status === 404) {
    return (
      <div className="card-surface p-8 text-center">
        <p className="font-semibold text-charcoal">Complete your restaurant profile first</p>
        <p className="mt-1 text-sm text-stone-500">
          Set up your kitchen profile before adding dishes.
        </p>
        <Link to="/restaurant/profile" className="btn-primary mt-4 inline-flex">
          Set Up Restaurant Profile
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">Menu Management</h2>
          <p className="text-sm text-stone-500">
            {items.filter((i) => i.availability).length} available •{' '}
            {items.filter((i) => !i.availability).length} sold out
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingId(null);
            setForm({ ...EMPTY_ITEM, categoryId: categories[0]?._id || '' });
            setShowForm((v) => !v);
          }}
          className="btn-primary"
        >
          <Plus className="h-4 w-4" />
          Add Menu Item
        </button>
      </div>

      {!showForm && items.length > 0 && (
        <div className="flex flex-wrap gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400" />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search dishes..."
              className="input-field pl-9 py-2"
            />
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-semibold"
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}

      {showForm && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveMutation.mutate();
          }}
          className="card-surface space-y-4 p-6"
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Category *
              </label>
              <select
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                className="input-field"
                required
              >
                <option value="">Select Category</option>
                {categories.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Dish Name *
              </label>
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="input-field"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Price (₹) *
              </label>
              <input
                type="number"
                min="1"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                className="input-field"
                required
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Food Type
              </label>
              <select
                value={form.foodType}
                onChange={(e) => setForm({ ...form, foodType: e.target.value })}
                className="input-field"
              >
                <option value="VEG">Vegetarian</option>
                <option value="NON_VEG">Non-Vegetarian</option>
                <option value="VEGAN">Vegan</option>
                <option value="EGG">Contains Egg</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Prep Time (mins)
              </label>
              <input
                type="number"
                min="1"
                value={form.preparationTime}
                onChange={(e) => setForm({ ...form, preparationTime: e.target.value })}
                className="input-field"
              />
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  checked={form.isBestseller}
                  onChange={(e) => setForm({ ...form, isBestseller: e.target.checked })}
                />
                Mark as Bestseller
              </label>
            </div>
          </div>

          <ImageUploader
            label="Dish Photograph"
            value={form.image}
            onChange={(image) => setForm({ ...form, image })}
            folder="foodweb/menu"
          />

          <textarea
            rows={2}
            placeholder="Dish description..."
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="input-field"
          />

          {/* Customization Groups */}
          <div className="rounded-xl border border-stone-200 bg-canvas p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-stone-600">
                Portion Sizes / Customizations
              </span>
              <button type="button" onClick={addCustomizationGroup} className="text-xs font-bold text-primary hover:underline">
                + Add Group
              </button>
            </div>
            {form.customizations.map((grp, gIdx) => (
              <div key={gIdx} className="rounded-xl border border-stone-200 bg-white p-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={grp.groupName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setForm((prev) => ({
                        ...prev,
                        customizations: prev.customizations.map((g, i) =>
                          i === gIdx ? { ...g, groupName: val } : g
                        ),
                      }));
                    }}
                    placeholder="Group Name (e.g. Portion)"
                    className="input-field min-w-[140px] flex-1 py-1.5 text-xs"
                    required
                  />
                  <label className="flex items-center gap-1 text-xs font-medium text-stone-600">
                    <input
                      type="checkbox"
                      checked={Boolean(grp.required)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setForm((prev) => ({
                          ...prev,
                          customizations: prev.customizations.map((g, i) =>
                            i === gIdx ? { ...g, required: checked } : g
                          ),
                        }));
                      }}
                    />
                    Required
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setForm((prev) => ({
                        ...prev,
                        customizations: prev.customizations.map((g, i) =>
                          i === gIdx
                            ? { ...g, options: [...g.options, { name: '', priceDelta: 0 }] }
                            : g
                        ),
                      }));
                    }}
                    className="btn-secondary py-1 text-xs shrink-0"
                  >
                    + Option
                  </button>
                  <button
                    type="button"
                    aria-label="Remove customization group"
                    onClick={() => {
                      setForm((prev) => ({
                        ...prev,
                        customizations: prev.customizations.filter((_, i) => i !== gIdx),
                      }));
                    }}
                    className="rounded-lg p-1 text-stone-400 hover:text-danger"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {grp.options.map((opt, oIdx) => (
                  <div key={oIdx} className="flex items-center gap-2">
                    <input
                      value={opt.name}
                      onChange={(e) => {
                        const val = e.target.value;
                        setForm((prev) => ({
                          ...prev,
                          customizations: prev.customizations.map((g, i) =>
                            i === gIdx
                              ? {
                                  ...g,
                                  options: g.options.map((o, j) =>
                                    j === oIdx ? { ...o, name: val } : o
                                  ),
                                }
                              : g
                          ),
                        }));
                      }}
                      placeholder="Option (e.g. Large)"
                      className="input-field py-1.5 text-xs"
                      required
                    />
                    <input
                      type="number"
                      min="0"
                      value={opt.priceDelta}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setForm((prev) => ({
                          ...prev,
                          customizations: prev.customizations.map((g, i) =>
                            i === gIdx
                              ? {
                                  ...g,
                                  options: g.options.map((o, j) =>
                                    j === oIdx ? { ...o, priceDelta: val } : o
                                  ),
                                }
                              : g
                          ),
                        }));
                      }}
                      placeholder="+₹"
                      className="input-field w-28 py-1.5 text-xs"
                    />
                    {grp.options.length > 1 && (
                      <button
                        type="button"
                        aria-label="Remove option"
                        onClick={() => {
                          setForm((prev) => ({
                            ...prev,
                            customizations: prev.customizations.map((g, i) =>
                              i === gIdx
                                ? { ...g, options: g.options.filter((_, j) => j !== oIdx) }
                                : g
                            ),
                          }));
                        }}
                        className="rounded-lg p-1 text-stone-400 hover:text-danger"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </div>

          {/* Add-ons */}
          <div className="rounded-xl border border-stone-200 bg-canvas p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold uppercase text-stone-600">Toppings & Add-ons</span>
              <button type="button" onClick={addAddOn} className="text-xs font-bold text-primary hover:underline">
                + Add Topping
              </button>
            </div>
            {form.addOns.map((a, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  value={a.name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setForm((prev) => ({
                      ...prev,
                      addOns: prev.addOns.map((item, i) => (i === idx ? { ...item, name: val } : item)),
                    }));
                  }}
                  placeholder="Add-on name"
                  className="input-field py-1.5 text-xs"
                  required
                />
                <input
                  type="number"
                  min="0"
                  value={a.price}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    setForm((prev) => ({
                      ...prev,
                      addOns: prev.addOns.map((item, i) => (i === idx ? { ...item, price: val } : item)),
                    }));
                  }}
                  placeholder="Price ₹"
                  className="input-field w-28 py-1.5 text-xs"
                />
                <button
                  type="button"
                  aria-label="Remove add-on"
                  onClick={() => {
                    setForm((prev) => ({
                      ...prev,
                      addOns: prev.addOns.filter((_, i) => i !== idx),
                    }));
                  }}
                  className="rounded-lg p-1 text-stone-400 hover:text-danger"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <button type="submit" disabled={saveMutation.isPending} className="btn-primary">
              {editingId ? 'Update Dish' : 'Save Dish'}
            </button>
            <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Items List */}
      {isLoading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-stone-200" />
      ) : isError ? (
        <div className="card-surface p-8 text-center">
          <p className="font-semibold text-charcoal">Unable to load menu items.</p>
          <button type="button" onClick={() => refetch()} className="btn-primary mt-4">
            Retry
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          {items.length === 0
            ? 'No menu items yet. Create a category first, then add dishes!'
            : 'No dishes match your search/category filter.'}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {filteredItems.map((item) => (
            <div key={item._id} className="card-surface flex items-center justify-between gap-4 p-4">
              <div className="flex items-center gap-3.5">
                <img
                  src={item.image?.url || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=200&q=80'}
                  alt={item.name}
                  className="h-16 w-16 rounded-xl object-cover"
                />
                <div>
                  <span className="text-[10px] font-bold uppercase text-primary">
                    {item.categoryId?.name} • {item.foodType}
                  </span>
                  <h3 className="font-display text-base font-bold text-charcoal">{item.name}</h3>
                  <p className="text-sm font-bold text-charcoal">₹{item.price}</p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  title="Toggle availability"
                  onClick={() =>
                    toggleMutation.mutate({ id: item._id, availability: !item.availability })
                  }
                  className={`rounded-xl border p-2 text-xs font-bold ${
                    item.availability
                      ? 'border-success/30 bg-green-50 text-success'
                      : 'border-stone-200 bg-stone-100 text-stone-400'
                  }`}
                >
                  <Power className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(item._id);
                    setForm({
                      categoryId: item.categoryId?._id || item.categoryId,
                      name: item.name,
                      description: item.description || '',
                      price: item.price,
                      foodType: item.foodType,
                      preparationTime: item.preparationTime || 15,
                      isBestseller: Boolean(item.isBestseller),
                      image: item.image || { url: '', publicId: '' },
                      customizations: item.customizations || [],
                      addOns: item.addOns || [],
                    });
                    setShowForm(true);
                  }}
                  className="rounded-xl p-2 text-stone-500 hover:bg-cream hover:text-primary"
                >
                  <Edit3 className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => deleteMutation.mutate(item._id)}
                  className="rounded-xl p-2 text-stone-500 hover:bg-red-50 hover:text-danger"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
