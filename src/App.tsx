import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, LockOpen, Martini, Settings, Wine } from 'lucide-react';
import { BluetoothManager, type ManagerEvent } from './services/bluetooth/BluetoothManager';
import { syncCalibration } from './services/calibration';
import { BluetoothIndicator } from './components/BluetoothIndicator';
import { TabBar, type TabSpec } from './components/TabBar';
import { UnlockDialog } from './components/UnlockDialog';
import { Toasts, type ToastEntry } from './components/Toasts';
import { useBluetooth } from './hooks/useBluetooth';
import { useSettings } from './hooks/useSettings';
import { useAuth } from './hooks/useAuth';
import { useAppData } from './hooks/useAppData';
import { AppContext, type SettingsView, type ShelvesIntent, type TabId } from './AppContext';
import { clearGuestLock, isGuestLocked, lockForGuests } from './services/guestLock';
import { MakeDrinkPage } from './pages/MakeDrinkPage';
import { ShelvesPage } from './pages/ShelvesPage';
import { MakeRecipePage } from './pages/MakeRecipePage';
import { SettingsPage } from './pages/SettingsPage';
import { AuthScreen } from './pages/AuthScreen';

const TABS: Array<TabSpec<TabId>> = [
  { id: 'make', label: 'Make Drink', icon: Martini },
  { id: 'shelves', label: 'Shelves', icon: Wine },
  { id: 'recipes', label: 'Make Recipe', icon: BookOpen },
  { id: 'settings', label: 'Settings', icon: Settings },
];

/** Guests get the drinks and the way out, nothing else. */
const GUEST_TABS: Array<TabSpec<TabId | 'unlock'>> = [
  TABS[0],
  { id: 'unlock', label: 'Unlock', icon: LockOpen },
];

let toastCounter = 0;

