import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { createProxyMiddleware } from 'http-proxy-middleware';

const SUPERVISOR_IP = '172.30.32.2';
export function ingressPrefix(headers = {}) {
  const value = headers['x-forwarded-prefix'] ?? headers['x-ingress-path'];
  if (typeof value !== 'string' || !/^\/api\/hassio_ingress\/[a-zA-Z0-9_-]+\/?$/.test(value)) return null;
  // Older Supervisors only overwrite X-Ingress-Path. If both headers exist,
  // don't let a client-supplied prefix override the Supervisor's actual path.
  if (headers['x-forwarded-prefix'] != null && headers['x-ingress-path'] != null
    && String(headers['x-ingress-path']).replace(/\/$/, '') !== value.replace(/\/$/, '')) return null;
  return value.replace(/\/$/, '');
}

export function supervisorConnection(req, allowedAddresses = [SUPERVISOR_IP]) {
  const address = String(req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  return allowedAddresses.includes(address);
}

// Used only on the unexposed ingress listener. Forwarded headers never grant
// access and are ignored by the independent direct listener.
export function authorizeIngress(req, allowedAddresses) {
  if (!supervisorConnection(req, allowedAddresses)) return false;
  const prefix = ingressPrefix(req.headers);
  if (prefix === null) return false;
  req.ccToolsBasePath = prefix;
  return true;
}

export function createWebInterface({ publicDir, screenshotsPath, vncTarget = 'http://127.0.0.1:6081' }) {
  const router = express.Router();
  const proxy = createProxyMiddleware({
    target: vncTarget,
    changeOrigin: true,
    // Both listeners explicitly handle upgrades, including a WebSocket opened
    // before any HTTP request. HPM's automatic hook only covers one server.
    ws: false,
    pathRewrite: { '^/novnc(?=/|$)': '' },
    on: { error(error, _req, res) {
      console.warn('[remote-browser] Proxy no disponible:', error.code || 'PROXY_ERROR');
      if (typeof res.writeHead === 'function' && !res.headersSent) res.writeHead(502);
      res.end();
    } }
  });
  router.get(['/', '/index.html'], async (req, res, next) => {
    try {
      const source = await fs.readFile(path.join(publicDir, 'index.html'), 'utf8');
      const base = `${req.ccToolsBasePath || ''}/`;
      res.set('Cache-Control', 'no-store').type('html').send(source.replace('<head>', `<head>\n    <base href="${base}">`));
    } catch (error) { next(error); }
  });
  router.use('/assets', express.static(path.join(publicDir, 'assets')));
  router.use('/screenshots', express.static(screenshotsPath));
  router.use('/novnc', proxy);
  router.use(express.static(publicDir, { index: false }));

  function attachUpgrades(server, ingress = false, allowedAddresses) {
    server.on('upgrade', (req, socket, head) => {
      if (ingress && !authorizeIngress(req, allowedAddresses)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      if (!/^\/novnc\/websockify(?:\?|$)/.test(req.url || '')) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      proxy.upgrade(req, socket, head);
    });
  }
  return { router, attachUpgrades };
}

export function createWebServers(app, web, { ingressEnabled = false, allowedAddresses } = {}) {
  const direct = createServer(app);
  web.attachUpgrades(direct);
  const ingress = ingressEnabled ? createServer((req, res) => {
    if (!authorizeIngress(req, allowedAddresses)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('Forbidden');
      return;
    }
    app(req, res);
  }) : null;
  if (ingress) web.attachUpgrades(ingress, true, allowedAddresses);
  return { direct, ingress };
}
