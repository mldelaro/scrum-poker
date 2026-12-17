import { useId } from "react";

export const NAME_KEY = "poker-name"; // one key for every screen
export const loadName = () => localStorage.getItem(NAME_KEY)?.trim().slice(0, 24) ?? "";
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

/** The one "Your Display Name" field: home page, join gate and room panel. onCommit fires on Enter or blur. */
export function DisplayName({ value, onChange, onCommit, optional, error, autoFocus }: {
  value: string; onChange: (v: string) => void; onCommit?: (v: string) => void; optional?: boolean; error?: string; autoFocus?: boolean;
}) {
  const id = useId();
  const commit = () => { const v = clean(value); if (v) localStorage.setItem(NAME_KEY, v.slice(0, 24)); onCommit?.(v); };
  return (
    <div className="field">
      <label htmlFor={id}>Your Display Name</label>
      <input id={id} value={value} maxLength={24} autoFocus={autoFocus} autoComplete="nickname" aria-required={!optional} aria-invalid={!!error} aria-describedby={`${id}-m`}
        onChange={(e) => { onChange(e.target.value); const v = clean(e.target.value); if (v) localStorage.setItem(NAME_KEY, v.slice(0, 24)); }}
        onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter" && onCommit) { e.preventDefault(); commit(); } }} />
      <small id={`${id}-m`} role={error ? "alert" : undefined} className={error ? "err" : ""}>{error || (optional ? "Optional while watching." : "1-24 characters. Others in the room see it.")}</small>
    </div>
  );
}
