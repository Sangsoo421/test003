'use strict';

const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const rooms = require('./rooms');
const game = require('./game');
const chat = require('./chat');
const bot = require('./bot');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

// 시간 설정. 테스트에서 짧게 줄일 수 있게 환경 변수로 받는다.
const ROOM_TTL_MS = Number(process.env.DBG_ROOM_TTL_MS) || 30 * 60 * 1000; // 모두 나간 방 삭제 (§7)
const LEAVE_GRACE_MS = Number(process.env.DBG_LEAVE_GRACE_MS) || 30 * 1000; // 끊긴 뒤 "나감"으로 볼 때까지 (F-29)
// 결과 공개 연출 길이 (F-19). 카운트다운 1.75초 + 공개·공격·명중·OUT 3.45초
const REVEAL_MS = Number(process.env.DBG_REVEAL_MS) || 5200;
// 라운드 제한 시간은 라운드마다 생존자 수로 정한다 (game.roundLimitMs: 5명 이상 60초 ~ 2명 20초).
// DBG_ROUND_MS를 주면 모든 라운드를 그 값으로 고정한다 (테스트용). 표시·재촉용이고 자동 진행은 없다.
const ROUND_MS_FIXED = Number(process.env.DBG_ROUND_MS) || 0;
const roundMsOf = (room) => ROUND_MS_FIXED || room.roundMs || game.roundLimitMs(0);
const MAX_ROOMS = Number(process.env.MAX_ROOMS) || 500; // 인터넷에 공개했을 때 방을 무한히 만들지 못하게
// 인터넷에 배포했을 때의 주소 (예: https://dragonball.onrender.com). 있으면 공유 링크와 QR에 항상 이 주소를 쓴다.
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/+$/, '');

// 연결 끊김 감지: 서버가 PING_INTERVAL_MS마다 확인하고 PING_TIMEOUT_MS 안에 답이 없으면 끊긴 것으로 본다.
// Socket.IO 기본값(25초+20초)이면 휴대폰 네트워크가 끊긴 뒤 최대 45초가 걸려, 10초 안에 보이도록 줄인다 (F-23).
const PING_INTERVAL_MS = Number(process.env.DBG_PING_INTERVAL_MS) || 4000;
const PING_TIMEOUT_MS = Number(process.env.DBG_PING_TIMEOUT_MS) || 4000;

// 가상 어댑터(WSL·Hyper-V·VirtualBox·VMware·Docker·VPN)의 이름. 같은 Wi-Fi의 휴대폰은 이 주소로 들어올 수 없다.
const VIRTUAL_IFACE_RE = /vethernet|wsl|hyper-?v|virtualbox|vbox|vmware|vmnet|docker|^br-|^veth|^virbr|tailscale|zerotier|^zt|^utun|^tun|^tap|wireguard|^wg|vpn|loopback/i;

// 같은 Wi-Fi의 휴대폰이 접속할 주소. 공유 링크와 QR에는 localhost 대신 이 주소를 쓴다.
// LAN_IP 환경 변수가 있으면 그 주소를 쓴다. 없으면 가상 어댑터를 빼고, 가정용 공유기 대역(192.168.x)을 먼저 고른다.
function lanAddress() {
  if (process.env.LAN_IP) return process.env.LAN_IP.trim();
  const candidates = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === 'IPv4' && !net.internal) candidates.push({ ip: net.address, virtual: VIRTUAL_IFACE_RE.test(name) });
    }
  }
  const rank = ({ ip, virtual }) => {
    let r = virtual ? 10 : 0;
    if (/^192\.168\./.test(ip)) r += 0;
    else if (/^10\./.test(ip)) r += 1;
    else if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) r += 2; // WSL·Docker가 자주 쓰는 대역
    else if (/^169\.254\./.test(ip)) r += 5; // 주소를 못 받은 어댑터
    else r += 3;
    return r;
  };
  candidates.sort((a, b) => rank(a) - rank(b));
  return candidates.length ? candidates[0].ip : 'localhost';
}

