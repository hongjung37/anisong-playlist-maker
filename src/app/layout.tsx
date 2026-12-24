import type { Metadata, Viewport } from "next";
import "./globals.css";

const SITE_NAME = "AniTune";
const TITLE = "AniTune — 흐름이 있는 애니송 셋리";
const DESCRIPTION =
  "좋아하는 작품을 고르면 오프닝부터 앵콜까지 순서를 짠 애니송 셋리를 만들어 줍니다. 링크와 이미지로 공유하고 YouTube Music, Spotify에 저장하세요.";

export const metadata: Metadata = {
  metadataBase: new URL(
    process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"
  ),
  title: { default: TITLE, template: `%s — ${SITE_NAME}` },
  description: DESCRIPTION,
  applicationName: SITE_NAME,
  openGraph: {
    type: "website",
    siteName: SITE_NAME,
    locale: "ko_KR",
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0b111a" },
  ],
};

// 한글과 일본어 한자를 각 언어의 자형으로 그리는 글꼴. 화면에 나온 글자 조각만 받는다.
// npm 경로는 패키지가 커서 jsDelivr가 거절하므로 GitHub 경로를 쓴다.
const FONT_STYLESHEET =
  "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard-jp/dist/web/variable/pretendardvariable-jp-dynamic-subset.min.css";

const THEME_INIT_SCRIPT = `
(function() {
  try {
    var saved = localStorage.getItem('anitune_theme');
    var prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (saved === 'dark' || (!saved && prefersDark)) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  } catch (e) {}
})();
`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" suppressHydrationWarning className="h-full antialiased">
      <head>
        <link
          rel="preconnect"
          href="https://cdn.jsdelivr.net"
          crossOrigin="anonymous"
        />
        <link rel="stylesheet" href={FONT_STYLESHEET} precedence="default" />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-full bg-paper text-ink-soft selection:bg-accent-soft-strong selection:text-ink">
        {children}
      </body>
    </html>
  );
}
