import { useEffect, useRef, useState } from 'react';
import { Martini } from 'lucide-react';
import { BluetoothManager, type ManagerEvent } from './services/bluetooth/BluetoothManager';
import { BluetoothIndicator } from './components/BluetoothIndicator';
import { Toasts, type ToastEntry } from './components/Toasts';
import { useBluetooth } from './hooks/useBluetooth';
import { useSettings } from './hooks/useSettings';
import { usePumps } from './hooks/usePumps';
import { SettingsPage } from './pages/SettingsPage';

let toastCounter = 0;

export default function App() {
  const { settings, lastDevice, setLastDevice } = useSettings();
  const { pumps, getPump, updatePump } = usePumps();

  const [toasts, setToasts] = useState<ToastEntry[]>([]);

  const notify = useRef((type: 'success' | 'error' | 'info', message: string) => {
    const id = ++toastCounter;
    setToasts((prev) => [...prev.slice(-3), { type, message, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }).current;

  // Remembered device is read through a ref so the manager (created once)
  // always sees the latest value without being recreated.
  const lastDeviceRef = useRef(lastDevice);
  lastDeviceRef.current = lastDevice;

  const managerRef = useRef<BluetoothManager | null>(null);
  if (managerRef.current === null) {
    managerRef.current = new BluetoothManager(
      {
        onRememberDevice: (device) => setLastDevice(device),
        onGetRememberedDevice: () => lastDeviceRef.current,
      },
      settings,
    );
  }
  const manager = managerRef.current;
  const state = useBluetooth(manager);

  useEffect(() => {
    manager.applySettings(settings);
  }, [manager, settings]);

  useEffect(() => {
    const listener = (event: ManagerEvent) => notify(event.type, event.message);
    manager.setEventListener(listener);
    return () => manager.setEventListener(null);
  }, [manager, notify]);

  return (
    <div className="mx-auto flex min-h-full max-w-lg flex-col px-4 pb-10">
      <Toasts
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />

      <header className="sticky top-0 z-30 -mx-4 flex items-center gap-3 bg-app-bg/85 px-4 py-4 backdrop-blur-xl">
        <div
          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl"
          style={{
            background: 'linear-gradient(140deg, #e8c37a 0%, #d7a94d 45%, #8a6726 100%)',
            boxShadow: '0 6px 22px rgb(199 145 58 / 0.45), inset 0 1px 0 rgb(255 255 255 / 0.35)',
          }}
        >
          <Martini className="h-6 w-6 text-[#241a08]" strokeWidth={2.4} />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-[21px] leading-tight font-semibold tracking-tight text-text">
            Bartendo
          </h1>
          <p className="text-[11px] font-medium tracking-[0.14em] text-text-muted uppercase">
            Stage 1 · Pump setup
          </p>
        </div>
        <BluetoothIndicator
          state={state}
          showLabel={false}
          onPress={() =>
            document.getElementById('connection')?.scrollIntoView({ behavior: 'smooth' })
          }
        />
      </header>

      <main className="pt-1">
        <SettingsPage
          manager={manager}
          state={state}
          lastDevice={lastDevice}
          notify={notify}
          pumps={pumps}
          getPump={getPump}
          updatePump={updatePump}
        />
      </main>
    </div>
  );
}
