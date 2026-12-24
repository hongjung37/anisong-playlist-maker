import { readFile } from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import { areaPath, smoothPath, type PlotPoint } from "@/lib/arc-geometry";
import { loadCovers } from "@/lib/card/covers";
import {
  CARD_FORMATS,
  type CardFormat,
  type CardTheme,
} from "@/lib/card/options";
import { buildSetlistArc, type SetlistArc } from "@/lib/setlist-arc";
import type { GeneratedPlaylist, PlaylistTrack } from "@/types/playlist";

interface Palette {
  paper: string;
  ink: string;
  muted: string;
  hairline: string;
  fill: string;
  band: string;
  tile: string;
  peak: string;
}

const PALETTES: Record<CardTheme, Palette> = {
  light: {
    paper: "#ffffff",
    ink: "#012b55",
    muted: "#546e87",
    hairline: "#cbd5e1",
    fill: "rgba(1, 43, 85, 0.08)",
    band: "#f3f6f9",
    tile: "#dfe7ee",
    peak: "#9e2a3b",
  },
  dark: {
    paper: "#0b111a",
    ink: "#eef2f6",
    muted: "#9eb3c8",
    hairline: "#34414f",
    fill: "rgba(180, 198, 217, 0.13)",
    band: "#111a26",
    tile: "#243140",
    peak: "#ea8695",
  },
};

const FONT_FAMILY = "Pretendard JP";

let fontsPromise: Promise<
  Array<{ name: string; data: Buffer; weight: 500 | 700; style: "normal" }>
> | null = null;

function loadFonts() {
  fontsPromise ??= Promise.all(
    (
      [
        ["PretendardJP-Medium.otf", 500],
        ["PretendardJP-Bold.otf", 700],
      ] as const
    ).map(async ([file, weight]) => ({
      name: FONT_FAMILY,
      data: await readFile(path.join(process.cwd(), "assets", "fonts", file)),
      weight,
      style: "normal" as const,
    }))
  ).catch((err) => {
    fontsPromise = null;
    throw err;
  });
  return fontsPromise;
}

/** 이모지는 외부 서버에서 그림을 받아 와야 해서, 카드에서는 뺀다. */
function cardText(value: string, max: number): string {
  const clean = value
    .replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean);
  return chars.length > max
    ? `${chars
        .slice(0, max - 1)
        .join("")
        .trimEnd()}…`
    : clean;
}

interface ArcPlotProps {
  arc: SetlistArc;
  tracks: PlaylistTrack[];
  covers: Map<string, string>;
  palette: Palette;
  width: number;
  height: number;
  /** 곡이 많을 때도 커버가 이보다 커지지 않는다. */
  maxCoverWidth: number;
  labelSize: number;
}

