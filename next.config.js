function localServiceOrigin(name, fallback, allowedPorts) {
  const raw = process.env[name] || fallback;
  let value;
  try {
    value = new URL(raw);
  } catch {
    throw new Error(`Invalid ${name}`);
  }
  if (
    value.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost'].includes(value.hostname.toLowerCase()) ||
    value.username || value.password || value.pathname !== '/' ||
    value.search || value.hash || !allowedPorts.includes(value.port)
  ) {
    throw new Error(`Unsafe ${name}`);
  }
  return `http://127.0.0.1:${value.port}`;
}

/** @type {import('next').NextConfig} */
const configuredBuildId = process.env.ITWEB_BUILD_ID;
if (configuredBuildId && !/^itweb-[a-f0-9]{32}$/.test(configuredBuildId)) {
  throw new Error('Invalid ITWEB_BUILD_ID');
}

module.exports = {
  ...(configuredBuildId ? { generateBuildId: async () => configuredBuildId } : {}),
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    // Only directives that cannot break existing pages: no script/style restrictions.
    return [{
      source: '/:path*',
      headers: [
        { key: 'Content-Security-Policy', value: "frame-ancestors 'self'; base-uri 'self'; object-src 'none'" },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
  images: { unoptimized: true },
  experimental: { useTypeScriptCli: false, workerThreads: true, webpackBuildWorker: false, cpus: 1, proxyClientMaxBodySize: '50mb' },
  async rewrites() {
    // Production defaults are unchanged. Staging may use only the verified
    // network=none Supabase gateway and a local inert Ops fixture port.
    const opsOrigin = localServiceOrigin(
      'ITWEB_OPS_INTERNAL_ORIGIN', 'http://127.0.0.1:18101', ['18101', '18081'],
    );
    const supabaseOrigin = localServiceOrigin(
      'ITWEB_SUPABASE_INTERNAL_ORIGIN', 'http://127.0.0.1:18569', ['18569', '8080'],
    );
    const supabase = ['auth', 'rest', 'storage'].map((service) => ({
      source: '/' + service + '/v1/:path*',
      destination: supabaseOrigin + '/' + service + '/v1/:path*',
    }));
    const operations = [
      { source: '/ops-status', destination: `${opsOrigin}/public/index.html` },
      { source: '/ops-status/', destination: `${opsOrigin}/public/index.html` },
      { source: '/ops-status/app.css', destination: `${opsOrigin}/public/app.css` },
      { source: '/ops-status/app.js', destination: `${opsOrigin}/public/app.js` },
      { source: '/ops-status/theme.css', destination: `${opsOrigin}/public/theme.css` },
      { source: '/ops-status/api/status', destination: `${opsOrigin}/api/public/status` },
    ];
    return [...operations, ...supabase];
  },
};
