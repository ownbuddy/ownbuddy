// The one page a phone shows when the Mac cannot be reached. It is the text below: nothing is stored on the phone,
// and every other answer passes through untouched.
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Your Mac cannot be reached - Ownbuddy</title>
<style>
:root{color-scheme:light dark;--bg:#f3f5fa;--text:#131c33;--accent:#2b46d8;--ink:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#0e1424;--text:#eef1fb;--accent:#a6b6ff;--ink:#0c1233}}
body{margin:0;background:var(--bg);color:var(--text);font:1.0625rem/1.5 system-ui,sans-serif;overflow-wrap:anywhere;padding:max(24px,env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) max(24px,env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
main{max-width:28rem;margin:0 auto}
h1{font-size:1.375rem}
a{display:flex;align-items:center;justify-content:center;min-height:44px;border-radius:999px;background:var(--accent);color:var(--ink);font-weight:600;text-decoration:none}
</style>
</head>
<body>
<main>
<p><strong>Ownbuddy</strong></p>
<h1>Your Mac cannot be reached</h1>
<p>Check these, then try again.</p>
<ul>
<li>Your Mac is switched on and awake.</li>
<li>Ownbuddy is running on it.</li>
<li>Phone access is on, in Settings on your Mac.</li>
<li>Tailscale is switched on, on both your iPhone and your Mac.</li>
</ul>
<p><a href="">Try again</a></p>
</main>
</body>
</html>`;

// The hash lets this page use its own style and nothing else. A test checks that it fits.
const HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; style-src 'sha256-Yvqp8bUFIllZeAsD5Wo2GpVXnQ6lwudRs3FHeRB5Ic4='; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-store',
};
const unreachable = () => new Response(PAGE, { status: 503, headers: HEADERS });

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.mode !== 'navigate') return;
  event.respondWith(fetch(request).then((answer) => ([502, 503, 504].includes(answer.status) ? unreachable() : answer), unreachable));
});
