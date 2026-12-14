import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Home OS",
    short_name: "Home",
    description: "Our household: groceries, tasks and the week ahead.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f5f7f9",
    theme_color: "#f5f7f9",
    // A long press on the app icon (Android): start a trip home in one tap.
    shortcuts: [
      {
        name: "On my way home",
        short_name: "On my way",
        description: "Tell home you're on the way, with an arrival time",
        url: "/?action=on-my-way",
        icons: [{ src: "/icons/shortcut-car.png", sizes: "96x96", type: "image/png" }],
      },
    ],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
