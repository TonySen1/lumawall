// 通用 UI 原子：按钮、开关、分段控件、滑块、徽标

import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { IconCheck } from "./icons";

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "ghost" | "soft" | "danger";
  size?: "md" | "sm";
  icon?: ReactNode;
  loading?: boolean;
};

export function Button({
  variant = "soft",
  size = "md",
  icon,
  loading,
  children,
  className,
  disabled,
  ...rest
}: ButtonProps) {
  const styles: Record<string, string> = {
    primary:
      "bg-[linear-gradient(180deg,var(--brand-bright),var(--brand-deep))] text-white border border-white/22 shadow-[0_6px_20px_-8px_rgba(var(--brand-rgb),.85),inset_0_1px_0_rgba(255,255,255,.22)] hover:brightness-110 active:brightness-95",
    soft: "bg-chip text-text border border-line-strong hover:bg-chip-hover active:opacity-90",
    ghost: "bg-transparent text-muted hover:text-text hover:bg-chip border border-transparent",
    danger:
      "bg-danger/14 text-danger border border-danger/30 hover:bg-danger/24 active:bg-danger/18",
  };
  const sizes: Record<string, string> = {
    md: "h-9 px-3.5 text-[13px] rounded-[10px] gap-2",
    sm: "h-8 px-2.5 text-[12px] rounded-[9px] gap-1.5",
  };
  return (
    <button
      {...rest}
      aria-busy={loading}
      disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center font-medium transition-[background,filter,transform,color] duration-200 ease-[var(--ease-out-soft)] select-none",
        "active:scale-[0.975] disabled:opacity-45 disabled:pointer-events-none",
        styles[variant],
        sizes[size],
        className,
      )}
    >
      {loading ? <Spinner /> : icon}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  children,
  active,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      {...rest}
      aria-label={label}
      title={label}
      className={cx(
        "inline-flex h-8 w-8 items-center justify-center rounded-[9px] text-muted transition-all duration-200",
        "hover:bg-chip-hover hover:text-text active:scale-95",
        active && "bg-brand/25 text-text",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Spinner({ size = 14 }: { size?: number }) {
  return (
    <span
      className="inline-block animate-spin rounded-full border-2 border-white/25 border-t-white/85"
      style={{ width: size, height: size }}
    />
  );
}

export function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <button
      role="switch"
      onKeyDown={e => {
        if (["ArrowLeft","ArrowRight"].includes(e.key)) {
          e.preventDefault();
          const next = e.key === "ArrowRight";
          if (next !== checked) onChange(next);
        }
      }}
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cx(
        "relative h-[22px] w-[40px] shrink-0 rounded-full border transition-colors duration-200 ease-[var(--ease-out-soft)]",
        checked
          ? "border-brand-soft/55 bg-[linear-gradient(90deg,var(--color-brand),var(--color-brand-2))] shadow-[0_0_16px_-4px_rgba(var(--brand-rgb),.7)]"
          : "border-line-strong bg-chip hover:bg-chip-hover",
      )}
    >
      <span
        className={cx(
          "absolute left-[2px] top-[2px] h-[16px] w-[16px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,.45)] transition-transform duration-200 ease-[var(--ease-out-soft)]",
          checked ? "translate-x-[18px]" : "translate-x-0",
        )}
      />
    </button>
  );
}

