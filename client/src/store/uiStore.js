import { create } from 'zustand';
export const useUiStore = create((set) => ({
  sidebarOpen: false,
  modal: null,
  toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
  closeSidebar: () => set({ sidebarOpen: false }),
  openModal: (modal) => set({ modal }),
  closeModal: () => set({ modal: null }),
}));
