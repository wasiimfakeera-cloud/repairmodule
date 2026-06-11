/** UI auth state (Zustand — UI state only per CLAUDE.md). */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Role } from '@rms/shared';

export interface SessionUser {
  userId: number;
  username: string;
  fullName: string;
  roles: Role[];
  storeId: number | null;
  repairCenterId: number | null;
}

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: SessionUser | null;
  setSession(s: { accessToken: string; refreshToken: string; user: SessionUser }): void;
  logout(): void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      accessToken: null,
      refreshToken: null,
      user: null,
      setSession: (s) => set(s),
      logout: () => set({ accessToken: null, refreshToken: null, user: null }),
    }),
    { name: 'rms-auth' },
  ),
);
