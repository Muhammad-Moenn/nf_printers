import type { NextConfig } from "next";
const nextConfig: NextConfig = {
  /* config options here */
  reactCompiler: true,
   images: {
   remotePatterns: [
      {
        protocol: "https",
        hostname: "utfs.io",
      },
      {
        protocol: "https",
        hostname: "**.ufs.sh",
      },
    ],
  },
  
};

export default nextConfig;