const LAN_ORIGIN = `http://${lanAddress()}:${PORT}`;

function isLocalHost(host) {
  return /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])(:\d+)?$/i.test(host);
}

// 공유 링크·QR에 넣을 주소.
// 1) PUBLIC_URL이 있으면 그 주소 2) 인터넷 주소(배포·터널)로 들어왔으면 그 주소 그대로
// 3) 이 PC에서 localhost로 열었으면 휴대폰이 접속할 수 있는 LAN 주소
function shareOrigin(headers = {}) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const first = (v) => (typeof v === 'string' ? v.split(',')[0].trim() : '');
  const host = first(headers['x-forwarded-host']) || first(headers.host);
  if (!host || isLocalHost(host) || !/^[A-Za-z0-9.\-:\[\]]+$/.test(host)) return LAN_ORIGIN;
  const proto = first(headers['x-forwarded-proto']) === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

function roomUrl(code, headers) {
  return `${shareOrigin(headers)}/room/${code}`;
}

const app = express();
app.use(express.static(PUBLIC_DIR));
// Pretendard 글꼴을 직접 제공해 인터넷이 없는 와이파이에서도 같은 글꼴로 보이게 한다 (OFL 1.1).
app.use(
  '/fonts/pretendard',
  express.static(path.join(path.dirname(require.resolve('pretendard/package.json')), 'dist', 'web', 'variable')),
);
app.get('/healthz', (req, res) => res.type('text/plain').send('ok'));
app.get('/room/:code', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

// F-02: 방 링크 QR 코드 (SVG)
app.get('/qr/:code', async (req, res) => {
  const room = rooms.getRoom(req.params.code);
  // 연습방은 아직 아무도 없어도 주소가 정해져 있다.
  const code = room ? room.code : rooms.practiceDivision(req.params.code) ? req.params.code.trim().toUpperCase() : null;
  if (!code) return res.status(404).end();
  const svg = await QRCode.toString(roomUrl(code, req.headers), { type: 'svg', margin: 1 });
  res.type('image/svg+xml').send(svg);
});

const server = http.createServer(app);
// 한 번에 받는 메시지 크기를 작게 제한한다 (게임 요청은 모두 수백 바이트 이하).
const io = new Server(server, {
  maxHttpBufferSize: 16 * 1024,
  pingInterval: PING_INTERVAL_MS,
  pingTimeout: PING_TIMEOUT_MS,
});

function isValidPlayerId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(id);
}

function socketsInRoom(code) {
  return [...io.sockets.sockets.values()].filter((s) => s.data.roomCode === code);
}

// 방 안의 소켓마다 그 사람 기준으로 걸러낸 상태를 보낸다.
// 입장 화면에서 기다리는 사람(watch)에게는 이미 선택된 캐릭터 목록만 보낸다.
function broadcast(room) {
  const extra = {
    revealMs: REVEAL_MS,
    revealElapsedMs: room.status === 'revealing' ? Date.now() - room.revealedAt : null,
    // 남은 시간은 서버 기준 경과 시간으로 보내, 휴대폰 시계가 달라도 모두 같은 시간을 본다.
    roundMs: roundMsOf(room),
    roundKey: room.roundStartedAt || null, // 라운드가 새로 시작될 때마다 바뀐다 (새 게임의 1라운드도 구분)
    roundElapsedMs: room.status === 'choosing' && typeof room.roundStartedAt === 'number' ? Date.now() - room.roundStartedAt : null,
  };
  for (const s of socketsInRoom(room.code)) {
    const viewer = rooms.findPlayerBySecret(room, s.data.secret);
    // 공유 링크는 받는 사람이 접속한 주소 기준 (LAN으로 들어온 사람에겐 LAN, 인터넷으로 들어온 사람에겐 인터넷 주소)
    const share = { ...extra, shareOrigin: shareOrigin(s.handshake.headers) };
    s.emit('room:state', rooms.publicState(room, viewer ? viewer.id : null, share));
  }
  io.to(`watch:${room.code}`).emit('room:avatars', {
    code: room.code,
    status: room.status,
    takenAvatars: rooms.takenAvatars(room),
    takenDivisions: rooms.takenDivisions(room),
    full: rooms.isFull(room),
    spectatorsFull: rooms.spectatorsFull(room),
  });
}

