import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_SETTINGS,
  type AppSettings,
  type RememberedDevice,
} from '../types/settings';

const SETTINGS_KEY = 'bartendo-settings-v1';
const DEVICE_KEY = 'bartendo-last-device-v1';

/**
 * Persistent settings (reconnect behaviour) + the remembered BLE device.
 * Kept deliberately small for Stage 1.
 */
export function useSettings() {
  const [settings, setSettings] = useState<AppSettings>(() => {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<AppSettings>;
        return { ...DEFAULT_SETTINGS, ...parsed };
      }
    } catch {
      /* fall through */
    }
    return DEFAULT_SETTINGS;
  });

  const [lastDevice, setLastDeviceState] = useState<RememberedDevice | null>(() => {
    try {
      const raw = localStorage.getItem(DEVICE_KEY);
      if (raw) return JSON.parse(raw) as RememberedDevice;
    } catch {
      /* fall through */
    }
    return null;
  });

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* storage unavailable */
    }
  }, [settings]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const setLastDevice = useCallback((device: RememberedDevice | null) => {
    setLastDeviceState(device);
    try {
      if (device) localStorage.setItem(DEVICE_KEY, JSON.stringify(device));
      else localStorage.removeItem(DEVICE_KEY);
    } catch {
      /* storage unavailable */
    }
  }, []);

  return useMemo(
    () => ({ settings, updateSettings, lastDevice, setLastDevice }),
    [settings, updateSettings, lastDevice, setLastDevice],
  );
}
