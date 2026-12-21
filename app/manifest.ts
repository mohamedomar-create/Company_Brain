import type { MetadataRoute } from "next";

// Installable (Phase 4): PNG + maskable icons, opens on the chat, Arabic first.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Company Brain",
    short_name: "Brain",
    description: "ذاكرة الشركة ومتابعة الشغل — Company memory and follow-up",
    id: "/chat",
    start_url: "/chat",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f1f4f2",
    theme_color: "#0d5c61",
    dir: "rtl",
    lang: "ar",
    categories: ["business", "productivity"],
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
    shortcuts: [
      { name: "المحادثة", short_name: "المحادثة", url: "/chat", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
      { name: "شغلي", short_name: "شغلي", url: "/work", icons: [{ src: "/icon-192.png", sizes: "192x192" }] },
    ],
  };
}
