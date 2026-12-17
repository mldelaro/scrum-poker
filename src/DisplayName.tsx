import { useId } from "react";

export const NAME_KEY = "poker-name"; // one key for every screen
export const loadName = () => localStorage.getItem(NAME_KEY)?.trim().slice(0, 24) ?? "";
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, "").trim();

/** The one "Your Display Name" field: home page and the room join gate. Saves to localStorage as you type. */
export function DisplayName({ value, onChange, error, autoFocus }: {
  value: string; onChange: (v: string) => void; error?: string; autoFocus?: boolean;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>Your Display Name</label>
      <input id={id} value={value} maxLength={24} autoFocus={autoFocus} autoComplete="nickname" aria-required aria-invalid={!!error} aria-describedby={`${id}-m`}
        onChange={(e) => { onChange(e.target.value); const v = clean(e.target.value); if (v) localStorage.setItem(NAME_KEY, v.slice(0, 24)); }} />
      <small id={`${id}-m`} role={error ? "alert" : undefined} className={error ? "err" : ""}>{error || "1-24 characters. Others in the room see it."}</small>
    </div>
  );
}
