/**
 * E2E 서버를 띄울 때 `node --import`로 먼저 읽는 파일. 서버가 바깥으로 보내는
 * 요청을 전부 가로채 정해진 답을 돌려준다. 앱 코드는 바꾸지 않는다.
 *
 * 모르는 주소는 오류를 내고 기록에 남긴다. 시험이 실제 키나 할당량을 쓰는 일이
 * 없도록, fetch를 거치지 않는 연결도 내 컴퓨터 밖으로는 나가지 못하게 막는다.
 */
import { appendFileSync } from "node:fs";
import net from "node:net";
import { PIXEL_PNG } from "./pixel.mjs";

const LOG_FILE = process.env.ANITUNE_E2E_LOG;
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function record(entry) {
  if (LOG_FILE) appendFileSync(LOG_FILE, `${JSON.stringify(entry)}\n`);
}

const realFetch = globalThis.fetch;
const realConnect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function connect(...args) {
  const [first] = Array.isArray(args[0]) ? args[0] : args;
  const host =
    typeof first === "object" && first !== null
      ? first.path
        ? "localhost"
        : (first.host ?? "localhost")
      : typeof args[1] === "string"
        ? args[1]
        : "localhost";
  if (!LOOPBACK.has(host)) {
    record({ kind: "blocked", url: `socket://${host}` });
    throw new Error(`E2E: 바깥 연결을 막았습니다 (${host})`);
  }
  return realConnect.apply(this, args);
};

const json = (body, status = 200) => Response.json(body, { status });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 같은 글자는 항상 같은 값이 되는 영상 ID (11자) */
function videoIdFor(text) {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (const char of text) {
    a = Math.imul(a ^ char.codePointAt(0), 0x01000193) >>> 0;
    b = Math.imul(b ^ char.codePointAt(0), 0x85ebca6b) >>> 0;
  }
  return `${a.toString(36)}${b.toString(36)}00000000000`.slice(0, 11);
}

// ---------------------------------------------------------------- Gemini

const SECTIONS = ["오프닝", "빌드업", "피크", "감정 전환", "앵콜"];
/** 흐름 다듬기가 할 일이 생기도록 섹션과 어긋나게 섞어 둔다. */
const ENERGIES = [88, 35, 60, 95, 42, 71, 80, 55, 66, 48, 91, 39];
let songCount = 0;

function makeSong(kind, section, energy) {
  songCount += 1;
  const code = String(songCount).padStart(5, "0");
  return {
    scene: "anime",
    title: `${kind}の歌${code}`,
    titleRomaji: `${kind === "追加" ? "Tsuika" : kind === "交換" ? "Koukan" : "Senkyoku"} no Uta ${code}`,
    artist: `歌手${code}`,
    artistRomaji: `Singer ${code}`,
    animeTitle: `작품 ${code}`,
    animeTitleJapanese: `作品${code}`,
    animeTitleRomaji: `Work ${code}`,
    themeType: ["OP", "ED", "INSERT"][songCount % 3],
    themeLabel: ["OP1", "ED1", "삽입곡"][songCount % 3],
    year: 2010 + (songCount % 15),
    bpmVibe: `${80 + energy} BPM · 밴드 록`,
    reason: `${code}번 곡을 고른 이유입니다.`,
    setlistSection: section,
    composer: `作曲家${code}`,
    energy,
  };
}

function makeSetlist(count) {
  const tracks = Array.from({ length: count }, (_, i) =>
    makeSong(
      "選曲",
      SECTIONS[Math.min(4, Math.floor((i / count) * SECTIONS.length))],
      ENERGIES[i % ENERGIES.length]
    )
  );
  return {
    title: `시험 셋리 ${tracks[0].title.slice(-5)}`,
    description: "E2E에서 만든 셋리입니다.",
    curatorSummary: "잔잔하게 시작해 크게 터뜨리고 여운으로 끝냅니다.",
    tracks,
  };
}

