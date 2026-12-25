import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-paper px-6 text-center">
      <h1 className="text-xl font-bold tracking-[-0.02em] text-ink">
        없는 페이지입니다
      </h1>
      <p className="mt-2 text-sm text-muted">주소를 다시 확인해 주세요.</p>
      <Link
        href="/"
        className="mt-6 rounded-[2px] bg-accent px-4 py-2.5 text-sm font-semibold text-accent-contrast transition-opacity hover:opacity-85"
      >
        AniTune으로 가기
      </Link>
    </main>
  );
}
