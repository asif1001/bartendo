import { useState } from 'react';
import { LockOpen, X } from 'lucide-react';
import { isValidPin, unlockWithPin } from '../services/guestLock';
import { PinInput } from './PinInput';

interface UnlockDialogProps {
  onClose: () => void;
  onUnlocked: () => void;
  /** Way back for a forgotten PIN; left out when the app has no accounts. */
  onSignOut?: () => void;
}

/** Asks for the PIN to leave guest mode. */
export function UnlockDialog({ onClose, onUnlocked, onSignOut }: UnlockDialogProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [forgot, setForgot] = useState(false);

  const submit = async () => {
    const result = await unlockWithPin(pin);
    if (result === 'unlocked') {
      onUnlocked();
      return;
    }
    setPin('');
    setError(result === 'wait' ? 'Too many wrong tries. Wait 30 seconds, then try again.' : 'Wrong PIN. Try again.');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Unlock guest mode"
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="animate-rise w-full max-w-sm space-y-3 rounded-3xl border border-[color:var(--border-glass)] bg-surface p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[19px] font-extrabold">Unlock</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-outline bg-surface-2 text-text-muted transition active:scale-90"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <PinInput id="unlock-pin" label="Enter the PIN to leave guest mode" value={pin} onChange={setPin} autoFocus />
        {error && (
          <p role="alert" className="text-[12.5px] font-semibold text-rose-400">
            {error}
          </p>
        )}
        <button type="submit" disabled={!isValidPin(pin)} className="btn-primary h-12 w-full">
          <LockOpen className="h-4 w-4" /> Unlock
        </button>
        {onSignOut &&
          (forgot ? (
            <div className="rounded-2xl border border-outline-soft bg-surface-2 p-3 text-[12.5px] leading-snug text-text-muted">
              Sign out, then sign in again to your account. Guest mode will be off. You need internet for
              this.
              <button type="button" onClick={onSignOut} className="btn-secondary mt-2.5 h-10 w-full text-[13px]">
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setForgot(true)}
              className="w-full py-1 text-center text-[12.5px] font-semibold text-text-muted"
            >
              Forgot the PIN?
            </button>
          ))}
      </form>
    </div>
  );
}
