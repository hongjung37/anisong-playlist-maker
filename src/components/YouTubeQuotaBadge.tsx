"use client";

import { useEffect, useRef, useState } from "react";
import { Gauge, RefreshCw } from "lucide-react";
import type { YouTubeQuotaStatus } from "@/types/playlist";

interface YouTubeQuotaBadgeProps {
  quota: YouTubeQuotaStatus | null;
  onUpdateQuota: (next: YouTubeQuotaStatus) => void;
  embedded?: boolean;
}

export function YouTubeQuotaBadge({
  quota,
  onUpdateQuota,
  embedded = false,
}: YouTubeQuotaBadgeProps) {
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [manualInput, setManualInput] = useState("");
  const [saving, setSaving] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open || embedded) return;
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    return () => window.removeEventListener("mousedown", onPointerDown);
  }, [open, embedded]);

  if (!quota) return null;

  const pct = Math.max(
    0,
    Math.min(100, Math.round((quota.remainingUnits / quota.dailyLimit) * 100))
  );
  const isLow = quota.remainingUnits < 2000;
  const isEmpty = quota.exhausted || quota.remainingUnits === 0;

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/youtube/quota", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as YouTubeQuotaStatus;
        onUpdateQuota(data);
      }
    } finally {
      setRefreshing(false);
    }
  };

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(manualInput);
    if (!Number.isFinite(num) || num < 0 || num > quota.dailyLimit) return;
    setSaving(true);
    try {
      const res = await fetch("/api/youtube/quota", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ remainingUnits: num }),
      });
      if (res.ok) {
        const data = (await res.json()) as YouTubeQuotaStatus;
        onUpdateQuota(data);
        setManualInput("");
      }
    } finally {
      setSaving(false);
    }
  };

  const panelBody = (
    <div className="space-y-2.5 text-xs text-ink-soft">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold text-ink">
            YouTube API v3 잔여 쿼터 (추정)
          </div>
          <div className="text-[10px] text-subtle">
            {quota.nextResetKstLabel}
          </div>
        </div>
        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          className="rounded-[2px] p-1 text-muted transition hover:bg-accent-soft hover:text-ink disabled:opacity-50"
          title="새로고침"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
          />
        </button>
      </div>

      <div className="flex items-baseline justify-between">
        <span className="text-[11px] text-muted">남은 유닛</span>
        <span
          className={`text-xs font-bold tabular-nums ${
            isEmpty ? "text-neg" : isLow ? "text-warn" : "text-ink"
          }`}
        >
          {quota.remainingUnits.toLocaleString()} /{" "}
          {quota.dailyLimit.toLocaleString()} u
        </span>
      </div>

      <div className="h-1 w-full overflow-hidden bg-hairline">
        <div
          className={`h-full transition-all ${
            isEmpty ? "bg-neg" : isLow ? "bg-warn" : "bg-accent"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="grid grid-cols-2 gap-x-3 gap-y-1 border-t border-hairline pt-2 text-[10px] tabular-nums text-muted">
        <div className="flex justify-between">
          <span>검색 (100u)</span>
          <span className="font-semibold text-ink">{quota.searchCalls}회</span>
        </div>
        <div className="flex justify-between">
          <span>저장 (50u)</span>
          <span className="font-semibold text-ink">{quota.writeCalls}회</span>
        </div>
        <div className="flex justify-between">
          <span>조회 (1u)</span>
          <span className="font-semibold text-ink">{quota.readCalls}회</span>
        </div>
        <div className="flex justify-between text-pos">
          <span>캐시 절약</span>
          <span className="font-semibold">{quota.cacheHits}곡</span>
        </div>
      </div>

      <form
        onSubmit={handleSaveManual}
        className="flex items-center gap-1.5 border-t border-hairline pt-2"
      >
        <input
          type="number"
          min={0}
          max={quota.dailyLimit}
          value={manualInput}
          onChange={(e) => setManualInput(e.target.value)}
          placeholder="남은 유닛 수동 보정"
          className="w-full rounded-[2px] border border-hairline bg-paper px-2 py-1 text-[11px] text-ink placeholder:text-subtle focus:border-ink focus:outline-none"
        />
        <button
          type="submit"
          disabled={saving || manualInput === ""}
          className="shrink-0 rounded-[2px] border border-hairline-strong px-2 py-1 text-[11px] font-medium text-ink transition hover:border-ink hover:bg-accent-soft disabled:opacity-40"
        >
          반영
        </button>
      </form>
    </div>
  );

  if (embedded) {
    return <div className="px-4 py-3">{panelBody}</div>;
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={`inline-flex items-center gap-1.5 rounded-[2px] border px-2.5 py-1 text-xs font-medium tabular-nums transition ${
          isEmpty
            ? "border-neg/40 bg-neg-soft text-neg"
            : isLow
              ? "border-warn/40 bg-warn-soft text-warn"
              : "border-hairline bg-paper text-muted hover:border-ink hover:text-ink"
        }`}
        title="YouTube API v3 일일 추정 잔여 쿼터 보기"
      >
        <Gauge className="h-3.5 w-3.5 shrink-0" />
        <span className="font-semibold">
          {quota.remainingUnits.toLocaleString()}
        </span>
        <span className="text-[10px] text-subtle">
          / {(quota.dailyLimit / 1000).toFixed(0)}k
        </span>
      </button>

      {open && (
        <div className="ed-fade-in absolute right-0 top-full z-50 mt-2 w-72 rounded-[2px] border border-hairline bg-sheet p-3.5 shadow-[0_12px_32px_rgba(1,43,85,0.12)] dark:shadow-[0_16px_40px_rgba(0,0,0,0.55)]">
          {panelBody}
        </div>
      )}
    </div>
  );
}
