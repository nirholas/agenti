// Response headers for the website, shared by the Node server and the Cloudflare
// static-assets `_headers` file (generated from this list).
//
// The CSP allows exactly what the pages load: their own scripts, the three.ws x402
// pay modal (https://three.ws/x402.js), which lazily imports its wallet libraries
// from esm.sh with jsdelivr/unpkg as mirrors, publisher icons over https, and
// payment calls to any https endpoint (a paid listing can live on any host).

export const CSP = [
	"default-src 'self'",
	"script-src 'self' https://three.ws https://esm.sh https://cdn.jsdelivr.net https://unpkg.com",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' https: data:",
	"font-src 'self' data:",
	"connect-src 'self' https: wss:",
	"object-src 'none'",
	"base-uri 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
].join('; ');

export const SECURITY_HEADERS = Object.freeze({
	'content-security-policy': CSP,
	'x-content-type-options': 'nosniff',
	'referrer-policy': 'strict-origin-when-cross-origin',
	'x-frame-options': 'DENY',
	'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
	'strict-transport-security': 'max-age=31536000; includeSubDomains',
});