async function gemini(body) {
  const prompt = String(body.input ?? "");
  // 메모에 이 표시를 넣은 시험만 실패한다. 400은 SDK가 다시 보내지 않는다.
  if (prompt.includes("E2E_GEMINI_FAIL")) {
    return json({ error: { code: 400, message: "bad key" } }, 400);
  }

  let answer;
  const extendCount = prompt.match(/추가 트랙 (\d+)곡/);
  if (extendCount) {
    answer = {
      tracks: Array.from({ length: Number(extendCount[1]) }, (_, i) =>
        makeSong("追加", SECTIONS[i % 5], ENERGIES[(i * 5) % 12])
      ),
    };
  } else if (prompt.includes("[교체할 대상 트랙]")) {
    answer = makeSong("交換", "피크", 77);
  } else {
    const count = Number(prompt.match(/요청 곡 수: (\d+)곡/)?.[1] ?? 12);
    answer = makeSetlist(count);
  }
  const text = JSON.stringify(answer);
  const usage = { total_output_tokens: 1, total_thought_tokens: 1 };

  if (!body.stream) {
    if (prompt.includes("E2E_SLOW")) await wait(1500);
    return json({
      id: "e2e",
      status: "completed",
      steps: [{ type: "model_output", content: [{ type: "text", text }] }],
      usage,
    });
  }

  const encoder = new TextEncoder();
  const size = Math.ceil(text.length / 8);
  return new Response(
    new ReadableStream({
      async start(controller) {
        const send = (event) =>
          controller.enqueue(
            encoder.encode(
              `event: ${event.event_type}\ndata: ${JSON.stringify(event)}\n\n`
            )
          );
        for (let i = 0; i < text.length; i += size) {
          send({
            event_type: "step.delta",
            index: 0,
            delta: { type: "text", text: text.slice(i, i + size) },
          });
          await wait(40);
        }
        send({
          event_type: "interaction.completed",
          interaction: { id: "e2e", status: "completed", usage },
        });
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } }
  );
}

// ---------------------------------------------------------------- 로그인

/**
 * 시험은 인증 코드에 계정 이름을 적어 보낸다. 그 이름이 토큰과 채널 ID까지
 * 이어지므로, 동시에 도는 시험끼리 계정이 겹치지 않는다.
 */
function issueToken(params) {
  const name = params.get("code") ?? params.get("refresh_token");
  if (!name || name === "denied") return json({ error: "invalid_grant" }, 400);
  return json({
    access_token: `token-${name}`,
    refresh_token: name,
    expires_in: 3600,
  });
}

const accountOf = (headers) =>
  (headers.get("authorization") ?? "").replace("Bearer token-", "");

// ---------------------------------------------------------------- YouTube

async function youtube(url, method, headers, body) {
  const resource = url.pathname.replace("/youtube/v3/", "");
  const account = accountOf(headers);

  if (resource === "channels") {
    return json({
      items: [{ id: `UC_${account}`, snippet: { title: `${account} 채널` } }],
    });
  }
  if (resource === "search") {
    const q = url.searchParams.get("q") ?? "";
    if (q.includes("E2E_NO_VIDEO")) return json({ items: [] });
    const id = videoIdFor(q);
    return json({
      items: [0, 1, 2].map((n) => ({
        id: { videoId: n === 0 ? id : videoIdFor(`${q}#${n}`) },
        snippet: {
          title: n === 0 ? `${q} MV` : `${q} Official Audio ${n}`,
          channelTitle: "Official Channel",
        },
      })),
    });
  }
  if (resource === "videos") {
    return json({
      items: (url.searchParams.get("id") ?? "").split(",").map((id) => ({
        id,
        status: { embeddable: true, privacyStatus: "public" },
        contentDetails: { duration: "PT4M" },
      })),
    });
  }
  if (resource === "playlists" && method === "POST") {
    return json({ id: `PL_${account}`, snippet: body?.snippet });
  }
  if (resource === "playlistItems" && method === "POST") {
    return json({ id: "item" });
  }
  return null;
}

// ---------------------------------------------------------------- Spotify

function spotify(url, method, headers) {
  const account = accountOf(headers);
  if (url.pathname === "/v1/me") {
    return json({ id: account, display_name: `${account} 님` });
  }
  if (url.pathname === "/v1/search") {
    const q = url.searchParams.get("q") ?? "";
    const [name, artist] = q.split(" ");
    return json({
      tracks: {
        items: [
          {
            uri: `spotify:track:${videoIdFor(q)}`,
            name,
            artists: [{ name: artist ?? "" }],
            popularity: 50,
          },
        ],
      },
    });
  }
  if (method === "POST" && url.pathname.endsWith("/playlists")) {
    return json({
      id: `SP_${account}`,
      external_urls: { spotify: `https://open.spotify.com/playlist/SP_${account}` },
    });
  }
  if (method === "POST" && url.pathname.endsWith("/tracks")) return json({});
  return null;
}

// ---------------------------------------------------------------- AniList

function anilist(body) {
  const { search, perPage = 1 } = body?.variables ?? {};
  if (!search) return json({ data: { MediaListCollection: { lists: [] } } });
  return json({
    data: {
      Page: {
        media: Array.from({ length: Math.min(perPage, 2) }, (_, i) => ({
          id: i + 1,
          seasonYear: 2022,
          genres: ["Music"],
          title: {
            romaji: `${search} ${i + 1}기`,
            native: `${search}`,
            english: i === 0 ? `${search} TV` : null,
          },
          coverImage: {
            large: `https://s4.anilist.co/e2e/${encodeURIComponent(search)}.png`,
          },
        })),
      },
    },
  });
}

// ---------------------------------------------------------------- 연결

async function answer(url, method, headers, body, rawBody) {
  switch (url.host) {
    case "generativelanguage.googleapis.com":
      return gemini(body);
    case "oauth2.googleapis.com":
    case "accounts.spotify.com":
      return issueToken(new URLSearchParams(rawBody));
    case "www.googleapis.com":
      return youtube(url, method, headers, body);
    case "api.spotify.com":
      return spotify(url, method, headers);
    case "graphql.anilist.co":
      return anilist(body);
    case "s4.anilist.co":
    case "i.ytimg.com":
      return new Response(PIXEL_PNG, {
        headers: { "Content-Type": "image/png" },
      });
    default:
      return null;
  }
}

globalThis.fetch = async function e2eFetch(input, init) {
  const target = input instanceof Request ? input.url : String(input);
  const url = new URL(target, "http://localhost");
  if (LOOPBACK.has(url.hostname) || !url.protocol.startsWith("http")) {
    return realFetch(input, init);
  }

  const request = new Request(input, init);
  const rawBody = request.body ? await request.text() : "";
  let body = null;
  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    // 로그인 토큰 요청은 JSON이 아니다.
  }

  const { method, headers } = request;
  const response = await answer(url, method, headers, body, rawBody);
  record({
    kind: response ? "call" : "blocked",
    host: url.host,
    path: url.pathname,
    method,
    account: accountOf(headers) || undefined,
    // Gemini에 보낸 글과 재생목록에 넣은 영상만 시험에서 확인한다.
    body: url.host.includes("oauth2") ? undefined : body,
    url: response ? undefined : target,
  });
  if (!response) throw new Error(`E2E: 준비하지 않은 외부 요청 ${target}`);
  return response;
};
