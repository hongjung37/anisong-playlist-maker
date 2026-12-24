import type { MetadataRoute } from "next";

export default function robots(): MetadataRoute.Robots {
  // /s/는 막지 않는다. 막으면 메신저와 SNS가 공유 링크의 미리보기를 못 만든다.
  // 검색 결과에서 빼는 일은 공유 페이지의 noindex가 맡는다.
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" } };
}
