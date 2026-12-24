/** 셋리의 오프닝, 피크, 앵콜을 잇는 커브. 앱의 그래프와 같은 모양이다. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <rect width="24" height="24" rx="2" className="fill-accent" />
      <path
        d="M4 16.5C7.5 16.5 8.5 7 12 7s3.5 8 5.5 8S19 12.5 20 11.5"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        className="stroke-accent-contrast"
      />
      <circle cx="12" cy="7" r="2" className="fill-accent-contrast" />
    </svg>
  );
}
