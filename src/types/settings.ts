/** Persisted user preferences and device memory. */

export interface RememberedDevice {
  id: string;
  name: string;
}

export interface AppSettings {
  /** Transparently reconnect to the last device after an unexpected drop (native only). */
  autoReconnect: boolean;
  /** Keep the last connected device so it can be re-joined with one tap. */
  rememberDevice: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  autoReconnect: true,
  rememberDevice: true,
};
