/**
 * 메뉴를 닫으면 안에 있던 포커스가 사라져 키보드 사용자가 화면 맨 위로 튕긴다.
 * 닫기 직전에 불러, 메뉴를 연 버튼으로 포커스를 돌려준다.
 * 메뉴를 감싼 요소에는 data-menu를, 여는 버튼에는 aria-expanded를 단다.
 */
export function returnFocusToMenuButton() {
  document.activeElement
    ?.closest("[data-menu]")
    ?.querySelector<HTMLElement>('[aria-expanded="true"]')
    ?.focus({ preventScroll: true });
}
