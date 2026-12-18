/* 조정위원회 온라인 대전 서버 (WebSocket 시그널링 + 릴레이)
 * index.html 의 createOnlineLink() 프로토콜과 1:1로 맞춰져 있습니다.
 * 환경변수:
 *   PORT              (기본 8080, Render/Railway/Fly 가 자동 지정)
 *   ALLOWED_ORIGINS   쉼표 구분. 예) https://my-site.netlify.app   (비우면 모든 Origin 허용)
 *   ICE_SERVERS_JSON  선택. 예) [{"urls":"stun:stun.l.google.com:19302"}]
 *   ROOM_GRACE_MS     재접속 유예시간 (기본 120000)
 */
const http = require('http');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 8080;
const GRACE_MS = Number(process.env.ROOM_GRACE_MS) || 120000;
const ALLOWED = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
let ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
try { if (process.env.ICE_SERVERS_JSON) ICE = JSON.parse(process.env.ICE_SERVERS_JSON); } catch (e) { console.warn('ICE_SERVERS_JSON 파싱 실패, 기본 STUN 사용'); }
const turnConfigured = ICE.some(s => [].concat(s.urls).some(u => /^turns?:/i.test(u)));

const rooms = new Map(); // code -> room
const send = (ws, obj) => { if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(obj)); return true; } catch (e) {} } return false; };
const token = () => crypto.randomBytes(18).toString('hex');
const other = r => (r === 'host' ? 'guest' : 'host');

function newCode() {
  for (let i = 0; i < 50; i++) {
    const c = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    if (!rooms.has(c)) return c;
  }
  return null;
}
function closeRoom(room, notify = true) {
  clearTimeout(room.timer);
  rooms.delete(room.code);
  for (const role of ['host', 'guest']) {
    const s = room[role];
    if (s && s.ws) {
      if (notify) send(s.ws, { type: 'room-closed' });
      s.ws.room = null;
      try { s.ws.close(1000, 'room closed'); } catch (e) {}
    }
  }
}
function armExpiry(room) {
  clearTimeout(room.timer);
  room.timer = setTimeout(() => closeRoom(room, true), GRACE_MS);
}
function maybePair(room, resumed) {
  const h = room.host, g = room.guest;
  if (!h || !g || !h.ws || !g.ws) return;
  clearTimeout(room.timer);
  room.pairId = crypto.randomBytes(8).toString('hex');
  room.ready = new Set();
  const pkt = { type: 'paired', pairId: room.pairId, iceServers: ICE, turnConfigured, resumed: !!resumed };
  send(h.ws, pkt); send(g.ws, pkt);
}
function ack(room, role, resumed) {
  send(room[role].ws, {
    type: role === 'host' ? 'created' : 'joined',
    code: room.code, token: room[role].token, iceServers: ICE, turnConfigured, resumed: !!resumed
  });
}

// 단순 IP별 속도 제한
const hits = new Map();
function limited(ip) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(t => now - t < 10000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 20;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (!v.some(t => now - t < 10000)) hits.delete(k); }, 60000).unref();