// ---------- 나감 처리와 방 정리 ----------
const leaveTimers = new Map(); // `${code}:${공개 ID}` → timer
const cleanupTimers = new Map(); // code → timer

function clearLeaveTimer(code, playerId) {
  const key = `${code}:${playerId}`;
  clearTimeout(leaveTimers.get(key));
  leaveTimers.delete(key);
}

// 끊긴 채 유예 시간이 지나면 "나간 것"으로 처리한다.
// 대기실에서는 목록에서 빼고, 게임 중에는 자리를 남겨 둔다 (호스트는 강제 진행으로 넘어갈 수 있음, F-17).
function startLeaveTimer(room, playerId) {
  clearLeaveTimer(room.code, playerId);
  const timer = setTimeout(() => {
    leaveTimers.delete(`${room.code}:${playerId}`);
    const player = rooms.findPlayer(room, playerId);
    if (!player || player.connected) return;
    player.left = true;
    if (room.hostId === playerId) rooms.transferHost(room, playerId);
    if (room.status === 'lobby') rooms.removePlayer(room, playerId);
    broadcast(room);
  }, LEAVE_GRACE_MS);
  leaveTimers.set(`${room.code}:${playerId}`, timer);
}

function hasSockets(code) {
  return [...io.sockets.sockets.values()].some((s) => s.data.roomCode === code || s.data.watchCode === code);
}

// 접속한 사람이 아무도 없는 방은 ROOM_TTL_MS 뒤에 삭제한다.
function scheduleCleanup(code) {
  clearTimeout(cleanupTimers.get(code));
  const timer = setTimeout(() => {
    cleanupTimers.delete(code);
    if (hasSockets(code)) return;
    const room = rooms.getRoom(code);
    if (room) for (const p of room.players) clearLeaveTimer(code, p.id);
    rooms.deleteRoom(code);
  }, ROOM_TTL_MS);
  timer.unref();
  cleanupTimers.set(code, timer);
}

// 호스트가 없는 방(방을 만든 사람이 입장하지 않고 떠남)에 먼저 들어온 참가자를 호스트로 세운다 (F-29).
// 만든 사람이 아직 입장 화면에 있으면 기다린다.
function ensureHost(room) {
  if (rooms.findPlayer(room, room.hostId) || creatorIsAround(room)) return false;
  return Boolean(rooms.transferHost(room, null));
}

const creatorTimers = new Map(); // code → timer

// 만든 사람이 입장 화면을 닫았을 때: 새로고침일 수 있으니 유예 시간 뒤에 호스트를 정한다.
// 직접 떠났으면(뒤로 가기·홈으로) 바로 정한다.
function creatorGone(code, { immediate = false } = {}) {
  clearTimeout(creatorTimers.get(code));
  creatorTimers.delete(code);
  const run = () => {
    creatorTimers.delete(code);
    const room = rooms.getRoom(code);
    if (room && ensureHost(room)) broadcast(room);
  };
  if (immediate) return run();
  const timer = setTimeout(run, LEAVE_GRACE_MS);
  timer.unref();
  creatorTimers.set(code, timer);
}

