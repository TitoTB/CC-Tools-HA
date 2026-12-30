// Resolve application URLs against the document base, not Home Assistant's
// origin root. External links and the raw log entries are left untouched.
export function appUrl(value, base = document.baseURI) {
  const input = String(value || '');
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(input)) return input;
  const root = new URL('./', base);
  if (input.startsWith(root.pathname) && root.pathname !== '/') return new URL(input, root.origin).href;
  return new URL(input.replace(/^\//, ''), root).href;
}

export function remoteBrowserUrl(value = '/novnc/vnc.html', base = document.baseURI) {
  const url = new URL(appUrl(value, base));
  url.searchParams.set('autoconnect', '1');
  url.searchParams.set('reconnect', '1');
  url.searchParams.set('reconnect_delay', '1000');
  url.searchParams.set('resize', 'remote');
  // noVNC constructs its own ws/wss URL. The path must include the complete
  // ingress prefix, even when the viewer is opened in another tab.
  url.searchParams.set('path', new URL(appUrl('/novnc/websockify', base)).pathname.slice(1));
  return url.href;
}
