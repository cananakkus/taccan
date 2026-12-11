// Relative asset paths: the page is served under /murmur/ (Caddy strips the prefix).
export default { base: './', build: { target: 'es2022', chunkSizeWarningLimit: 600 } };