// 소켓이 보고 있던 방에서 떼어낸다. 끊겼을 때, 뒤로 가기 등으로 방을 떠났을 때, 다른 방에 들어갈 때 쓴다.
// 참가자였으면 연결 끊김으로 표시하고 유예 시간 뒤 나간 것으로 처리한다 (F-29).
function detach(socket, { immediate = false } = {}) {
  const secret = socket.data.secret;
  const watchCode = socket.data.watchCode;
  if (watchCode) {
    socket.leave(`watch:${watchCode}`);
    socket.data.watchCode = null;
    scheduleCleanup(watchCode);
    const watched = rooms.getRoom(watchCode);
    if (watched && watched.creatorSecret === secret && !rooms.findPlayer(watched, watched.hostId)) creatorGone(watchCode, { immediate });
  }
  const room = rooms.getRoom(socket.data.roomCode);
  socket.data.roomCode = null;
  if (!room) return;
  socket.leave(room.code);
  scheduleCleanup(room.code);
  const player = rooms.findPlayerBySecret(room, secret);
  // 같은 플레이어가 다른 탭으로 아직 접속해 있으면 연결 상태를 유지한다.
  const stillHere = socketsInRoom(room.code).some((s) => s.id !== socket.id && s.data.secret === secret);
  if (player && !stillHere) {
    player.connected = false;
    startLeaveTimer(room, player.id);
    broadcast(room);
  }
}

// ---------- 소켓 ----------
// socket.data.secret은 브라우저가 보낸 비밀 값, 방 안의 플레이어는 공개 ID(player.id)로 다룬다.
// 같은 비밀 값으로 새 탭이 들어오면 새 탭이 자리를 가져가고, 이전 탭에는 안내를 보낸다.
function attach(socket, room) {
  const secret = socket.data.secret;
  if (socket.data.roomCode && socket.data.roomCode !== room.code) detach(socket);
  for (const s of socketsInRoom(room.code)) {
    if (s.id !== socket.id && s.data.secret === secret) {
      s.data.roomCode = null;
      s.leave(room.code);
      s.emit('session:replaced');
    }
  }
  if (socket.data.watchCode) socket.leave(`watch:${socket.data.watchCode}`);
  socket.data.watchCode = null;
  socket.data.roomCode = room.code;
  if (secret === room.creatorSecret) clearTimeout(creatorTimers.get(room.code));
  socket.join(room.code);

  const player = rooms.findPlayerBySecret(room, secret);
  player.connected = true;
  player.left = false;
  clearLeaveTimer(room.code, player.id);
}

function watch(socket, room) {
  if (socket.data.roomCode || (socket.data.watchCode && socket.data.watchCode !== room.code)) detach(socket);
  if (socket.data.watchCode) socket.leave(`watch:${socket.data.watchCode}`);
  if (socket.data.secret === room.creatorSecret) clearTimeout(creatorTimers.get(room.code));
  socket.data.watchCode = room.code;
  socket.join(`watch:${room.code}`);
}

// 방을 만든 사람이 아직 입장 화면에 있는지 확인한다.
function creatorIsAround(room) {
  return [...io.sockets.sockets.values()].some(
    (s) => s.data.secret === room.creatorSecret && (s.data.watchCode === room.code || s.data.roomCode === room.code),
  );
}

