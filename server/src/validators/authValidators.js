import { z } from 'zod';
import { ROLES } from '../utils/constants.js';

export const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(100)
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number');

export const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  phone: z
    .string()
    .trim()
    .min(10, 'Phone number must be at least 10 digits')
    .max(16, 'Phone number is too long'),
  password: strongPasswordSchema,
  role: z
    .enum([ROLES.CUSTOMER, ROLES.RESTAURANT, ROLES.DELIVERY])
    .optional()
    .default(ROLES.CUSTOMER),
  // Optional partner registration metadata
  restaurantDetails: z
    .object({
      restaurantName: z.string().trim().min(2).max(120),
      description: z.string().trim().max(1000).optional().default(''),
      cuisineTypes: z.array(z.string().trim()).optional().default([]),
      address: z.object({
        addressLine: z.string().trim().min(3),
        landmark: z.string().trim().optional().default(''),
        city: z.string().trim().min(2),
        state: z.string().trim().min(2),
        postalCode: z.string().trim().min(4),
      }),
    })
    .optional(),
  deliveryDetails: z
    .object({
      vehicleType: z.enum(['BIKE', 'SCOOTER', 'BICYCLE', 'CAR']).optional().default('BIKE'),
      vehicleNumber: z.string().trim().optional().default(''),
      licenseNumber: z.string().trim().optional().default(''),
      aadharOrIdNumber: z.string().trim().optional().default(''),
    })
    .optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
});

export const resetPasswordSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  token: z.string().trim().min(10, 'Reset token is required'),
  password: strongPasswordSchema,
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: strongPasswordSchema,
  })
  .refine((d) => d.currentPassword !== d.newPassword, {
    message: 'New password must differ from your current password',
    path: ['newPassword'],
  });

export const verifyEmailSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  token: z.string().trim().min(10, 'Verification token is required'),
});
