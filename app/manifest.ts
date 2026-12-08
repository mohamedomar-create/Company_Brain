import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Company Brain",
    short_name: "Brain",
    start_url: "/chat",
    display: "standalone",
    background_color: "#f6f7f5",
    theme_color: "#0f5257",
    dir: "rtl",
    lang: "ar",
    icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }],
  };
}
