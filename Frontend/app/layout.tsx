import type { Metadata, Viewport } from "next";
import { IBM_Plex_Sans_KR } from "next/font/google";
import { GoogleAnalytics } from "@next/third-parties/google";
import "./globals.css";

// GA4 측정 ID — 웹페이지에 공개되는 값이라 코드에 둬도 된다
const GA_ID = "G-7F9WX7DGKF";

// 숫자 폭이 일정한 고딕 하나로 통일 — "3 / 20"·순서 번호가 흔들리지 않게. 빌드 때 파일로 받아 함께 배포된다
const plexSansKr = IBM_Plex_Sans_KR({
  weight: ["400", "500", "600"],
  subsets: ["latin"],
  display: "swap",
  variable: "--font-plex",
});

export const metadata: Metadata = {
  title: "GridFlow",
  description: "테마에 어울리는 사진을 골라 캐러셀 순서를 추천해요",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f2f2f2" },
    { media: "(prefers-color-scheme: dark)", color: "#161616" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" className={plexSansKr.variable}>
      <body>{children}</body>
      {/* 화면이 뜬 뒤 GA4 스크립트를 불러와 방문(페이지 열람)을 기록 */}
      <GoogleAnalytics gaId={GA_ID} />
    </html>
  );
}
