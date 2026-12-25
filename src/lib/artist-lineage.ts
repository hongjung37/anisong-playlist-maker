import type { PlaylistTrack } from "@/types/playlist";

export interface ArtistLineage {
  id: string;
  label: string;
  description: string;
  /** 아티스트 표기에서 찾을 이름. 원어와 로마자를 모두 둔다. */
  names: string[];
}

/**
 * 아티스트 사이의 널리 알려진 관계만 담은 작은 사전.
 * 확실하지 않은 관계는 넣지 않는다. 틀린 연결은 없는 연결보다 나쁘다.
 */
export const ARTIST_LINEAGES: ArtistLineage[] = [
  {
    id: "vocaloid-producers",
    label: "보카로P",
    description: "보컬로이드 투고로 이름을 알린 작곡가와 그들이 이끄는 유닛",
    names: [
      "米津玄師",
      "kenshi yonezu",
      "ハチ",
      "ヨルシカ",
      "yorushika",
      "yoasobi",
      "キタニタツヤ",
      "tatsuya kitani",
      "supercell",
      "wowaka",
      "ヒトリエ",
      "hitorie",
      "須田景凪",
      "keina suda",
      "バルーン",
      "deco*27",
      "orangestar",
      "ナユタン星人",
      "nayutalien",
      "いよわ",
      "iyowa",
    ],
  },
  {
    id: "sawano",
    label: "사와노 히로유키",
    description: "사와노 히로유키의 곡과 그의 프로젝트에 참여한 보컬",
    names: ["澤野弘之", "sawano", "sawanohiroyuki", "aimer"],
  },
  {
    id: "ryo-supercell",
    label: "ryo(supercell)",
    description: "ryo가 이끈 supercell과 그가 프로듀스한 EGOIST",
    names: ["supercell", "egoist"],
  },
  {
    id: "girls-band",
    label: "작중 밴드",
    description: "애니메이션 속 밴드가 실제로 노래하고 연주하는 곡",
    names: [
      "結束バンド",
      "kessoku band",
      "トゲナシトゲアリ",
      "togenashi togeari",
      "mygo!!!!!",
      "ave mujica",
      "roselia",
      "poppin'party",
      "桜高軽音部",
      "放課後ティータイム",
      "ho-kago tea time",
      "girls dead monster",
      "涼宮ハルヒ",
    ],
  },
  {
    id: "kajiura",
    label: "카지우라 유키",
    description: "카지우라 유키가 작곡·프로듀스한 유닛",
    names: ["梶浦由記", "yuki kajiura", "kalafina", "fictionjunction"],
  },
  {
    id: "tomhack",
    label: "Tom-H@ck",
    description: "Tom-H@ck이 몸담은 MYTH & ROID와 OxT",
    names: ["myth & roid", "oxt", "tom-h@ck"],
  },
  {
    id: "camellia-nanahira",
    label: "Camellia × 나나히라",
    description: "かめりあ와 ななひら의 전파·동인 콤비",
    names: ["かめりあ", "camellia", "ななひら", "nanahira"],
  },
  {
    id: "tanoc",
    label: "HARDCORE TANO*C",
    description: "HARDCORE TANO*C 레이블의 프로듀서",
    names: ["hardcore tano*c", "t+pazolite", "usao"],
  },
];

const cache = new WeakMap<object, ArtistLineage[]>();

/** 이름이 "ハチミツロケット" 속 "ハチ"처럼 다른 낱말의 일부면 무시한다. */
function mentions(haystack: string, name: string): boolean {
  // 영문 이름은 일본어와 붙여 쓰기도 하므로 영문과 숫자만 낱말로 본다.
  const wordChar = /^[\x20-\x7e]+$/.test(name) ? /[a-z0-9]/ : /[\p{L}\p{N}]/u;
  const isWordChar = (ch: string | undefined) =>
    ch !== undefined && wordChar.test(ch);

  let index = haystack.indexOf(name);
  while (index >= 0) {
    if (
      !isWordChar(haystack[index - 1]) &&
      !isWordChar(haystack[index + name.length])
    ) {
      return true;
    }
    index = haystack.indexOf(name, index + 1);
  }
  return false;
}

export function findLineages(
  track: Pick<PlaylistTrack, "artist" | "artistRomaji" | "composer">
): ArtistLineage[] {
  const cached = cache.get(track);
  if (cached) return cached;
  const haystack =
    `${track.artist} / ${track.artistRomaji} / ${track.composer ?? ""}`.toLowerCase();
  const found = ARTIST_LINEAGES.filter((lineage) =>
    lineage.names.some((name) => mentions(haystack, name))
  );
  cache.set(track, found);
  return found;
}
