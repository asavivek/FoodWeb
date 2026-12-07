import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { motion } from 'framer-motion';
import toast from 'react-hot-toast';
import { User, Store, Bike, ArrowRight } from 'lucide-react';
import { ROLE_HOME_ROUTES, useAuthStore } from '../../store/authStore';
import { getApiErrorMessage } from '../../services/api';
import { Logo } from '../../components/common/Logo';

const registerSchema = z.object({
  name: z.string().min(2, 'Full name is required'),
  email: z.string().email('Enter a valid email address'),
  phone: z.string().min(10, 'Enter a valid 10+ digit phone number'),
  password: z
    .string()
    .min(8, 'Minimum 8 characters')
    .regex(/[A-Z]/, 'Include an uppercase letter')
    .regex(/[a-z]/, 'Include a lowercase letter')
    .regex(/[0-9]/, 'Include a number'),
  role: z.enum(['CUSTOMER', 'RESTAURANT', 'DELIVERY']),
  restaurantName: z.string().optional(),
  cuisineTypes: z.string().optional(),
  addressLine: z.string().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  postalCode: z.string().optional(),
  vehicleType: z.enum(['BIKE', 'SCOOTER', 'BICYCLE', 'CAR']).optional(),
  vehicleNumber: z.string().optional(),
  licenseNumber: z.string().optional(),
});

const ROLE_OPTIONS = [
  { id: 'CUSTOMER', label: 'Customer', desc: 'Order food', icon: User },
  { id: 'RESTAURANT', label: 'Restaurant', desc: 'Sell food', icon: Store },
  { id: 'DELIVERY', label: 'Delivery', desc: 'Deliver orders', icon: Bike },
];

export function RegisterPage() {
  const [searchParams] = useSearchParams();
  const initialRole = ['CUSTOMER', 'RESTAURANT', 'DELIVERY'].includes(searchParams.get('role'))
    ? searchParams.get('role')
    : 'CUSTOMER';

  const { register: registerUser } = useAuthStore();
  const navigate = useNavigate();
  const [selectedRole, setSelectedRole] = useState(initialRole);

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      role: initialRole,
      vehicleType: 'SCOOTER',
    },
  });

  const handleRoleSwitch = (roleId) => {
    setSelectedRole(roleId);
    setValue('role', roleId);
  };

  const onSubmit = async (values) => {
    try {
      const payload = {
        name: values.name,
        email: values.email,
        phone: values.phone,
        password: values.password,
        role: values.role,
      };

      if (values.role === 'RESTAURANT') {
        if (!values.restaurantName || !values.addressLine || !values.city || !values.state || !values.postalCode) {
          toast.error('Please fill all required restaurant details and business address.');
          return;
        }
        payload.restaurantDetails = {
          restaurantName: values.restaurantName,
          cuisineTypes: (values.cuisineTypes || '')
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          address: {
            addressLine: values.addressLine,
            city: values.city,
            state: values.state,
            postalCode: values.postalCode,
          },
        };
      }

      if (values.role === 'DELIVERY') {
        payload.deliveryDetails = {
          vehicleType: values.vehicleType || 'SCOOTER',
          vehicleNumber: values.vehicleNumber || '',
          licenseNumber: values.licenseNumber || '',
        };
      }

      const data = await registerUser(payload);
      toast.success('Account created successfully!');
      navigate(ROLE_HOME_ROUTES[data.user.role] || '/', { replace: true });
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Registration failed'));
    }
  };

  return (
    <div className="flex min-h-[calc(100vh-4rem)] items-center justify-center bg-gradient-to-br from-cream via-canvas to-white px-4 py-12">
      <motion.div
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3 }}
        className="card-surface w-full max-w-xl p-8"
      >
        <div className="mb-6 flex flex-col items-center text-center">
          <Logo to="/" />
          <h1 className="mt-4 font-display text-2xl font-bold text-charcoal">
            Create your FoodWeb account
          </h1>
          <p className="mt-1 text-sm text-stone-500">
            Choose your account type to get started
          </p>
        </div>

        <div className="mb-6 grid grid-cols-3 gap-3">
          {ROLE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = selectedRole === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleRoleSwitch(opt.id)}
                className={`flex flex-col items-center rounded-2xl border p-3 text-center transition-all ${
                  active
                    ? 'border-primary bg-cream text-primary shadow-sm'
                    : 'border-stone-200 bg-white text-stone-600 hover:border-stone-300'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="mt-1.5 text-xs font-bold">{opt.label}</span>
                <span className="text-[11px] opacity-75">{opt.desc}</span>
              </button>
            );
          })}
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Full Name
              </label>
              <input {...register('name')} placeholder="Aarav Sharma" className="input-field" />
              {errors.name && <p className="mt-1 text-xs text-danger">{errors.name.message}</p>}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Phone Number
              </label>
              <input {...register('phone')} placeholder="+91 9876543210" className="input-field" />
              {errors.phone && <p className="mt-1 text-xs text-danger">{errors.phone.message}</p>}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Email Address
              </label>
              <input type="email" {...register('email')} placeholder="you@example.com" className="input-field" />
              {errors.email && <p className="mt-1 text-xs text-danger">{errors.email.message}</p>}
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-stone-600">
                Password
              </label>
              <input type="password" {...register('password')} placeholder="Min 8 chars, A-Z, 0-9" className="input-field" />
              {errors.password && <p className="mt-1 text-xs text-danger">{errors.password.message}</p>}
            </div>
          </div>

          {selectedRole === 'RESTAURANT' && (
            <div className="space-y-3 rounded-2xl border border-primary/20 bg-cream/50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-primary">
                Restaurant Details (Requires Admin Approval)
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <input
                  {...register('restaurantName')}
                  placeholder="Restaurant Name *"
                  className="input-field"
                />
                <input
                  {...register('cuisineTypes')}
                  placeholder="Cuisines (e.g. North Indian, Biryani)"
                  className="input-field"
                />
              </div>
              <input
                {...register('addressLine')}
                placeholder="Street Address *"
                className="input-field"
              />
              <div className="grid gap-3 sm:grid-cols-3">
                <input {...register('city')} placeholder="City *" className="input-field" />
                <input {...register('state')} placeholder="State *" className="input-field" />
                <input {...register('postalCode')} placeholder="Postal Code *" className="input-field" />
              </div>
            </div>
          )}

          {selectedRole === 'DELIVERY' && (
            <div className="space-y-3 rounded-2xl border border-primary/20 bg-cream/50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-primary">
                Delivery Partner Info (Requires Admin Approval)
              </p>
              <div className="grid gap-3 sm:grid-cols-3">
                <select {...register('vehicleType')} className="input-field">
                  <option value="SCOOTER">Scooter</option>
                  <option value="BIKE">Motorbike</option>
                  <option value="BICYCLE">Bicycle</option>
                  <option value="CAR">Car</option>
                </select>
                <input
                  {...register('vehicleNumber')}
                  placeholder="Vehicle No (e.g. KA01AB1234)"
                  className="input-field"
                />
                <input
                  {...register('licenseNumber')}
                  placeholder="Driving License No"
                  className="input-field"
                />
              </div>
            </div>
          )}

          <button type="submit" disabled={isSubmitting} className="btn-primary w-full py-3">
            {isSubmitting ? 'Creating account...' : 'Create Account'}
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-stone-600">
          Already have an account?{' '}
          <Link to="/login" className="font-semibold text-primary hover:underline">
            Sign in
          </Link>
        </p>
      </motion.div>
    </div>
  );
}
