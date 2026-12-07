import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { Plus, Trash2, Edit3, Power } from 'lucide-react';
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

  const { data: categories = [] } = useQuery({
    queryKey: ['restaurant-categories'],
    queryFn: async () => {
      const res = await api.get('/menu/categories');
      return res.data.data.categories;
    },
  });

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['restaurant-menu-items'],
    queryFn: async () => {
      const res = await api.get('/menu/my-items');
      return res.data.data.items;
    },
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
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['restaurant-menu-items'] });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/menu/${id}`),
    onSuccess: () => {
      toast.success('Dish removed');
      queryClient.invalidateQueries({ queryKey: ['restaurant-menu-items'] });
    },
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

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-display text-xl font-bold text-charcoal">Menu Management</h2>
          <p className="text-sm text-stone-500">Add dishes, portion sizes, add-ons, and availability</p>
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
                <div className="flex gap-2">
                  <input
                    value={grp.groupName}
                    onChange={(e) => {
                      const next = [...form.customizations];
                      next[gIdx].groupName = e.target.value;
                      setForm({ ...form, customizations: next });
                    }}
                    placeholder="Group Name (e.g. Portion)"
                    className="input-field py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...form.customizations];
                      next[gIdx].options.push({ name: '', priceDelta: 0 });
                      setForm({ ...form, customizations: next });
                    }}
                    className="btn-secondary py-1 text-xs shrink-0"
                  >
                    + Option
                  </button>
                </div>
                {grp.options.map((opt, oIdx) => (
                  <div key={oIdx} className="flex gap-2">
                    <input
                      value={opt.name}
                      onChange={(e) => {
                        const next = [...form.customizations];
                        next[gIdx].options[oIdx].name = e.target.value;
                        setForm({ ...form, customizations: next });
                      }}
                      placeholder="Option (e.g. Large)"
                      className="input-field py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      min="0"
                      value={opt.priceDelta}
                      onChange={(e) => {
                        const next = [...form.customizations];
                        next[gIdx].options[oIdx].priceDelta = Number(e.target.value);
                        setForm({ ...form, customizations: next });
                      }}
                      placeholder="+₹"
                      className="input-field w-28 py-1.5 text-xs"
                    />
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
              <div key={idx} className="flex gap-2">
                <input
                  value={a.name}
                  onChange={(e) => {
                    const next = [...form.addOns];
                    next[idx].name = e.target.value;
                    setForm({ ...form, addOns: next });
                  }}
                  placeholder="Add-on name"
                  className="input-field py-1.5 text-xs"
                />
                <input
                  type="number"
                  min="0"
                  value={a.price}
                  onChange={(e) => {
                    const next = [...form.addOns];
                    next[idx].price = Number(e.target.value);
                    setForm({ ...form, addOns: next });
                  }}
                  placeholder="Price ₹"
                  className="input-field w-28 py-1.5 text-xs"
                />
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
      ) : items.length === 0 ? (
        <div className="card-surface p-8 text-center text-sm text-stone-500">
          No menu items yet. Create a category first, then add dishes!
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {items.map((item) => (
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
