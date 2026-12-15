import {
  authRequest,
  apiMessage,
  clearAuthentication,
  refreshAuthentication,
  hasStoredSession,
} from './api.js';
import { useAuthStore } from '../store/auth.store.js';

async function submit(path, body) {
  clearAuthentication();
  useAuthStore.setState({ loading: true, error: null });
  try {
    const { data } = await authRequest(path, body);
    useAuthStore.getState().accept(data.data);
    return data.data.user;
  } catch (error) {
    useAuthStore.getState().setError(apiMessage(error));
    throw error;
  }
}
export const authService = {
  login: (body) => submit('/auth/login', body),
  register: (body) => submit('/auth/register', body),
  async initialize() {
    if (useAuthStore.getState().initialized) return;
    try {
      if (await hasStoredSession()) await refreshAuthentication();
      else clearAuthentication();
    } catch {
      clearAuthentication();
      /* Public exploration stays available. */
    }
  },
  async logout(all = false) {
    // A failed server logout must not be reported as a successful revocation.
    try {
      await authRequest(
        all ? '/auth/logout-all' : '/auth/logout',
        {},
        useAuthStore.getState().accessToken,
      );
      clearAuthentication();
    } catch (error) {
      useAuthStore.getState().setError(apiMessage(error));
      throw error;
    }
  },
};