export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      onKeyDown={e => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll("button"));
        const i = buttons.indexOf(e.target as HTMLButtonElement);
        const n = buttons.length;
        const indices: Record<string, number> = {
          ArrowLeft: (i+n-1)%n, ArrowUp: (i+n-1)%n,
          ArrowRight: (i+1)%n, ArrowDown: (i+1)%n,
          Home: 0, End: n-1,
        };
        if (e.key in indices) {
          e.preventDefault();
          const button = buttons[indices[e.key]];
          button.focus();
          button.click();
        }
      }}
      aria-label={label}
      className="inline-flex rounded-[10px] border border-line bg-field p-[3px]"
    >
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          role="radio"
          tabIndex={value === opt.value ? 0 : -1}
          aria-checked={value === opt.value}
          onClick={() => { if (opt.value !== value) onChange(opt.value); }}
          className={cx(
            "rounded-[8px] px-2.5 py-[5px] text-[12px] transition-all duration-200",
            value === opt.value
              ? "bg-chip-active text-text shadow-[var(--shadow-seg-active)]"
              : "text-muted hover:text-text",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({
  value,
  min = 0,
  max = 1,
  step = 0.01,
  onChange,
  onCommit,
  label,
  format,
}: {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (v: number) => void;
  onCommit?: (v: number) => void;
  label: string;
  format?: (v: number) => string;
}) {
  const dirty = useRef(false);
  const commit = (e: React.SyntheticEvent<HTMLInputElement>) => {
    if (!dirty.current) return;
    dirty.current = false;
    onCommit?.(Number(e.currentTarget.value));
  };
  const span = max - min;
  const pct = span > 0 ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0;
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={format?.(value)}
        onChange={e => { dirty.current = true; onChange(Number(e.target.value)); }}
        onPointerUp={commit}
        onPointerCancel={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="lw-range h-7 w-full appearance-none rounded-full outline-none"
        style={{
          background: `linear-gradient(90deg, var(--color-brand) 0%, var(--color-brand-2) ${pct}%, var(--track-bg) ${pct}%, var(--track-bg) 100%) center / 100% 5px no-repeat`,
        }}
      />
      <span className="w-11 shrink-0 text-right font-mono text-[11px] text-muted tabular-nums">
        {format ? format(value) : Math.round(pct)}
      </span>
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "brand" | "ok" | "warn" | "danger";
}) {
  const tones: Record<string, string> = {
    neutral: "bg-chip text-muted border-line",
    brand: "bg-brand/20 text-brand-soft border-brand/35",
    ok: "bg-ok/15 text-ok border-ok/30",
    warn: "bg-warn/15 text-warn border-warn/30",
    danger: "bg-danger/15 text-danger border-danger/30",
  };
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full border px-2 py-[2px] text-[11px] leading-[16px]",
        tones[tone],
      )}
    >
      {children}
    </span>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[12px] font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11px] leading-relaxed text-faint">{hint}</span>}
    </label>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
  onKeyDown,
  type = "text",
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  type?: string;
  autoFocus?: boolean;
}) {
  return (
    <input
      type={type}
      value={value}
      autoFocus={autoFocus}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      className="h-9 w-full rounded-[10px] border border-line-strong bg-field px-3 text-[13px] text-text placeholder:text-faint transition-colors focus:border-brand-soft/60 focus:outline-none"
    />
  );
}

export function Menu({
  trigger,
  items,
  align = "right",
}: {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode;
  items: Array<{ label: string; icon?: ReactNode; onClick: () => void; hint?: string }>;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        ref.current?.querySelector("button")?.focus();
      }
      const items = Array.from(ref.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []);
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      if (i < 0) return;
      const n = items.length;
      const index: Record<string, number> = { ArrowDown: (i+1)%n, ArrowUp: (i+n-1)%n, Home: 0, End: n-1 };
      if (e.key in index) {
        e.preventDefault();
        items[index[e.key]].focus();
      }
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref} onBlur={e => {
      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false);
    }}>
      {trigger({ open, toggle: () => setOpen((v) => !v) })}
      {open && (
        <div
          className={cx(
            "anim-pop absolute top-[calc(100%+8px)] z-50 w-60 overflow-hidden rounded-[14px] border border-line-strong bg-popover p-1.5 shadow-[var(--shadow-pop)] backdrop-blur-xl",
            align === "right" ? "right-0" : "left-0",
          )}
          role="menu"
        >
          {items.map((it) => (
            <button
              key={it.label}
              role="menuitem"
              tabIndex={-1}
              onClick={() => {
                setOpen(false);
                ref.current?.querySelector("button")?.focus();
                it.onClick();
              }}
              className="flex w-full items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-left text-[13px] text-muted transition-colors hover:bg-chip-hover hover:text-text"
            >
              <span className="text-brand-soft/90">{it.icon}</span>
              <span className="flex-1">{it.label}</span>
              {it.hint && <span className="text-[11px] text-faint">{it.hint}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function CheckRow({
  checked,
  children,
}: {
  checked: boolean;
  children: ReactNode;
}) {
  return (
    <span className="flex items-center gap-2">
      <span
        className={cx(
          "flex h-4 w-4 items-center justify-center rounded-[5px] border",
          checked ? "border-brand-soft bg-brand text-white" : "border-line-strong bg-transparent",
        )}
      >
        {checked && <IconCheck size={12} />}
      </span>
      {children}
    </span>
  );
}
