/** Proxies /api/* to the Express backend so the browser never hits CORS. */
const BACKEND = process.env.BACKEND_URL || 'http://localhost:5000';
export default {
  reactStrictMode: true,
  async rewrites() {
    return [{ source: '/api/:path*', destination: `${BACKEND}/api/:path*` }];
  },
};
