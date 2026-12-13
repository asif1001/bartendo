import { useCallback } from 'react';
import { defaultPumpConfigs, type PumpConfig } from '../types/pumps';
import { useLocalStorage } from './useLocalStorage';

const PUMPS_KEY = 'bartendo-pumps-v1';

/**
 * Per-pump calibration + direction, persisted locally *and* mirrored to the
 * ESP32's NVS (PUMP:CFG / PUMP:DIR) whenever a value changes or the board
 * reconnects.
 */
export function usePumps() {
  const [pumps, setPumps] = useLocalStorage<PumpConfig[]>(PUMPS_KEY, defaultPumpConfigs);

  const updatePump = useCallback(
    (pumpNo: number, patch: Partial<Omit<PumpConfig, 'pumpNo'>>) => {
      setPumps((prev) =>
        prev.map((p) => (p.pumpNo === pumpNo ? { ...p, ...patch } : p)),
      );
    },
    [setPumps],
  );

  const getPump = useCallback(
    (pumpNo: number): PumpConfig =>
      pumps.find((p) => p.pumpNo === pumpNo) ??
      defaultPumpConfigs().find((p) => p.pumpNo === pumpNo)!,
    [pumps],
  );

  return { pumps, updatePump, getPump };
}