/** 곡마다 커버를 에너지 높이에 세운 커브. AniTune 카드의 얼굴이다. */
function ArcPlot({
  arc,
  tracks,
  covers,
  palette,
  width,
  height,
  maxCoverWidth,
  labelSize,
}: ArcPlotProps) {
  const count = arc.points.length;
  const pitch = width / count;
  const coverWidth = Math.floor(Math.min(maxCoverWidth, pitch * 0.82));
  const coverHeight = Math.round(coverWidth * 1.4);
  const labelHeight = Math.round(labelSize * 2.4);
  const plotHeight = height - labelHeight;
  const top = coverHeight / 2 + 6;
  const bottom = plotHeight - coverHeight / 2 - 10;

  const energies = arc.points.map((p) => p.energy);
  const low = Math.min(...energies);
  const span = Math.max(30, Math.max(...energies) - low);
  const plotted: PlotPoint[] = arc.points.map((p, i) => ({
    x: pitch * (i + 0.5),
    y: bottom - ((p.energy - low) / span) * (bottom - top),
  }));
  const edge: PlotPoint[] = [
    { x: 0, y: plotted[0].y },
    ...plotted,
    { x: width, y: plotted[count - 1].y },
  ];

  return (
    <div style={{ display: "flex", position: "relative", width, height }}>
      {arc.sections.map((section, i) => {
        const left = pitch * section.start;
        const sectionWidth = pitch * (section.end - section.start + 1);
        const fits = sectionWidth > section.label.length * labelSize * 0.86 + 8;
        return (
          <div
            key={section.start}
            style={{
              display: "flex",
              position: "absolute",
              left,
              top: 0,
              width: sectionWidth,
              height,
              backgroundColor: i % 2 === 0 ? palette.band : palette.paper,
              alignItems: "flex-end",
              paddingLeft: 8,
              whiteSpace: "nowrap",
              paddingBottom: Math.round(labelSize * 0.6),
              fontSize: labelSize,
              fontWeight: 500,
              color: palette.muted,
            }}
          >
            {fits ? section.label : ""}
          </div>
        );
      })}
      <svg
        width={width}
        height={plotHeight}
        viewBox={`0 0 ${width} ${plotHeight}`}
        style={{ position: "absolute", left: 0, top: 0 }}
      >
        <path d={areaPath(edge, plotHeight)} fill={palette.fill} />
        <path
          d={smoothPath(edge)}
          fill="none"
          stroke={palette.ink}
          strokeWidth={4}
        />
      </svg>
      {plotted.map((point, i) => {
        const cover = covers.get(tracks[i].coverImage ?? "");
        const isPeak = i === arc.peakIndex;
        const border = isPeak ? 4 : 2;
        return (
          <div
            key={arc.points[i].trackId}
            style={{
              display: "flex",
              position: "absolute",
              left: Math.round(point.x - coverWidth / 2),
              top: Math.round(point.y - coverHeight / 2),
              width: coverWidth,
              height: coverHeight,
              backgroundColor: palette.tile,
              border: `${border}px solid ${isPeak ? palette.peak : palette.paper}`,
              alignItems: "center",
              justifyContent: "center",
              color: palette.ink,
              fontSize: Math.round(coverWidth * 0.36),
              fontWeight: 700,
            }}
          >
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cover}
                alt=""
                width={coverWidth - border * 2}
                height={coverHeight - border * 2}
                style={{ objectFit: "cover" }}
              />
            ) : (
              String(i + 1)
            )}
          </div>
        );
      })}
    </div>
  );
}

function TrackList({
  tracks,
  palette,
  limit,
  size,
  width,
}: {
  tracks: PlaylistTrack[];
  palette: Palette;
  limit: number;
  size: number;
  width: number;
}) {
  const visible = tracks.slice(0, limit);
  const rest = tracks.length - visible.length;
  return (
    <div style={{ display: "flex", flexDirection: "column", width }}>
      {visible.map((track, i) => (
        <div
          key={track.id}
          style={{
            display: "flex",
            alignItems: "center",
            borderTop: `1px solid ${palette.hairline}`,
            padding: `${Math.round(size * 0.44)}px 0`,
            fontSize: size,
          }}
        >
          <div
            style={{ display: "flex", width: size * 2, color: palette.muted }}
          >
            {i + 1}
          </div>
          <div
            style={{
              display: "flex",
              flex: 1,
              fontWeight: 700,
              color: palette.ink,
            }}
          >
            {cardText(track.title, 22)}
          </div>
          <div
            style={{
              display: "flex",
              color: palette.muted,
              fontSize: Math.round(size * 0.84),
            }}
          >
            {cardText(track.animeTitle || track.artist, 16)}
          </div>
        </div>
      ))}
      {rest > 0 ? (
        <div
          style={{
            display: "flex",
            borderTop: `1px solid ${palette.hairline}`,
            paddingTop: Math.round(size * 0.5),
            fontSize: Math.round(size * 0.84),
            color: palette.muted,
          }}
        >
          {`그리고 ${rest}곡 더`}
        </div>
      ) : null}
    </div>
  );
}

function titleSize(title: string, base: number): number {
  const length = Array.from(title).length;
  if (length > 30) return Math.round(base * 0.66);
  if (length > 20) return Math.round(base * 0.8);
  return base;
}

