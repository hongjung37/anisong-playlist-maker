"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";

/**
 * 내용 높이에 맞춰 늘어나는 textarea. CSS field-sizing이 처리하고, 이를 모르는
 * 브라우저에서만 높이를 직접 잰다. 없으면 긴 제목이 한 줄로 잘린다.
 */
export function AutoGrowTextarea({
  className = "",
  value,
  ...props
}: ComponentProps<"textarea">) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element || CSS.supports("field-sizing", "content")) return;

    let lastWidth = -1;
    const fit = () => {
      const borders = element.offsetHeight - element.clientHeight;
      element.style.height = "auto";
      element.style.height = `${element.scrollHeight + borders}px`;
      lastWidth = element.clientWidth;
    };
    fit();
    // 폭이 바뀌면 줄 수가 달라진다. 높이 변화에는 반응하지 않아야 반복되지 않는다.
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== lastWidth) fit();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [value]);

  return (
    <textarea
      {...props}
      ref={ref}
      rows={1}
      value={value}
      className={`field-sizing-content block w-full resize-none overflow-hidden ${className}`}
    />
  );
}
