"use client";

import { useEffect } from "react";
import { CheckCircle2, RotateCcw, X } from "lucide-react";

export interface ToastState {
  id: number;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  tone?: "default" | "ok";
}

interface UndoToastProps {
  toast: ToastState | null;
  hasDockedPlayer?: boolean;
  onDismiss: () => void;
}

export function UndoToast({
  toast,
  hasDockedPlayer = false,
  onDismiss,
}: UndoToastProps) {
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(onDismiss, toast.onUndo ? 6000 : 3200);
    return () => clearTimeout(timer);
  }, [toast, onDismiss]);

  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`ed-fade-in fixed left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-[2px] border border-hairline-strong bg-sheet/95 px-4 py-2.5 text-xs text-ink shadow-[0_14px_36px_rgba(1,43,85,0.14)] backdrop-blur-md dark:shadow-[0_14px_36px_rgba(0,0,0,0.5)] ${
        hasDockedPlayer ? "bottom-24" : "bottom-5"
      }`}
    >
      {toast.tone === "ok" && (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-pos" />
      )}
      <span className="max-w-[60vw] truncate">{toast.message}</span>

      {toast.onUndo && (
        <button
          type="button"
          onClick={() => {
            toast.onUndo?.();
            onDismiss();
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-accent px-2 py-0.5 text-[11px] font-semibold text-accent-contrast transition hover:opacity-85"
        >
          <RotateCcw className="h-3 w-3" />
          {toast.undoLabel ?? "실행 취소"}
        </button>
      )}

      <button
        type="button"
        onClick={onDismiss}
        aria-label="알림 닫기"
        className="shrink-0 text-muted transition hover:text-ink"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
