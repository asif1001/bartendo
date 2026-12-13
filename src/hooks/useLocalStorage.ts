import { useCallback, useEffect, useState } from 'react';

/** Generic persisted state (guarding against private-mode storage throws). */
export function useLocalStorage<T>(
  key: string,
  initial: T | (() => T),
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw !== null) return JSON.parse(raw) as T;
    } catch {
      /* fall through to initial */
    }
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });

  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable — state simply doesn't persist */
    }
  }, [key, value]);

  return [value, setValue];
}

const DEVICE_KEY = 'bartendo-last-device-v1';

/** Remembered BLE device, so a reconnect is one tap. */
export function useRememberedDevice() {
  const [lastDevice, setLastDevice] = useLocalStorage<{ id: string; name: string } | null>(
    DEVICE_KEY,
    null,
  );

  return {
    lastDevice,
    setLastDevice: useCallback(
      (device: { id: string; name: string } | null) => setLastDevice(device),
      [setLastDevice],
    ),
  };
}