// 게임 파일을 같은 서버에서 제공(화이트리스트만) -> 이 주소 하나로 접속하면 별도 설정 없이 WSS 중계로 동작
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/index.html': ['index.html', 'text/html; charset=utf-8'], '/online-config.js': ['online-config.js', 'application/javascript; charset=utf-8'] };
const cache = new Map();
function findStatic(name) {
  for (const d of [path.join(__dirname, '..', 'site'), path.join(__dirname, 'site'), __dirname]) {
    const f = path.join(d, name); if (fs.existsSync(f)) return f;
  }
  return null;
}
function serveStatic(req, res, ent) {
  const f = findStatic(ent[0]); if (!f) return false;
  const st = fs.statSync(f), c = cache.get(f);
  const done = (gz) => {
    const h = { 'content-type': ent[1], 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' };
    const useGz = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
    if (useGz) h['content-encoding'] = 'gzip';
    h['content-length'] = (useGz ? gz : c0.raw).length; res.writeHead(200, h); res.end(useGz ? gz : c0.raw);
  };
  let c0 = c;
  if (!c0 || c0.mtime !== st.mtimeMs) {
    const raw = fs.readFileSync(f); c0 = { mtime: st.mtimeMs, raw, gz: zlib.gzipSync(raw, { level: 6 }) }; cache.set(f, c0);
  }
  done(c0.gz); return true;
}
const server = http.createServer((req, res) => {
  const url = (req.url || '/').split('?')[0];
  if (url === '/healthz' || (url === '/' && !findStatic('index.html'))) {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('jojeong online server OK\nrooms=' + rooms.size + '\n');
  } else if (STATIC[url] && serveStatic(req, res, STATIC[url])) {
  } else { res.writeHead(404); res.end(); }
});
server.keepAliveTimeout = 65000;

const wss = new WebSocketServer({
  server, path: '/ws', maxPayload: 64 * 1024, perMessageDeflate: false,
  verifyClient: ({ origin, req }) => { if (!ALLOWED.length || !origin || ALLOWED.includes(origin)) return true; try { return new URL(origin).host === req.headers.host } catch (e) { return false } }
});

wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  ws.isAlive = true; ws.room = null; ws.role = null;
  try { req.socket.setNoDelay(true); } catch (e) {}
  ws.on('pong', () => { ws.isAlive = true; });

  ws.on('message', (raw) => {
    ws.isAlive = true;
    let m; try { m = JSON.parse(raw.toString()); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    const t = m.type;
    if (t === 'ping') return send(ws, { type: 'pong' });

    if (t === 'create' || t === 'join' || t === 'resume') {
      if (limited(ip)) return send(ws, { type: 'error', code: 'rate-limited' });
      if (ws.room) return;
    }

    if (t === 'create') {
      const code = newCode();
      if (!code) return send(ws, { type: 'error', code: 'server-error' });
      const room = { code, host: { ws, token: token() }, guest: null, pairId: '', ready: new Set(), timer: null };
      rooms.set(code, room); ws.room = room; ws.role = 'host';
      armExpiry(room); // 상대가 오지 않아도 유예 시간 뒤 정리
      return ack(room, 'host', false);
    }

    if (t === 'join') {
      const code = String(m.code || '').trim();
      if (!/^\d{6}$/.test(code)) return send(ws, { type: 'error', code: 'bad-room-code' });
      const room = rooms.get(code);
      if (!room) return send(ws, { type: 'error', code: 'room-not-found' });
      if (room.guest) return send(ws, { type: 'error', code: 'room-full' });
      room.guest = { ws, token: token() }; ws.room = room; ws.role = 'guest';
      ack(room, 'guest', false);
      return maybePair(room, false);
    }

    if (t === 'resume') {
      const code = String(m.code || '').trim();
      const role = m.role === 'host' ? 'host' : m.role === 'guest' ? 'guest' : null;
      const room = rooms.get(code);
      if (!room) return send(ws, { type: 'error', code: 'room-expired' });
      const slot = role && room[role];
      if (!slot || !m.token || slot.token !== m.token) return send(ws, { type: 'error', code: 'invalid-session' });
      if (slot.ws && slot.ws !== ws) { slot.ws.room = null; try { slot.ws.close(1000, 'replaced'); } catch (e) {} }
      slot.ws = ws; ws.room = room; ws.role = role;
      ack(room, role, true);
      const peer = room[other(role)];
      if (peer && peer.ws) maybePair(room, true);
      return;
    }

    const room = ws.room, role = ws.role;
    if (!room) return;
    const peer = room[other(role)];

    if (t === 'relay') {
      if (peer && peer.ws && m.data && typeof m.data === 'object') send(peer.ws, { type: 'relay', data: m.data });
    } else if (t === 'signal') {
      if (m.pairId === room.pairId && peer && peer.ws) send(peer.ws, { type: 'signal', pairId: room.pairId, packet: m.packet });
    } else if (t === 'transport-ready') {
      if (m.pairId !== room.pairId) return;
      room.ready.add(role);
      if (room.ready.size === 2) { const p = { type: 'transport-switch', pairId: room.pairId }; send(room.host.ws, p); send(room.guest.ws, p); }
    } else if (t === 'transport-fallback') {
      if (m.pairId === room.pairId && peer && peer.ws) send(peer.ws, { type: 'transport-fallback', pairId: room.pairId, reason: String(m.reason || '').slice(0, 60) });
    } else if (t === 'leave') {
      ws.room = null;
      if (role === 'host') closeRoom(room, true);
      else { room.guest = null; room.pairId = ''; if (room.host && room.host.ws) send(room.host.ws, { type: 'peer-left' }); }
    }
  });

  ws.on('close', () => {
    const room = ws.room, role = ws.role;
    if (!room) return;
    const slot = room[role];
    if (!slot || slot.ws !== ws) return; // 이미 재접속으로 교체됨
    slot.ws = null;
    const peer = room[other(role)];
    if (peer && peer.ws) send(peer.ws, { type: 'peer-disconnected' });
    armExpiry(room);
  });
  ws.on('error', () => {});
});

// 죽은 연결 정리 + 프록시 유휴 타임아웃 방지
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch (e) {}
  }
}, 25000).unref();

if (require.main === module) server.listen(PORT, () => console.log('jojeong online server on :' + PORT + ' path=/ws'));
module.exports = { server, wss, rooms };
