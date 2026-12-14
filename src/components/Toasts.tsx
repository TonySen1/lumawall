import { useCallback, useState } from "react";
import type { ReactNode } from "react";

export type ToastTone = "ok" | "err" | "info";
export interface Toast {
  id: number;
  text: string;
  tone: ToastTone;
}

let seq = 0;

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  const dismiss = useCallback((id: number) => setToasts(list => list.filter(t => t.id !== id)), []);

  const notify = useCallback((text: string, tone: ToastTone = "info") => {
    const id = ++seq;
    setToasts((list) => [...list.filter(t => t.text !== text || t.tone !== tone).slice(-2), { id, text, tone }]);
    window.setTimeout(() => dismiss(id), tone === "err" ? 6000 : 3600);
  }, [dismiss]);

  return { toasts, notify, dismiss };
}

export function Toasts({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      className="pointer-events-none absolute bottom-4 left-1/2 z-[60] flex w-full max-w-md -translate-x-1/2 flex-col items-center gap-2"
      aria-live="polite"
      aria-atomic="false"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => onDismiss(t.id)}
          className={[
            "anim-fade-up pointer-events-auto flex w-fit max-w-full items-center gap-2.5 rounded-[12px] border px-3.5 py-2 text-[12.5px] shadow-[var(--shadow-pop)] backdrop-blur-xl",
            t.tone === "ok"
              ? "border-ok/30 bg-[var(--toast-ok-bg)] text-ok"
              : t.tone === "err"
                ? "border-danger/35 bg-[var(--toast-err-bg)] text-danger"
                : "border-line-strong bg-[var(--toast-info-bg)] text-text",
          ].join(" ")}
        >
          <span aria-hidden="true">
            {t.tone === "ok" ? <Dot className="text-ok" /> : t.tone === "err" ? <Dot className="text-danger" /> : <Dot className="text-brand-2" />}
          </span>
          <span className="text-left leading-snug">{t.text}</span>
        </button>
      ))}
    </div>
  );
}

function Dot({ className }: { className?: string }): ReactNode {
  return <span className={`inline-block h-1.5 w-1.5 rounded-full bg-current ${className ?? ""}`} />;
}
