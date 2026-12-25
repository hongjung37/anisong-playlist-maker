export interface PlotPoint {
  x: number;
  y: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * 점을 모두 지나는 매끄러운 곡선. 단조 3차 보간이라 실제 값보다 높은 봉우리나
 * 낮은 골짜기를 만들어 내지 않는다.
 */
export function smoothPath(points: PlotPoint[]): string {
  if (points.length === 0) return "";
  if (points.length === 1) return `M${round(points[0].x)} ${round(points[0].y)}`;

  const n = points.length;
  const slopes: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    slopes.push(
      (points[i + 1].y - points[i].y) / (points[i + 1].x - points[i].x || 1)
    );
  }

  const tangents = points.map((_, i) => {
    if (i === 0) return slopes[0];
    if (i === n - 1) return slopes[n - 2];
    if (slopes[i - 1] * slopes[i] <= 0) return 0;
    // 조화 평균은 오버슈트가 없다.
    return (2 * slopes[i - 1] * slopes[i]) / (slopes[i - 1] + slopes[i]);
  });

  let path = `M${round(points[0].x)} ${round(points[0].y)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const { x: x0, y: y0 } = points[i];
    const { x: x1, y: y1 } = points[i + 1];
    const third = (x1 - x0) / 3;
    path += `C${round(x0 + third)} ${round(y0 + tangents[i] * third)} ${round(x1 - third)} ${round(y1 - tangents[i + 1] * third)} ${round(x1)} ${round(y1)}`;
  }
  return path;
}

export function areaPath(points: PlotPoint[], baseline: number): string {
  if (points.length < 2) return "";
  const last = points[points.length - 1];
  return `${smoothPath(points)}L${round(last.x)} ${round(baseline)}L${round(points[0].x)} ${round(baseline)}Z`;
}