export default function App() {
  const auth = useAuth();
  const { settings, lastDevice, setLastDevice } = useSettings();
  const data = useAppData(auth.user);

  const [toasts, setToasts] = useState<ToastEntry[]>([]);
  const [tab, setTab] = useState<TabId>('make');
  const [settingsView, setSettingsView] = useState<SettingsView>('home');
  const [shelvesIntent, setShelvesIntent] = useState<ShelvesIntent>(null);

  const [guest, setGuest] = useState(isGuestLocked);
  const [unlocking, setUnlocking] = useState(false);
  const [recipeToEdit, setRecipeToEdit] = useState<string | null>(null);

  const notify = useRef((type: 'success' | 'error' | 'info', message: string) => {
    const id = ++toastCounter;
    setToasts((prev) => [...prev.slice(-3), { type, message, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }).current;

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
  const bt = useBluetooth(manager);

  useEffect(() => {
    manager.applySettings(settings);
  }, [manager, settings]);

  useEffect(() => {
    const listener = (event: ManagerEvent) => notify(event.type, event.message);
    manager.setEventListener(listener);
    return () => manager.setEventListener(null);
  }, [manager, notify]);

  // On every connect, take the calibration from the machine. This also restores
  // the pump directions if a reverse Clean Up was cut off.
  const dataRef = useRef(data);
  dataRef.current = data;
  const uid = auth.user?.uid;
  useEffect(() => {
    if (bt.connectionState !== 'connected' || !uid || !data.ready) return;
    let cancelled = false;
    syncCalibration(
      manager,
      () => dataRef.current.pumps,
      (changes) => dataRef.current.applyMachineCalibration(changes),
      () => cancelled,
    )
      .then((result) => {
        if (cancelled || result === 'cancelled') return;
        if (result === 'unreadable') {
          notify('error', 'Could not read the calibration from the machine. Using the one on this phone.');
          return;
        }
        if (result.failed > 0) {
          notify('error', 'The machine did not save the calibration. Reconnect to try again.');
        } else if (result.uploaded > 0) {
          notify('success', 'Your calibration is now saved on the machine.');
        }
        if (result.loaded > 0) notify('info', 'Calibration loaded from the machine.');
      })
      .catch(() => undefined); // The link dropped; the next connect tries again.
    return () => {
      cancelled = true;
    };
  }, [bt.connectionState, manager, uid, data.ready, notify]);

  // Appearance: light / dark / auto (system).
  useEffect(() => {
    const apply = () => {
      const mode = data.preferences.appearance;
      const systemDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true;
      const dark = mode === 'dark' || (mode === 'auto' && systemDark);
      document.documentElement.classList.toggle('dark', dark);
      document.documentElement.classList.toggle('light', !dark);
      document
        .querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', dark ? '#071224' : '#f4f7f9');
    };
    apply();
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [data.preferences.appearance]);

  // Signing out ends guest mode; whoever comes back needs the account.
  const signedOut = auth.configured && !auth.loading && !auth.user;
  useEffect(() => {
    if (!signedOut) return;
    clearGuestLock();
    setGuest(false);
    setUnlocking(false);
  }, [signedOut]);

  const goTab = (next: TabId, intent: ShelvesIntent = null) => {
    if (guest && next !== 'make') return;
    setTab(next);
    if (next === 'shelves' && intent) setShelvesIntent(intent);
  };

  const ctx = useMemo(
    () => ({
      data,
      manager,
      bt,
      notify,
      user: auth.user,
      goTab,
      guest,
      startGuestMode: async (pin: string) => {
        await lockForGuests(pin);
        setGuest(true);
        setTab('make');
        setSettingsView('home');
      },
      editRecipe: (recipeId: string) => {
        if (guest) return;
        setRecipeToEdit(recipeId);
        setTab('recipes');
      },
      recipeToEdit,
      clearRecipeToEdit: () => setRecipeToEdit(null),
      openSettings: (view: SettingsView) => {
        // Guests may still connect the machine.
        if (guest && view !== 'bluetooth') return;
        setSettingsView(view);
        setTab('settings');
      },
      shelvesIntent,
      clearShelvesIntent: () => setShelvesIntent(null),
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, manager, bt, notify, auth.user, shelvesIntent, recipeToEdit, guest],
  );

  if (auth.loading) {
    return (
      <div className="flex min-h-screen items-center justify-center text-[13px] text-text-muted">
        Loading Smart Bartender…
      </div>
    );
  }

  if (auth.configured && !auth.user) {
    return <AuthScreen auth={auth} />;
  }

  if (!data.ready) {
    return (
      <div className="flex min-h-screen items-center justify-center text-[13px] text-text-muted">
        Loading your bar…
      </div>
    );
  }

  return (
    <AppContext.Provider value={ctx}>
      <div className="mx-auto flex min-h-full max-w-lg flex-col px-4 pb-28">
        <Toasts
          toasts={toasts}
          onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
        />

        <header className="sticky top-0 z-30 -mx-4 flex items-center gap-3 border-b border-[color:var(--border-glass)] bg-[color:var(--nav-bg)] px-4 py-2.5 backdrop-blur-2xl">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-400/20 to-sky-400/5 text-sky-400 ring-1 ring-sky-400/25 ring-inset">
            <Martini className="h-[22px] w-[22px]" strokeWidth={2.3} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[18px] leading-tight font-extrabold tracking-[-0.02em] text-text">
              Smart Bartender
            </h1>
            <p className="mt-0.5 text-[10px] font-bold tracking-[0.2em] text-sky-400/80 uppercase">
              {tab === 'make'
                ? 'Make Drink'
                : tab === 'shelves'
                  ? 'Shelves'
                  : tab === 'recipes'
                    ? 'Make Recipe'
                    : 'Settings'}
            </p>
          </div>
          <BluetoothIndicator
            state={bt}
            showLabel={false}
            onPress={() => ctx.openSettings('bluetooth')}
          />
        </header>

        <main className="pt-3">
          {tab === 'make' && <MakeDrinkPage />}
          {tab === 'shelves' && <ShelvesPage />}
          {tab === 'recipes' && <MakeRecipePage />}
          {tab === 'settings' && (
            <SettingsPage
              view={guest ? 'bluetooth' : settingsView}
              onViewChange={(view) => (guest ? setTab('make') : setSettingsView(view))}
              onSignOut={async () => {
                await auth.signOut();
              }}
              onDeleteAccount={async () => {
                const res = await auth.deleteAccount();
                if (res === null && auth.error) notify('error', auth.error);
                else notify('success', 'Account and private cloud data deleted.');
              }}
              lastDevice={lastDevice}
            />
          )}
        </main>

        {guest ? (
          <TabBar<TabId | 'unlock'>
            tabs={GUEST_TABS}
            active={tab}
            onChange={(id) => (id === 'unlock' ? setUnlocking(true) : goTab(id))}
          />
        ) : (
          <TabBar tabs={TABS} active={tab} onChange={(id) => goTab(id)} />
        )}

        {unlocking && (
          <UnlockDialog
            onClose={() => setUnlocking(false)}
            onUnlocked={() => {
              setGuest(false);
              setUnlocking(false);
              notify('success', 'Guest mode is off.');
            }}
            onSignOut={auth.configured ? () => void auth.signOut() : undefined}
          />
        )}
      </div>
    </AppContext.Provider>
  );
}
