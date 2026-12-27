import { PIN_LENGTH } from '../services/guestLock';

interface PinInputProps {
  id: string;
  label: string;
  value: string;
  onChange: (pin: string) => void;
  autoFocus?: boolean;
}

/** Hidden-digit PIN field with a number keypad on phones. */
export function PinInput({ id, label, value, onChange, autoFocus }: PinInputProps) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[12px] font-bold text-text-muted">
        {label}
      </label>
      <input
        id={id}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        maxLength={PIN_LENGTH}
        autoFocus={autoFocus}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        className="input text-center text-[20px] tracking-[0.5em]"
      />
    </div>
  );
}
