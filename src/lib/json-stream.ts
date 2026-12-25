/**
 * 아직 다 오지 않은 JSON 글에서, 최상위 배열 `key`의 완성된 객체만 차례로 꺼낸다.
 * 조각을 넣을 때마다 그 사이 새로 완성된 객체를 돌려준다.
 */
export function createArrayItemReader(key: string) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let lastString = "";
  let currentKey: string | null = null;
  let inTarget = false;
  /** 지금 읽는 객체의 글. 객체 밖이면 null. */
  let itemText: string | null = null;

  return function push(chunk: string): unknown[] {
    const items: unknown[] = [];

    for (const char of chunk) {
      if (itemText !== null) itemText += char;

      if (inString) {
        if (escaped) escaped = false;
        else if (char === "\\") escaped = true;
        else if (char === '"') inString = false;
        if (inString && depth === 1) lastString += char;
        continue;
      }

      switch (char) {
        case '"':
          inString = true;
          if (depth === 1) lastString = "";
          break;
        case ":":
          if (depth === 1) currentKey = lastString;
          break;
        case "{":
        case "[":
          if (depth === 1 && char === "[" && currentKey === key) {
            inTarget = true;
          } else if (depth === 2 && char === "{" && inTarget) {
            itemText = char;
          }
          depth += 1;
          break;
        case "}":
        case "]":
          depth -= 1;
          if (depth === 1) inTarget = false;
          if (depth === 2 && itemText !== null) {
            try {
              items.push(JSON.parse(itemText));
            } catch {
              // 전체 글을 검증할 때 드러나므로 여기서는 건너뛴다.
            }
            itemText = null;
          }
          break;
      }
    }

    return items;
  };
}
