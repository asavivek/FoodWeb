import { create } from 'zustand';
import { api, setAccessTokenMemory } from '../services/api';

export const ROLE_HOME_ROUTES = {
  CUSTOMER: '/',
  RESTAURANT: '/restaurant/dashboard',
  DELIVERY: '/delivery/dashboard',
  ADMIN: '/admin/dashboard',
};

export const useAuthStore = create((set, get) => ({
  user: null,
  restaurant: null,
  isAuthenticated: false,
  isInitialized: false,
  isLoading: false,

  setAuthData: ({ user, restaurant = null, accessToken = null }) => {
    if (accessToken) {
      setAccessTokenMemory(accessToken);
    }
    set({
      user,
      restaurant,
      isAuthenticated: Boolean(user),
      isInitialized: true,
    });
  },

  initAuth: async () => {
    if (get().isInitialized) return;
    set({ isLoading: true });
    try {
      const res = await api.get('/auth/me');
      set({
        user: res.data?.data?.user || null,
        restaurant: res.data?.data?.restaurant || null,
        isAuthenticated: Boolean(res.data?.data?.user),
        isInitialized: true,
        isLoading: false,
      });
    } catch {
      setAccessTokenMemory(null);
      set({
        user: null,
        restaurant: null,
        isAuthenticated: false,
        isInitialized: true,
        isLoading: false,
      });
    }
  },

  login: async (credentials) => {
    const res = await api.post('/auth/login', credentials);
    const { user, restaurant, accessToken } = res.data.data;
    setAccessTokenMemory(accessToken);
    set({
      user,
      restaurant: restaurant || null,
      isAuthenticated: true,
      isInitialized: true,
    });
    return res.data.data;
  },

  register: async (payload) => {
    const res = await api.post('/auth/register', payload);
    const { user, restaurant, accessToken } = res.data.data;
    setAccessTokenMemory(accessToken);
    set({
      user,
      restaurant: restaurant || null,
      isAuthenticated: true,
      isInitialized: true,
    });
    return res.data.data;
  },

  logout: async () => {
    try {
      await api.post('/auth/logout');
    } catch {
      // Ignore logout network failures
    } finally {
      setAccessTokenMemory(null);
      set({
        user: null,
        restaurant: null,
        isAuthenticated: false,
      });
    }
  },

  refreshMe: async () => {
    const res = await api.get('/auth/me');
    set({
      user: res.data?.data?.user || null,
      restaurant: res.data?.data?.restaurant || null,
      isAuthenticated: Boolean(res.data?.data?.user),
    });
    return res.data?.data;
  },
}));
