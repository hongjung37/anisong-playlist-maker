export interface ShortcutGroup {
  title: string;
  items: Array<{ keys: string[]; description: string }>;
}

export const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: "곡 다루기",
    items: [
      { keys: ["J", "K"], description: "다음 곡, 이전 곡 선택" },
      { keys: ["Enter"], description: "선택한 곡의 상세 카드 열고 닫기" },
      { keys: ["P"], description: "선택한 곡 재생" },
      {
        keys: ["Shift", "J / K"],
        description: "선택한 곡을 아래로, 위로 옮기기",
      },
      { keys: ["R"], description: "다른 곡으로 교체" },
      { keys: ["B"], description: "아는 곡으로 표시하거나 해제" },
      { keys: ["X"], description: "셋리에서 빼기 (되돌리기 가능)" },
    ],
  },
  {
    title: "재생",
    items: [
      { keys: ["Space"], description: "재생, 일시정지" },
      { keys: ["Shift", "← / →"], description: "이전 곡, 다음 곡" },
    ],
  },
  {
    title: "화면",
    items: [
      { keys: ["/"], description: "검색창으로 이동" },
      { keys: ["G"], description: "리스트와 커버 보기 전환" },
      { keys: ["S"], description: "공유 창 열기" },
      { keys: ["N"], description: "선곡 조건 열고 닫기" },
      { keys: ["?"], description: "이 안내 열고 닫기" },
      { keys: ["Esc"], description: "열린 창과 메뉴 닫기" },
    ],
  },
];

/** 글자를 입력하는 중이거나 브라우저·입력기의 조합키를 누른 경우 */
export function isTypingEvent(event: KeyboardEvent): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
    return true;
  }
  const target = event.target as HTMLElement | null;
  return Boolean(
    target?.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target?.tagName ?? "")
  );
}

/** 글자를 입력하는 중이거나 창이 떠 있을 때는 단축키를 무시한다. */
export function shouldIgnoreShortcut(event: KeyboardEvent): boolean {
  return (
    isTypingEvent(event) || document.querySelector('[role="dialog"]') !== null
  );
}
