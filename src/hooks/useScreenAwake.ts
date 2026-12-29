import { useEffect } from 'react';
import type { BluetoothManager } from '../services/bluetooth/BluetoothManager';
import { watchPumps } from '../services/pumpActivity';
import { restoreScreenAwake, setScreenAwake } from '../services/screenAwake';

/** The display stays on for as long as any pump runs, on every screen. */
export function useScreenAwake(manager: BluetoothManager): void {
  useEffect(() => {
    const stop = watchPumps(manager, (running) => void setScreenAwake(running));
    document.addEventListener('visibilitychange', restoreScreenAwake);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', restoreScreenAwake);
    };
  }, [manager]);
}
