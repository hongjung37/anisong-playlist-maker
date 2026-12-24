import type { GeneratedPlaylist, PlaylistTrack } from "@/types/playlist";

export function makeTrack(
  overrides: Partial<PlaylistTrack> = {}
): PlaylistTrack {
  return {
    id: "t1",
    title: "曲",
    titleRomaji: "Kyoku",
    artist: "歌手",
    artistRomaji: "Kashu",
    animeTitle: "작품",
    animeTitleJapanese: "作品",
    animeTitleRomaji: "Sakuhin",
    themeType: "OP",
    themeLabel: "OP",
    year: 2024,
    bpmVibe: "130 BPM · 록",
    reason: "이유",
    coverImage: null,
    youtubeVideoId: null,
    youtubeUrl: "",
    youtubeMusicUrl: "",
    spotifyUri: null,
    spotifyUrl: "",
    ...overrides,
  };
}

/** 에너지만 다른 곡 목록. 아티스트는 모두 다르다. */
export function makeTracks(energies: number[]): PlaylistTrack[] {
  return energies.map((energy, i) =>
    makeTrack({
      id: `t${i}`,
      title: `곡 ${i}`,
      artist: `가수 ${i}`,
      energy,
    })
  );
}

export function makePlaylist(
  tracks: PlaylistTrack[],
  overrides: Partial<GeneratedPlaylist> = {}
): GeneratedPlaylist {
  return {
    title: "셋리",
    description: "설명",
    curatorSummary: "요약",
    mode: "demo-fallback",
    tracks,
    ...overrides,
  };
}
