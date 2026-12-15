import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  devIndicators: false,
  // Self-contained server bundle for the Docker image (web/Dockerfile).
  output: "standalone",
  webpack: (config, { isServer }) => {
    // @anchor-lang/core's browser build references node builtins; the server
    // routes do need them, so only stub them for the client bundle.
    if (!isServer) {
      config.resolve.fallback = { ...config.resolve.fallback, fs: false, path: false };
    }
    return config;
  },
};

export default nextConfig;
