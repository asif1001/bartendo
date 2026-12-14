import { useEffect, useRef, useState } from 'react';
import { BookOpen, Martini, Settings, Wine } from 'lucide-react';
import { BluetoothManager, type ManagerEvent } from './services/bluetooth/BluetoothManager';
import { BluetoothIndicator } from './components/BluetoothIndicator';
import { TabBar, type TabSpec } from './components/TabBar';
import { Toasts, type ToastEntry } from './components/Toasts';
import { useBluetooth } from './hooks/useBluetooth';
import { useSettings } from './hooks/useSettings';
import { usePumps } from './hooks/usePumps';
import { SettingsPage, type SettingsView } from './pages/SettingsPage';

type TabId = 'make' | 'shelves' | 'recipes' | 'settings';

const TABS: Array<TabSpec<TabId>> = [
  { id: 'make', label: 'Make Drink', icon: Martini, disabled: true },
  { id: 'shelves', label: 'Shelves', icon: Wine, disabled: true },
  { id: 'recipes', label: 'Make Recipe', icon: BookOpen, disabled: true },
  { id: 'settings', label: 'Settings', icon: Settings },
];

let toastCounter = 0;

export default function App() {
  const { settings, lastDevice, setLastDevice } = useSettings();
  const { pumps, getPump, updatePump } = usePumps();

  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const [view, setView] = useState<SettingsView>('home');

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
    <div className="mx-auto flex min-h-full max-w-lg flex-col px-4 pb-28">
      <Toasts
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />

      <header className="sticky top-0 z-30 -mx-4 flex items-center gap-3 bg-app-bg/90 px-4 py-3 backdrop-blur-xl">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-400/10 text-sky-400">
          <Martini className="h-5 w-5" strokeWidth={2.2} />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-[19px] leading-tight font-extrabold tracking-tight text-text">
            Bartendo
          </h1>
          <p className="text-[10px] font-semibold tracking-[0.16em] text-text-muted uppercase">
            Stage 1 · Pump setup
          </p>
        </div>
        <BluetoothIndicator
          state={state}
          showLabel={false}
          onPress={() => setView('bluetooth')}
        />
      </header>

      <main className="pt-2">
        <SettingsPage
          manager={manager}
          state={state}
          lastDevice={lastDevice}
          notify={notify}
          pumps={pumps}
          getPump={getPump}
          updatePump={updatePump}
          view={view}
          onViewChange={setView}
        />
      </main>

      <TabBar tabs={TABS} active="settings" onChange={() => undefined} />
    </div>
  );
}
