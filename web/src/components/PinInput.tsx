/** A 6-digit PIN field: numeric keypad on phones, digits only, hidden as typed. */
export function PinInput({
  value,
  onChange,
  autoComplete,
  autoFocus,
  id,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  autoFocus?: boolean;
  id?: string;
  label?: string;
}) {
  return (
    <input
      id={id}
      className="pin-input"
      type="password"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={6}
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      aria-label={label}
      value={value}
      placeholder="••••••"
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
    />
  );
}
