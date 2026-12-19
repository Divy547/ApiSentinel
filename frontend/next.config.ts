import type { NextConfig } from "next";

// The backend URL is read on the server only. The browser never sees it: it calls
// /api/* on this site, and Next forwards the request. That keeps the session cookie
// first-party even though the backend lives on another domain.
const backendUrl = (process.env.BACKEND_URL || "http://localhost:3001").replace(/\/+$/, "");

const nextConfig: NextConfig = {
  // The browser tests build into a folder of their own, so they never replace the one in use.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${backendUrl}/api/:path*` }];
  },
};

export default nextConfig;
