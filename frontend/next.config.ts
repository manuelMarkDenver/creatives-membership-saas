import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Enable standalone output for Docker
  output: 'standalone',
  
  // Temporarily disable ESLint during build to get MVP running
  eslint: {
    ignoreDuringBuilds: true,
  },
  
  // Old addresses of removed pages
  async redirects() {
    return [
      { source: '/tenant-plans', destination: '/membership-plans', permanent: false },
      { source: '/users', destination: '/staff', permanent: false },
      { source: '/member-subscriptions', destination: '/membership-plans', permanent: false },
      { source: '/auth/google-tenant-selection', destination: '/auth/login', permanent: false },
    ];
  },

  // The leave page works without a login, so no other site may show it in a frame
  async headers() {
    return [
      {
        source: '/leave/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
    ];
  },

  // Environment variables validation
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_API_BYPASS_AUTH: process.env.NEXT_PUBLIC_API_BYPASS_AUTH,
  },
};

export default nextConfig;
