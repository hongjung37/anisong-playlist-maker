import type { PlaylistGenerateRequest } from "@/types/playlist";

export const PRESETS: Array<{
  label: string;
  data: Partial<PlaylistGenerateRequest>;
}> = [
  {
    label: "청춘 밴드 록",
    data: {
      scenes: ["anime"],
      seeds: ["봇치 더 록!", "걸즈 밴드 크라이"],
      moods: ["질주감 / 열혈", "청량 / 여름"],
      genres: ["기타록 / 밴드"],
      themeTypes: ["OP", "ED", "INSERT"],
      era: "2020s",
      popularityLevel: 3,
      prompt:
        "기타와 베이스가 돋보이는 극중 라이브 및 밴드 곡 위주로 이어지게 구성해 줘.",
    },
  },
  {
    label: "새벽 감성 ED",
    data: {
      scenes: ["anime"],
      seeds: ["장송의 프리렌", "바케모노가타리"],
      moods: ["새벽 감성", "울컥 / 감동"],
      genres: ["어쿠스틱 / 피아노 발라드"],
      themeTypes: ["ED", "INSERT"],
      era: "ALL",
      popularityLevel: 3,
      prompt: "새벽에 혼자 듣기 좋은 잔잔한 도입부에서 후렴에 벅차오르는 흐름.",
    },
  },
  {
    label: "다크 배틀",
    data: {
      scenes: ["anime"],
      seeds: ["주술회전", "체인소 맨"],
      moods: ["다크 / 비장함", "질주감 / 열혈"],
      genres: ["기타록 / 밴드", "일렉트로 / 퓨처베이스"],
      themeTypes: ["OP", "OST"],
      era: "2020s",
      popularityLevel: 2,
      prompt: "강렬한 비트와 어두운 분위기의 최신 다크 판타지 배틀 트랙 중심.",
    },
  },
  {
    label: "이세계 · 오케스트라",
    data: {
      scenes: ["anime"],
      seeds: ["Re:제로부터 시작하는 이세계 생활", "알드노아. 제로"],
      moods: ["몽환 / 이세계", "울컥 / 감동"],
      genres: ["심포닉 / 오케스트라"],
      themeTypes: ["OP", "ED", "OST", "INSERT"],
      era: "ALL",
      popularityLevel: 3,
      prompt:
        "신스와 오케스트라 스케일이 큰 웅장한 곡들과 몽환적인 엔딩을 섞어 줘.",
    },
  },
  {
    label: "나나히라 · 전파",
    data: {
      scenes: ["rhythm_doujin", "anime"],
      seeds: ["나나히라", "Camellia"],
      moods: ["발랄 / 일상", "질주감 / 열혈"],
      genres: ["전파송 / 덴파", "유로비트 / 하이테크"],
      themeTypes: ["DOUJIN", "RHYTHM", "OP", "CHARACTER"],
      era: "ALL",
      popularityLevel: 3,
      prompt:
        "나나히라·Confetto 특유의 하이톤 전파송과 결이 맞는 리듬게임/애니 전파곡을 자연스럽게 이어줘.",
    },
  },
  {
    label: "보카로 록 × 밴드",
    data: {
      scenes: ["anime", "vocaloid"],
      vocaloidVocalMode: "original_only",
      seeds: ["봇치 더 록!", "wowaka", "Orangestar"],
      moods: ["질주감 / 열혈", "울컥 / 감동"],
      genres: ["기타록 / 밴드", "보컬로이드 / 우타이테계"],
      themeTypes: ["OP", "INSERT", "VOCALOID"],
      era: "ALL",
      popularityLevel: 3,
      prompt:
        "빠른 기타 리프와 피아노 록 사운드를 다리 삼아 밴드 애니송과 보카로 록을 매끄럽게 교차해 줘.",
    },
  },
  {
    label: "리듬게임 보스곡",
    data: {
      scenes: ["rhythm_doujin"],
      seeds: ["SOUND VOLTEX", "t+pazolite", "USAO"],
      moods: ["긴박 / 배틀", "질주감 / 열혈"],
      genres: ["유로비트 / 하이테크", "일렉트로 / 퓨처베이스"],
      themeTypes: ["RHYTHM", "DOUJIN"],
      era: "ALL",
      popularityLevel: 3,
      prompt:
        "고BPM 해피하드코어, 스피드코어, 아트코어 중심으로 점차 템포가 끓어오르는 아케이드 셋리.",
    },
  },
];
