import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { BrandMark } from "@/components/BrandMark";
import { SharedSetlist } from "@/components/SharedSetlist";
import { WorkspaceSkeleton } from "@/components/WorkspaceSkeleton";
import { buildSetlistArc, describeArc } from "@/lib/setlist-arc";
import { getShare } from "@/lib/share";

interface SharePageProps {
  params: Promise<{ id: string }>;
}

// 메타데이터와 본문이 같은 요청에서 파일을 두 번 읽지 않게 한다.
const loadShare = cache(getShare);

export async function generateMetadata({
  params,
}: SharePageProps): Promise<Metadata> {
  const { id } = await params;
  const share = await loadShare(id);
  if (!share) {
    return { title: "없는 셋리", robots: { index: false } };
  }

  const { playlist } = share;
  const highlights = playlist.tracks
    .slice(0, 3)
    .map((track) => track.title)
    .join(", ");
  const description = `${highlights} 등 ${playlist.tracks.length}곡. ${describeArc(buildSetlistArc(playlist.tracks))}`;
  return {
    title: playlist.title,
    description,
    // 링크를 아는 사람에게만 보이도록 검색 결과에는 올리지 않는다.
    robots: { index: false, follow: false },
    alternates: { canonical: `/s/${id}` },
    openGraph: {
      type: "article",
      siteName: "AniTune",
      locale: "ko_KR",
      url: `/s/${id}`,
      title: playlist.title,
      description,
    },
    twitter: {
      card: "summary_large_image",
      title: playlist.title,
      description,
    },
  };
}

async function ShareContent({ params }: SharePageProps) {
  const { id } = await params;
  const share = await loadShare(id);
  if (!share) notFound();
  return (
    <SharedSetlist
      shareId={share.id}
      playlist={share.playlist}
      createdAt={share.createdAt}
    />
  );
}

export default function SharePage({ params }: SharePageProps) {
  return (
    <div className="min-h-screen bg-paper text-ink-soft">
      <header className="border-b border-hairline">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-5 sm:h-16 sm:px-7">
          <Link href="/" className="flex items-center gap-2">
            <BrandMark className="h-6 w-6" />
            <span className="text-[17px] font-extrabold tracking-[-0.03em] text-ink">
              AniTune
            </span>
          </Link>
          <Link
            href="/"
            className="rounded-[2px] border border-hairline-strong px-3.5 py-2 text-[13px] font-semibold text-ink transition-colors hover:border-ink"
          >
            내 셋리 만들기
          </Link>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-5 py-8 sm:px-7 sm:py-12">
        <Suspense fallback={<WorkspaceSkeleton />}>
          <ShareContent params={params} />
        </Suspense>
      </main>
    </div>
  );
}
