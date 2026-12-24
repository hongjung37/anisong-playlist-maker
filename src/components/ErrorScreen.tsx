"use client";

/** 화면을 그리다 실패했을 때의 공통 안내. 저장된 데이터는 서버에 그대로 있다. */
export function ErrorScreen({
  digest,
  onRetry,
}: {
  digest?: string;
  onRetry: () => void;
}) {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-paper px-6 text-center">
      <h1 className="text-xl font-bold tracking-[-0.02em] text-ink">
        화면을 그리지 못했습니다
      </h1>
      <p className="mt-2 max-w-[44ch] text-sm leading-relaxed text-muted">
        보관함에 저장된 셋리는 그대로 있습니다. 다시 열어도 같은 문제가 나오면
        아래 번호와 함께 알려 주세요.
      </p>
      {digest && (
        <p className="mt-3 text-[13px] tabular-nums text-subtle">
          오류 번호 {digest}
        </p>
      )}
      <div className="mt-6 flex gap-2">
        <button
          type="button"
          onClick={onRetry}
          className="rounded-[2px] bg-accent px-4 py-2.5 text-sm font-semibold text-accent-contrast transition-opacity hover:opacity-85"
        >
          다시 열기
        </button>
        {/* 라우터 상태가 깨졌을 수 있으므로 전체를 새로 불러온다. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a
          href="/"
          className="rounded-[2px] border border-hairline-strong px-4 py-2.5 text-sm font-semibold text-ink transition-colors hover:border-ink"
        >
          처음으로
        </a>
      </div>
    </main>
  );
}
