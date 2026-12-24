/** 아라비아 숫자를 한국어로 읽었을 때 받침에 맞는 "로/으로"를 붙인다. */
export function withRo(value: number): string {
  const lastDigit = Math.abs(Math.round(value)) % 10;
  // 영·십·백(0), 삼(3), 육(6)만 ㄹ이 아닌 받침으로 끝난다.
  return `${value}${lastDigit === 0 || lastDigit === 3 || lastDigit === 6 ? "으로" : "로"}`;
}
