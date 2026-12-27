import { createContext, useContext } from 'react';
import type { BluetoothManager, BluetoothState } from './services/bluetooth/BluetoothManager';
import type { AppData } from './hooks/useAppData';
import type { AppUser } from './hooks/useAuth';

export type TabId = 'make' | 'shelves' | 'recipes' | 'settings';
export type SettingsView =
  | 'home'
  | 'calibration'
  | 'ai'
  | 'bluetooth'
  | 'sequence'
  | 'account'
  | 'guest';
export type ShelvesIntent = 'ready' | 'clean' | null;
export type Notify = (type: 'success' | 'error' | 'info', message: string) => void;

export interface AppContextValue {
  data: AppData;
  manager: BluetoothManager;
  bt: BluetoothState;
  notify: Notify;
  user: AppUser | null;
  /** Guest mode is on: only choosing, connecting and pouring are open. */
  guest: boolean;
  startGuestMode: (pin: string) => Promise<void>;
  goTab: (tab: TabId, shelvesIntent?: ShelvesIntent) => void;
  /** Opens the recipe editor with this drink loaded. */
  editRecipe: (recipeId: string) => void;
  recipeToEdit: string | null;
  clearRecipeToEdit: () => void;
  openSettings: (view: SettingsView) => void;
  shelvesIntent: ShelvesIntent;
  clearShelvesIntent: () => void;
}

export const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppContext');
  return ctx;
}