io.on('connection', (socket) => {
  // 클라이언트는 비밀 값을 auth.playerId로 보낸다 (localStorage의 dbg.playerId).
  const secret = (socket.handshake.auth || {}).playerId;
  if (!isValidPlayerId(secret)) {
    socket.emit('fatal', '잘못된 접속입니다. 페이지를 새로고침해 주세요.');
    socket.disconnect(true);
    return;
  }
  socket.data.secret = secret;

  const reply = (ack, payload) => {
    if (typeof ack === 'function') ack(payload);
  };

  // 지금 이 소켓이 참가한 방 (새 탭에 자리를 빼앗기면 null)
  const myRoom = () => rooms.getRoom(socket.data.roomCode);
  const me = (room) => rooms.findPlayerBySecret(room, secret);
  // 호스트가 아직 없으면: 방을 만든 사람이 입장했거나, 만든 사람이 사라졌을 때 처음 들어온 사람이 호스트가 된다.
  const willBeHost = (room) =>
    !rooms.findPlayer(room, room.hostId) && (secret === room.creatorSecret || !creatorIsAround(room));

  // 호스트 전용 요청의 공통 처리
  const hostAction = (name, fn) => {
    socket.on(name, (payload, ack) => {
      if (typeof payload === 'function') [payload, ack] = [undefined, payload];
      const room = myRoom();
      if (!room) return reply(ack, { ok: false, error: '방에 참가해 있지 않습니다.' });
      const player = me(room);
      if (!player || room.hostId !== player.id) return reply(ack, { ok: false, error: '호스트만 할 수 있습니다.' });
      const result = fn(room, payload || {});
      if (result.error) return reply(ack, { ok: false, error: result.error });
      reply(ack, { ok: true });
      broadcast(room);
    });
  };

  // v3(연습 게임) 화면에는 방 만들기가 없고 사업부 연습방으로 들어간다.
  // 이 요청은 따로 쓰는 방(E2E 테스트가 서로 겹치지 않게 쓰는 방 등)을 만들 때만 쓴다.
  socket.on('room:create', (ack) => {
    if (rooms.count() >= MAX_ROOMS) {
      return reply(ack, { ok: false, error: '지금은 방이 너무 많습니다. 잠시 뒤에 다시 시도해 주세요.' });
    }
    const room = rooms.createRoom(secret);
    scheduleCleanup(room.code);
    reply(ack, { ok: true, code: room.code });
  });

  // v3(연습 게임): 시작 화면의 사업부 연습방 목록 (인원·상태)
  socket.on('practice:list', (ack) => reply(ack, { ok: true, rooms: rooms.practiceRooms() }));

  // 링크로 들어왔거나 새로고침했을 때: 이미 참가한 사람이면 자리로 돌려보낸다 (F-06).
  // 사업부 연습방은 처음 들어오는 사람이 있을 때 만든다.
  socket.on('room:enter', (payload, ack) => {
    const existed = rooms.getRoom(payload && payload.code);
    const room = rooms.openRoom(payload && payload.code);
    if (room && !existed) scheduleCleanup(room.code);
    if (!room) return reply(ack, { ok: false, error: '방을 찾을 수 없습니다. 방 코드를 확인해 주세요.' });
    if (me(room)) {
      attach(socket, room);
      reply(ack, { ok: true, member: true });
      broadcast(room);
      return;
    }
    watch(socket, room);
    reply(ack, {
      ok: true,
      member: false,
      code: room.code,
      division: room.division || null,
      status: room.status,
      takenAvatars: rooms.takenAvatars(room),
      takenDivisions: rooms.takenDivisions(room),
      full: rooms.isFull(room),
      spectatorsFull: rooms.spectatorsFull(room),
      // v3(연습 게임)에는 진행만 하기가 없다.
      canHostOnly: false,
    });
  });

  socket.on('room:join', (payload, ack) => {
    const { code, division, avatarId, hostOnly } = payload || {};
    // role: 'player'(게임 참가) | 'spectator'(관전만) | 'host'(진행만 하는 방장). 예전 hostOnly: true도 받는다.
    const role = hostOnly === true ? 'host' : payload && typeof payload.role === 'string' ? payload.role : 'player';
    const existed = rooms.getRoom(code);
    const room = rooms.openRoom(code);
    if (room && !existed) scheduleCleanup(room.code);
    if (!room) return reply(ack, { ok: false, error: '방을 찾을 수 없습니다. 방 코드를 확인해 주세요.' });
    if (!me(room)) {
      const becomesHost = willBeHost(room);
      // 진행만 하기는 호스트가 될 사람만 고를 수 있다. 진행자가 없으면 게임을 진행할 사람이 없기 때문이다.
      if (role === 'host' && !becomesHost) {
        return reply(ack, { ok: false, error: '진행만 하기는 방을 만든 사람(호스트)만 고를 수 있습니다.' });
      }
      // 방을 만든 사람은 순수 관전자가 될 수 없다 (그러면 진행할 사람이 없다). 진행만 하기를 쓴다.
      if (role === 'spectator' && room.creatorSecret && secret === room.creatorSecret) {
        return reply(ack, { ok: false, error: '방을 만든 사람은 관전 대신 "진행만 하기"를 골라 주세요.' });
      }
      const result = rooms.joinRoom(room, { secret, division, avatarId, role });
      if (result.error) {
        return reply(ack, {
          ok: false,
          error: result.error,
          takenAvatars: rooms.takenAvatars(room),
          takenDivisions: rooms.takenDivisions(room),
        });
      }
      // 순수 관전자는 호스트가 되지 않는다 (호스트는 참가자 또는 진행만 하는 방장).
      if (becomesHost && role !== 'spectator') room.hostId = result.player.id;
    }
    attach(socket, room);
    reply(ack, { ok: true });
    broadcast(room);
  });

  socket.on('round:submit', (payload, ack) => {
    const room = myRoom();
    if (!room) return reply(ack, { ok: false, error: '방에 참가해 있지 않습니다.' });
    const player = me(room);
    if (!player) return reply(ack, { ok: false, error: '방에 참가해 있지 않습니다.' });
    // 필요한 필드만 꺼내 넘긴다. 형식·기술 이름 검증은 game.submitAction → judge.validateAction이 한다.
    const { round, skill, targetId } = payload && typeof payload === 'object' ? payload : {};
    const result = game.submitAction(room, player.id, { skill, targetId: targetId ?? null }, round);
    if (result.error) return reply(ack, { ok: false, error: result.error });
    reply(ack, { ok: true });
    broadcast(room);
  });

  socket.on('round:cancel', (payload, ack) => {
    const room = myRoom();
    if (!room) return reply(ack, { ok: false, error: '방에 참가해 있지 않습니다.' });
    const player = me(room);
    if (!player) return reply(ack, { ok: false, error: '방에 참가해 있지 않습니다.' });
    const result = game.cancelAction(room, player.id, payload && payload.round);
    if (result.error) return reply(ack, { ok: false, error: result.error });
    reply(ack, { ok: true });
    broadcast(room);
  });

  // 채팅 (캐릭터 옆 말풍선). 관전자와 아웃된 참가자만 보낼 수 있다 (chat.canChat).
  socket.on('chat:send', (payload, ack) => {
    const room = myRoom();
    if (!room) return reply(ack, { ok: false, error: '방에 참가해 있지 않습니다.' });
    const text = payload && typeof payload === 'object' ? payload.text : undefined;
    const result = chat.addMessage(room, me(room), text, Date.now(), { revealMs: REVEAL_MS });
    if (result.error) return reply(ack, { ok: false, error: result.error });
    reply(ack, { ok: true });
    io.to(room.code).emit('chat:message', { code: room.code, message: result.message });
  });

  hostAction('game:start', (room) => game.startGame(room));
  hostAction('round:reveal', (room) => game.reveal(room));
  hostAction('round:force', (room) => game.reveal(room, { force: true }));
  hostAction('round:next', (room) => game.nextRound(room, { revealMs: REVEAL_MS }));
  hostAction('game:lobby', (room) => game.toLobby(room));

  // 뒤로 가기·홈으로 등으로 방 화면을 떠났다. 소켓은 그대로 두고 방에서만 떼어낸다.
  socket.on('room:leave', (ack) => {
    detach(socket, { immediate: true });
    reply(ack, { ok: true });
  });

  socket.on('disconnect', () => detach(socket));
});

// 진행봇: 1초마다 선택 중인 방을 보고, 재촉할 때가 되면 말풍선을 보낸다.
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.allRooms()) {
    const message = bot.nudge(room, now, roundMsOf(room));
    if (message) io.to(room.code).emit('chat:message', { code: room.code, message });
  }
}, 1000).unref();

server.listen(PORT, () => {
  console.log('드래곤볼 게임 서버가 시작되었습니다.');
  console.log(`  이 PC에서:      http://localhost:${PORT}`);
  console.log(`  같은 Wi-Fi에서: ${LAN_ORIGIN}`);
  if (PUBLIC_URL) console.log(`  인터넷 주소:    ${PUBLIC_URL}`);
});
