import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

const contentSecurityPolicy = [
  "default-src 'self'",
  // 테마 초기화와 Next.js 부트스트랩이 인라인 스크립트를 쓴다.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://www.youtube.com https://s.ytimg.com`,
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "font-src 'self' https://cdn.jsdelivr.net",
  "img-src 'self' data: blob: https:",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
  `connect-src 'self'${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // E2E는 실행 중인 앱의 .next를 덮어쓰지 않도록 다른 폴더에 빌드한다.
  distDir: process.env.ANITUNE_DIST_DIR || ".next",
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  // 이미지 카드가 실행 중에 읽는 글꼴을 배포 묶음에 넣는다.
  outputFileTracingIncludes: {
    "/api/card": ["./assets/fonts/*.otf"],
    "/s/[id]/opengraph-image": ["./assets/fonts/*.otf"],
    "/opengraph-image": ["./assets/fonts/*.otf"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // YouTube 임베드는 출처를 확인하므로 no-referrer로 바꾸면 재생이 막힌다.
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      {
        // 방문자마다 답이 다르다. 생성 응답은 스트림이라 경로에서 직접 정한다.
        source: "/api/:path((?!playlist/generate).*)",
        headers: [{ key: "Cache-Control", value: "private, no-store" }],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
