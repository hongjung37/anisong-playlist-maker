/** 저장된 셋리를 불러오는 동안 첫 방문 화면이 잠깐 번쩍이지 않게 자리를 잡아 둔다. */
export function WorkspaceSkeleton() {
  return (
    <div role="status" aria-label="셋리를 불러오는 중" className="animate-pulse">
      <div className="h-8 w-2/3 max-w-md bg-hairline" />
      <div className="mt-4 h-4 w-full max-w-lg bg-hairline" />
      <div className="mt-8 h-56 w-full bg-sheet-muted" />
      <div className="mt-8 space-y-5">
        {[0, 1, 2].map((row) => (
          <div key={row} className="flex gap-4">
            <div className="h-[60px] w-[44px] bg-hairline" />
            <div className="flex-1 space-y-2 py-1">
              <div className="h-4 w-1/3 bg-hairline" />
              <div className="h-3 w-1/2 bg-hairline" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