export async function renderSetlistCard(
  playlist: GeneratedPlaylist,
  options: { format: CardFormat; theme: CardTheme; includeCovers?: boolean }
): Promise<ImageResponse> {
  const { width, height } = CARD_FORMATS[options.format];
  const palette = PALETTES[options.theme];
  // 60곡까지 담을 수 있지만 카드에서는 24곡이 넘으면 커버가 알아볼 수 없이 작아진다.
  const tracks = playlist.tracks.slice(0, 24);
  const arc = buildSetlistArc(tracks);
  const [fonts, { covers, complete }] = await Promise.all([
    loadFonts(),
    options.includeCovers === false
      ? Promise.resolve({ covers: new Map<string, string>(), complete: true })
      : loadCovers(tracks.map((track) => track.coverImage)),
  ]);

  const title = cardText(playlist.title, 44);
  const peak = arc.points[arc.peakIndex];
  const artists = Array.from(new Set(playlist.tracks.map((t) => t.artist)));
  const lineup = cardText(
    artists.slice(0, 4).join(", ") +
      (artists.length > 4 ? ` 외 ${artists.length - 4}팀` : ""),
    64
  );
  const wide = options.format === "wide";
  const story = options.format === "story";
  const margin = wide ? 56 : 72;
  const headingSize = titleSize(title, wide ? 62 : story ? 96 : 78);

  const header = (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        padding: `${wide ? 48 : story ? 130 : 68}px ${margin}px ${story ? 40 : 0}px`,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          fontSize: wide ? 24 : 32,
          color: palette.muted,
          marginBottom: wide ? 16 : 28,
        }}
      >
        <div style={{ display: "flex", fontWeight: 700, color: palette.ink }}>
          AniTune
        </div>
        <div style={{ display: "flex" }}>{`${playlist.tracks.length}곡`}</div>
      </div>
      <div
        style={{
          display: "flex",
          fontSize: headingSize,
          fontWeight: 700,
          lineHeight: 1.18,
          letterSpacing: "-0.03em",
          color: palette.ink,
          wordBreak: "keep-all",
        }}
      >
        {title}
      </div>
      <div
        style={{
          display: "flex",
          marginTop: wide ? 12 : 22,
          fontSize: wide ? 24 : 32,
          lineHeight: 1.4,
          color: palette.muted,
        }}
      >
        {wide || !peak
          ? lineup
          : `가장 뜨거운 순간은 ${peak.index + 1}번 ${cardText(peak.title, 20)}`}
      </div>
    </div>
  );

  const plot = (
    <ArcPlot
      arc={arc}
      tracks={tracks}
      covers={covers}
      palette={palette}
      width={width}
      height={wide ? 350 : story ? 600 : 640}
      maxCoverWidth={wide ? 84 : story ? 104 : 92}
      labelSize={wide ? 19 : 25}
    />
  );

  return new ImageResponse(
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width,
        height,
        backgroundColor: palette.paper,
        fontFamily: FONT_FAMILY,
        fontWeight: 500,
      }}
    >
      {header}
      {wide ? (
        plot
      ) : (
        <div style={{ display: "flex", flexDirection: "column" }}>
          {plot}
          <div
            style={{
              display: "flex",
              padding: `${story ? 48 : 0}px ${margin}px ${story ? 130 : 0}px`,
            }}
          >
            {story ? (
              <TrackList
                tracks={playlist.tracks}
                palette={palette}
                limit={9}
                size={32}
                width={width - margin * 2}
              />
            ) : null}
          </div>
        </div>
      )}
    </div>,
    {
      width,
      height,
      fonts,
      headers: {
        // 커버를 다 받지 못한 이미지는 오래 남기지 않는다.
        "Cache-Control": complete
          ? "public, max-age=3600, s-maxage=604800, stale-while-revalidate=86400"
          : "public, max-age=60, s-maxage=300",
      },
    }
  );
}
