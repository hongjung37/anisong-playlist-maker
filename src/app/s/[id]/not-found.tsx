import Link from "next/link";

export default function ShareNotFound() {
  return (
    <div className="py-20 text-center">
      <h1 className="text-xl font-bold tracking-[-0.02em] text-ink">
        열 수 없는 셋리입니다
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        만든 사람이 링크를 지웠거나 주소가 잘못되었습니다.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex rounded-[2px] bg-accent px-4 py-2.5 text-sm font-semibold text-accent-contrast transition-opacity hover:opacity-85"
      >
        새 셋리 만들기
      </Link>
    </div>
  );
}
