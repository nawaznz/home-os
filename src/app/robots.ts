import type { MetadataRoute } from "next";

/** A private household app: no search engine may crawl any of it. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: "/" } };
}
