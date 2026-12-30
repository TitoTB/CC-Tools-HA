import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createServer, request } from 'node:http';
import { createHash } from 'node:crypto';
import express from 'express';
import { authorizeIngress, ingressPrefix, createWebInterface, createWebServers } from '../src/webAccess.js';
import { appUrl, remoteBrowserUrl } from '../public/assets/webPaths.js';

const prefix = '/api/hassio_ingress/test_session-123';
const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const close = server => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });

test('ingress headers cannot replace a trusted Supervisor connection', () => {
  assert.equal(ingressPrefix({ 'x-ingress-path': prefix }), prefix);
  assert.equal(ingressPrefix({ 'x-forwarded-prefix': prefix + '/', 'x-ingress-path': prefix }), prefix);
  assert.equal(ingressPrefix({ 'x-forwarded-prefix': prefix, 'x-ingress-path': '/ignored' }), null);
  for (const value of ['//example.com', '/api/hassio_ingress/../escape', prefix + '\"', prefix + '?q=1', prefix + '%2fmore', ['fake']]) {
    assert.equal(ingressPrefix({ 'x-forwarded-prefix': value }), null);
  }
  const headers = { 'x-forwarded-prefix': prefix, 'x-forwarded-for': '172.30.32.2' };
  assert.equal(authorizeIngress({ headers, socket: { remoteAddress: '192.168.1.25' } }), false);
  assert.equal(authorizeIngress({ headers, socket: { remoteAddress: '::ffff:172.30.32.2' } }), true);
  assert.equal(authorizeIngress({ headers: {}, socket: { remoteAddress: '172.30.32.2' } }), false);
});

test('browser paths preserve the prefix, query, screenshots and HTTPS WebSocket endpoint', () => {
  for (const base of ['http://host:8080/', `https://home.example${prefix}/`]) {
    const root = new URL(base);
    for (const resource of ['/api/status?_=1', '/screenshots/one.png', '/assets/app.js']) {
      assert.equal(appUrl(resource, base), root.href + resource.slice(1));
    }
    const viewer = new URL(remoteBrowserUrl('/novnc/vnc.html?resize=remote', base));
    assert.equal(viewer.pathname, root.pathname + 'novnc/vnc.html');
    assert.equal(viewer.searchParams.get('path'), (root.pathname + 'novnc/websockify').slice(1));
    assert.equal(viewer.protocol, root.protocol);
    assert.equal(viewer.searchParams.get('reconnect'), '1');
    assert.equal(appUrl('https://www.crealitycloud.com/model', base), 'https://www.crealitycloud.com/model');
    assert.equal(appUrl('#settings-favorites', base), '#settings-favorites');
    assert.equal(appUrl(root.pathname + 'api/status', base), root.href + 'api/status');
  }
});

function upgrade(origin, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(new URL('/novnc/websockify', origin), { headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', ...headers
    } });
    const timeout = setTimeout(() => { req.destroy(); reject(new Error('WebSocket timeout')); }, 5000);
    req.on('error', error => { clearTimeout(timeout); reject(error); });
    req.on('response', res => { clearTimeout(timeout); res.resume(); resolve({ status: res.statusCode }); });
    req.on('upgrade', (res, socket, head) => {
      const finish = data => { clearTimeout(timeout); socket.destroy(); resolve({ status: res.statusCode, data: data.toString() }); };
      if (head.length) finish(head); else socket.once('data', finish);
    });
    req.end();
  });
}

test('HTTP and cold/reconnected VNC WebSockets work on both listeners; ingress rejects strangers', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'cc-ingress-'));
  await fs.mkdir(path.join(directory, 'assets'));
  await fs.mkdir(path.join(directory, 'screenshots'));
  await fs.writeFile(path.join(directory, 'index.html'), '<html><head></head><body><img src="assets/icon.png"></body></html>');
  await fs.writeFile(path.join(directory, 'assets', 'icon.png'), 'icon');
  await fs.writeFile(path.join(directory, 'screenshots', 'one.png'), 'capture');
  const vncPaths = [], sockets = new Set();
  const vnc = createServer((req, res) => { vncPaths.push(req.url); res.end('noVNC files'); });
  vnc.on('upgrade', (req, socket) => {
    sockets.add(socket); socket.once('close', () => sockets.delete(socket));
    vncPaths.push(req.url);
    const accept = createHash('sha1').update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.write(Buffer.concat([Buffer.from([0x82, 12]), Buffer.from('RFB 003.008\n')]));
  });
  const vncOrigin = await listen(vnc);
  const app = express();
  app.get('/api/status', (_req, res) => res.json({ ok: true }));
  const web = createWebInterface({ publicDir: directory, screenshotsPath: path.join(directory, 'screenshots'), vncTarget: vncOrigin });
  app.use(web.router);
  const servers = createWebServers(app, web, { ingressEnabled: true, allowedAddresses: ['127.0.0.1'] });
  const direct = await listen(servers.direct), ingress = await listen(servers.ingress);
  const denied = createWebServers(app, web, { ingressEnabled: true });
  const deniedOrigin = await listen(denied.ingress);
  try {
    // No HTTP warm-up is allowed to hide a missing upgrade subscription.
    for (const [origin, headers] of [[direct, {}], [ingress, { 'x-ingress-path': prefix }]]) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const ws = await upgrade(origin, headers);
        assert.equal(ws.status, 101); assert.match(ws.data, /RFB 003\.008/);
      }
      const page = await fetch(origin, { headers });
      assert.match(await page.text(), new RegExp(`<base href="${origin === direct ? '/' : prefix + '/'}">`));
      assert.equal((await fetch(origin + '/api/status', { headers })).status, 200);
      assert.equal(await (await fetch(origin + '/assets/icon.png', { headers })).text(), 'icon');
      assert.equal(await (await fetch(origin + '/screenshots/one.png', { headers })).text(), 'capture');
      assert.equal(await (await fetch(origin + '/novnc/vnc.html', { headers })).text(), 'noVNC files');
      assert.equal(await (await fetch(origin + '/novnc/app/ui.js', { headers })).text(), 'noVNC files');
    }
    assert.match(await (await fetch(direct, { headers: { 'x-forwarded-prefix': prefix } })).text(), /<base href="\/">/);
    assert.match(await (await fetch(ingress, { headers: { 'x-forwarded-prefix': prefix } })).text(), /<base href="\/api\/hassio_ingress\/test_session-123\/">/);
    assert.equal((await fetch(deniedOrigin, { headers: { 'x-ingress-path': prefix } })).status, 403);
    assert.equal((await upgrade(deniedOrigin, { 'x-ingress-path': prefix })).status, 403);
    assert.equal((await fetch(ingress)).status, 403);
    assert.ok(vncPaths.every(p => ['/websockify', '/vnc.html', '/app/ui.js'].includes(p)), vncPaths.join(','));
  } finally {
    for (const socket of sockets) socket.destroy();
    await Promise.all([servers.direct, servers.ingress, denied.ingress, vnc].map(close));
    await fs.rm(directory, { recursive: true, force: true });
  }
});
