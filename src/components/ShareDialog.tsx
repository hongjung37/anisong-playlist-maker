"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Share2,
  Trash2,
} from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import {
  CARD_FORMATS,
  type CardFormat,
  type CardTheme,
} from "@/lib/card/options";
import type {
  GeneratedPlaylist,
  ShareLinkResponse,
  ShareSummary,
} from "@/types/playlist";

interface ShareDialogProps {
  playlist: GeneratedPlaylist;
  onClose: () => void;
}

async function readError(res: Response, fallback: string): Promise<string> {
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  return data.error || fallback;
}

function toFileName(title: string, format: CardFormat): string {
  const base = title.replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "");
  return `${base || "anitune"}_${format}.png`;
}

export function ShareDialog({ playlist, onClose }: ShareDialogProps) {
  return (
    <Dialog
      title="셋리 공유"
      description="링크로 보내거나 이미지로 저장하세요. 선곡 조건, 메모, 아는 곡 표시는 담기지 않습니다."
      size="lg"
      onClose={onClose}
    >
      <div className="grid gap-8 lg:grid-cols-[1fr_1.25fr]">
        <LinkSection playlist={playlist} />
        <CardSection playlist={playlist} />
      </div>
    </Dialog>
  );
}

function LinkSection({ playlist }: { playlist: GeneratedPlaylist }) {
  const [share, setShare] = useState<ShareLinkResponse | null>(null);
  const [myShares, setMyShares] = useState<ShareSummary[]>([]);
  const [busy, setBusy] = useState<"create" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [deleted, setDeleted] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // 셋리가 바뀌면 새 링크가 생기므로, 예전에 만든 링크는 목록에서 지운다.
  useEffect(() => {
    let active = true;
    void fetch("/api/share", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const { shares } = (await res.json()) as { shares: ShareSummary[] };
        if (active) setMyShares(shares);
      })
      .catch(() => {
        if (active) setError("전에 만든 링크를 불러오지 못했습니다.");
      });
    return () => {
      active = false;
    };
  }, []);

  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      inputRef.current?.select();
    }
  };

  const handleCreate = async () => {
    setBusy("create");
    setError(null);
    setDeleted(false);
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ playlist }),
      });
      if (!res.ok) {
        throw new Error(await readError(res, "공유 링크를 만들지 못했습니다."));
      }
      const created = (await res.json()) as ShareLinkResponse;
      setShare(created);
      setMyShares((prev) => [
        {
          id: created.id,
          title: playlist.title.trim() || "제목 없는 셋리",
          trackCount: playlist.tracks.length,
          createdAt: created.createdAt,
        },
        ...prev.filter((item) => item.id !== created.id),
      ]);
      void copy(created.url);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "공유 링크를 만들지 못했습니다."
      );
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusy("delete");
    setError(null);
    try {
      const res = await fetch(`/api/share/${id}`, { method: "DELETE" });
      if (!res.ok) {
        throw new Error(await readError(res, "링크를 지우지 못했습니다."));
      }
      setMyShares((prev) => prev.filter((item) => item.id !== id));
      if (share?.id === id) {
        setShare(null);
        setDeleted(true);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "링크를 지우지 못했습니다."
      );
    } finally {
      setBusy(null);
    }
  };

  const nativeShare = async () => {
    if (!share) return;
    try {
      await navigator.share({ title: playlist.title, url: share.url });
    } catch {
      // 사용자가 공유 창을 닫은 경우
    }
  };

  const canNativeShare =
    typeof navigator !== "undefined" && typeof navigator.share === "function";

  return (
    <section>
      <h3 className="text-sm font-semibold text-ink">링크</h3>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">
        링크를 가진 사람은 누구나 볼 수 있습니다. 지금 모습이 그대로 저장되어,
        나중에 셋리를 고쳐도 링크 속 내용은 바뀌지 않습니다.
      </p>

      {share ? (
        <div className="mt-4 space-y-3">
          <div className="flex">
            <input
              ref={inputRef}
              readOnly
              value={share.url}
              aria-label="공유 링크"
              onFocus={(e) => e.target.select()}
              className="min-w-0 flex-1 rounded-l-[2px] border border-r-0 border-hairline-strong bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink"
            />
            <button
              type="button"
              onClick={() => void copy(share.url)}
              className="inline-flex w-24 shrink-0 items-center justify-center gap-1.5 rounded-r-[2px] bg-accent text-[13px] font-semibold text-accent-contrast transition-opacity hover:opacity-85"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? "복사됨" : "복사"}
            </button>
          </div>

          {!share.reachable && (
            <p className="flex gap-2 rounded-[2px] border border-warn/30 bg-warn-soft px-3 py-2 text-[13px] leading-relaxed text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              지금은 내 컴퓨터 주소라 다른 사람은 열 수 없습니다. 서버에 올리고
              NEXT_PUBLIC_APP_URL을 설정하면 바로 공유할 수 있습니다.
            </p>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/s/${share.id}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
            >
              <ExternalLink className="h-3.5 w-3.5" /> 열어 보기
            </a>
            <a
              href={`https://x.com/intent/post?${new URLSearchParams({ text: playlist.title, url: share.url })}`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center rounded-[2px] border border-hairline-strong px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
            >
              X에 올리기
            </a>
            {canNativeShare && (
              <button
                type="button"
                onClick={() => void nativeShare()}
                className="inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong px-3 py-1.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
              >
                <Share2 className="h-3.5 w-3.5" /> 다른 앱
              </button>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void handleDelete(share.id)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-[2px] px-2 py-1.5 text-[13px] text-muted transition-colors hover:bg-neg-soft hover:text-neg disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" /> 링크 지우기
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleCreate()}
            className="inline-flex w-full items-center justify-center gap-2 rounded-[2px] bg-accent px-4 py-2.5 text-sm font-semibold text-accent-contrast transition-opacity hover:opacity-85 disabled:opacity-50"
          >
            {busy === "create" && <Loader2 className="h-4 w-4 animate-spin" />}
            링크 만들고 복사
          </button>
          {deleted && (
            <p role="status" className="mt-2 text-[13px] text-muted">
              링크를 지웠습니다. 이제 열리지 않습니다.
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[13px] text-neg">
          {error}
        </p>
      )}

      <OtherLinks
        shares={myShares.filter((item) => item.id !== share?.id)}
        disabled={busy !== null}
        onDelete={(id) => void handleDelete(id)}
      />
    </section>
  );
}

function OtherLinks({
  shares,
  disabled,
  onDelete,
}: {
  shares: ShareSummary[];
  disabled: boolean;
  onDelete: (id: string) => void;
}) {
  if (shares.length === 0) return null;
  return (
    <div className="mt-6">
      <h4 className="text-[13px] font-semibold text-ink">
        전에 만든 링크{" "}
        <span className="font-normal tabular-nums text-subtle">
          {shares.length}
        </span>
      </h4>
      <ul className="mt-2 max-h-52 divide-y divide-hairline overflow-y-auto border-y border-hairline">
        {shares.map((item) => (
          <li key={item.id} className="flex items-center gap-2 py-2">
            <a
              href={`/s/${item.id}`}
              target="_blank"
              rel="noreferrer"
              className="min-w-0 flex-1 text-[13px] text-ink underline-offset-4 hover:underline"
            >
              <span className="block truncate font-medium">{item.title}</span>
              <span className="block text-xs tabular-nums text-muted">
                {item.trackCount}곡,{" "}
                {new Date(item.createdAt).toLocaleDateString("ko-KR")}
              </span>
            </a>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onDelete(item.id)}
              aria-label={`${item.title} 링크 지우기`}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] text-muted transition-colors hover:bg-neg-soft hover:text-neg disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

type CardState =
  | { status: "loading"; url: string | null }
  | { status: "ready"; url: string }
  | { status: "error"; url: null; message: string };

function CardSection({ playlist }: { playlist: GeneratedPlaylist }) {
  const [format, setFormat] = useState<CardFormat>("wide");
  const [theme, setTheme] = useState<CardTheme>(() =>
    document.documentElement.classList.contains("dark") ? "dark" : "light"
  );
  const [includeCovers, setIncludeCovers] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [card, setCard] = useState<CardState>({ status: "loading", url: null });

  const body = useMemo(
    () => JSON.stringify({ playlist, format, theme, includeCovers }),
    [playlist, format, theme, includeCovers]
  );

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl: string | null = null;

    void (async () => {
      setCard((prev) => ({ status: "loading", url: prev.url }));
      try {
        const res = await fetch("/api/card", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: controller.signal,
        });
        if (!res.ok) {
          throw new Error(await readError(res, "이미지를 만들지 못했습니다."));
        }
        const blob = await res.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setCard({ status: "ready", url: objectUrl });
      } catch (err) {
        if (controller.signal.aborted) return;
        setCard({
          status: "error",
          url: null,
          message:
            err instanceof Error ? err.message : "이미지를 만들지 못했습니다.",
        });
      }
    })();

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [body, attempt]);

  const { width, height } = CARD_FORMATS[format];

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-ink">이미지 카드</h3>
        <div className="flex items-center gap-3 text-[13px]">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink-soft">
            <input
              type="checkbox"
              checked={includeCovers}
              onChange={(e) => setIncludeCovers(e.target.checked)}
              className="h-3.5 w-3.5 accent-accent"
            />
            커버 넣기
          </label>
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-ink-soft">
            <input
              type="checkbox"
              checked={theme === "dark"}
              onChange={(e) => setTheme(e.target.checked ? "dark" : "light")}
              className="h-3.5 w-3.5 accent-accent"
            />
            어두운 배경
          </label>
        </div>
      </div>

      <div
        role="group"
        aria-label="이미지 비율"
        className="mt-3 grid grid-cols-3 gap-1.5"
      >
        {(Object.keys(CARD_FORMATS) as CardFormat[]).map((key) => (
          <button
            key={key}
            type="button"
            aria-pressed={format === key}
            onClick={() => setFormat(key)}
            className={`rounded-[2px] border px-2 py-1.5 text-center transition-colors ${
              format === key
                ? "border-accent bg-accent text-accent-contrast"
                : "border-hairline-strong text-ink-soft hover:border-ink"
            }`}
          >
            <span className="block text-[13px] font-semibold">
              {CARD_FORMATS[key].label}
            </span>
            <span className="block text-xs opacity-80">
              {CARD_FORMATS[key].hint}
            </span>
          </button>
        ))}
      </div>

      <div className="mt-3 flex h-[340px] items-center justify-center rounded-[2px] border border-hairline bg-sheet-muted p-4">
        {card.status === "error" ? (
          <div className="text-center text-[13px]">
            <p role="alert" className="text-neg">
              {card.message}
            </p>
            <button
              type="button"
              onClick={() => setAttempt((n) => n + 1)}
              className="mt-2 font-semibold text-ink underline underline-offset-4"
            >
              다시 만들기
            </button>
          </div>
        ) : card.url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={card.url}
            alt={`${playlist.title} 이미지 카드 미리보기`}
            className={`max-h-full max-w-full border border-hairline object-contain transition-opacity ${
              card.status === "loading" ? "opacity-40" : ""
            }`}
          />
        ) : (
          <Loader2
            className="h-5 w-5 animate-spin text-muted"
            aria-label="이미지를 만드는 중"
          />
        )}
      </div>

      <div className="mt-3 flex items-center justify-between gap-3">
        <span className="text-xs tabular-nums text-subtle">
          {width} × {height} PNG
        </span>
        <a
          href={card.status === "ready" ? card.url : undefined}
          download={toFileName(playlist.title, format)}
          aria-disabled={card.status !== "ready"}
          className={`inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong px-3.5 py-2 text-[13px] font-semibold text-ink transition-colors ${
            card.status === "ready"
              ? "hover:border-ink hover:bg-accent-soft"
              : "pointer-events-none opacity-45"
          }`}
        >
          <Download className="h-3.5 w-3.5" /> 이미지 저장
        </a>
      </div>
    </section>
  );
}
