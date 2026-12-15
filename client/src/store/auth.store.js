import { create } from 'zustand';
// Memory only. Neither token is stored in localStorage/sessionStorage.
export const useAuthStore = create((set) => ({
  user: null,
  accessToken: null,
  initialized: false,
  loading: false,
  error: null,
  accept: ({ user, accessToken }) =>
    set({ user, accessToken, initialized: true, loading: false, error: null }),
  clear: () =>
    set({
      user: null,
      accessToken: null,
      initialized: true,
      loading: false,
      error: null,
    }),
  setError: (error) => set({ error, loading: false }),
}));
