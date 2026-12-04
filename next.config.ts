import type { NextConfig } from "next";

// pdfkit loads its built-in font metrics with a runtime require ("#standard-fonts/*"),
// which Next's file tracing can't follow, so the files must be included explicitly
// or PDF routes fail on Vercel with MODULE_NOT_FOUND.
const PDF_FONTS = ["./node_modules/pdfkit/js/standard-fonts/**/*"];

const nextConfig: NextConfig = {
  // PGlite ships WASM + data files that must be loaded from node_modules, not bundled.
  serverExternalPackages: ["stripe", "@electric-sql/pglite", "postgres", "pdfkit"],
  outputFileTracingIncludes: {
    "/api/products/[id]/pdf": PDF_FONTS,
    "/api/download/[token]": PDF_FONTS,
  },
  ...(process.env.DP_STANDALONE ? { output: "standalone" as const } : {}),
};

export default nextConfig;
