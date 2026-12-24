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
      className={`ed-fade-in fixed left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-[2px] border border-white/15 bg-[#0b111a]/95 px-4 py-2.5 text-xs text-[#eef2f6] shadow-[0_14px_36px_rgba(0,0,0,0.45)] backdrop-blur-md ${
        hasDockedPlayer ? "bottom-24" : "bottom-5"
      }`}
    >
      {toast.tone === "ok" && (
        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#5cc4a2]" />
      )}
      <span className="max-w-[60vw] truncate">{toast.message}</span>

      {toast.onUndo && (
        <button
          type="button"
          onClick={() => {
            toast.onUndo?.();
            onDismiss();
          }}
          className="inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-[#e6ecf2] px-2 py-0.5 text-[11px] font-semibold text-[#0b111a] transition hover:opacity-90"
        >
          <RotateCcw className="h-3 w-3" />
          {toast.undoLabel ?? "실행 취소"}
        </button>
      )}

      <button
        type="button"
        onClick={onDismiss}
        aria-label="알림 닫기"
        className="shrink-0 text-[#9eb3c8] transition hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
