import type { NextConfig } from 'next';

const API_ORIGIN = process.env.API_INTERNAL_URL || 'http://localhost:4000';

const nextConfig: NextConfig = {
  transpilePackages: ['@meadowkart/shared'],
  skipTrailingSlashRedirect: true,
  allowedDevOrigins: [
    'breeze-lapel-balance.ngrok-free.dev',
    '*.ngrok-free.dev',
    '*.ngrok.io',
    'localhost',
    '127.0.0.1',
    '192.168.1.82',
  ],
  images: {
    unoptimized: true,
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          {
            key: 'Permissions-Policy',
            value: 'camera=(), geolocation=(), microphone=(self)',
          },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
        ],
      },
    ];
  },
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${API_ORIGIN}/api/:path*`,
      },
      {
        source: '/socket.io',
        destination: `${API_ORIGIN}/socket.io/`,
      },
      {
        source: '/socket.io/:path*',
        destination: `${API_ORIGIN}/socket.io/:path*`,
      },
    ];
  },
};

export default nextConfig;
