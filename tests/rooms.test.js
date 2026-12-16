'use strict';

// v3(연습 게임): 캐릭터 이름으로 입장하기, 참가자 최대 8명, 운영자 관전(최대 5명), 진행만 하기 없음
// 관전자용 코드(채팅·말풍선)는 v2와 같이 남아 있으므로, 그 테스트는 addPlayer로 관전자를 직접 만든다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rooms = require('../server/rooms');
const game = require('../server/game');
const chat = require('../server/chat');

const D = rooms.DIVISIONS;
const avatar = (i) => rooms.avatarIds()[i];
// 관전자를 addPlayer로 바로 만든다 (채팅·말풍선 테스트용).
const legacySpectator = (room, secret) => {
  const n = rooms.spectators(room).length + 1;
  return rooms.addPlayer(room, { secret, nickname: `관전${n}`, playing: false, spectator: true });
};

test('사업부 목록: 8개, 서버와 화면(app.js)이 같음', () => {
  assert.deepEqual([...D], ['선강사업부', '압연사업부', '정비기술센터', '품질사업부', '인천공장', '포항공장', '노무지원총괄', '본부직속(실)']);
  const src = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
  const block = src.match(/const DIVISIONS = \[([\s\S]*?)\];/)[1];
  assert.deepEqual([...block.matchAll(/'([^']+)'/g)].map((m) => m[1]), [...D]);
  // 카드용 두 글자 이름이 모든 사업부에 있음
  const short = src.match(/const DIVISION_SHORT = \{([\s\S]*?)\};/)[1];
  const pairs = [...short.matchAll(/'([^']+)': '([^']+)'/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(pairs.map((x) => x[0]), [...D]);
  assert.deepEqual(pairs.map((x) => x[1]), ['선강', '압연', '정비', '품질', '인천', '포항', '노무', '직속']);
});

test('v3 참가자: 사업부 없이 고른 캐릭터 이름이 내 이름, 같은 캐릭터·없는 캐릭터는 거부', () => {
  const room = rooms.createRoom('div-secret-1');
  const a = rooms.joinRoom(room, { secret: 's-a', avatarId: avatar(0) });
  assert.equal(a.player.nickname, '강철');
  assert.equal(a.player.division, null);
  assert.equal(a.player.playing, true);
  assert.equal(a.player.spectator, false);
  // 사업부를 보내도 무시하고 캐릭터 이름을 쓴다
  const b = rooms.joinRoom(room, { secret: 's-b', division: D[0], avatarId: avatar(1) });
  assert.equal(b.player.nickname, '노을');
  assert.equal(b.player.division, null);
  assert.match(rooms.joinRoom(room, { secret: 's-c', avatarId: avatar(0) }).error, /다른 참가자가 먼저 고른 캐릭터/);
  for (const bad of ['', 'char-99', '<b>char-01</b>', 42, null, undefined, { id: 'char-01' }, '__proto__', 'constructor']) {
    assert.match(rooms.joinRoom(room, { secret: 's-x', avatarId: bad }).error, /캐릭터를 골라/, String(bad));
  }
  assert.match(rooms.joinRoom(room, { secret: 's-d', avatarId: avatar(4), role: 'king' }).error, /입장 방법/);
});

test('v3: 8명이 참가하면 가득 참, 운영자 관전은 참가자와 따로 최대 5명', () => {
  const room = rooms.createRoom('div-secret-2');
  assert.equal(rooms.MAX_PLAYERS, 8);
  assert.equal(rooms.MAX_SPECTATORS, 5);
  const w = rooms.joinRoom(room, { secret: 'w-0', role: 'spectator', avatarId: avatar(0) });
  assert.equal(w.player.nickname, '관전1');
  assert.equal(w.player.spectator, true);
  assert.equal(w.player.playing, false);
  assert.equal(w.player.avatarId, null, '관전자는 캐릭터를 차지하지 않음');
  for (let i = 0; i < 8; i++) assert.ok(rooms.joinRoom(room, { secret: `p-${i}`, avatarId: avatar(i) }).player);
  assert.ok(rooms.isFull(room));
  const full = rooms.joinRoom(room, { secret: 'p-9', avatarId: avatar(9) }).error;
  assert.match(full, /가득/);
  for (let i = 1; i < 5; i++) assert.ok(rooms.joinRoom(room, { secret: `w-${i}`, role: 'spectator' }).player);
  assert.match(rooms.joinRoom(room, { secret: 'w-5', role: 'spectator' }).error, /관전자가 가득/);
  assert.equal(rooms.playingPlayers(room).length, 8);
  assert.equal(rooms.spectators(room).length, 5);
});

test('v3 연습방: 관전자만 있으면 빈 방으로 보이고, 관전자는 방장이 되지 않음', () => {
  const room = rooms.openRoom('PRACTB');
  assert.ok(rooms.joinRoom(room, { secret: 'obs', role: 'spectator' }).player);
  const row = rooms.practiceRooms().find((r) => r.code === 'PRACTB');
  assert.equal(row.players, 0);
  assert.equal(row.status, 'empty');
  assert.equal(rooms.transferHost(room, null), null, '관전자에게는 방장이 넘어가지 않음');
  rooms.deleteRoom('PRACTB');
});

test('v3: 진행만 하기(role host, 예전 hostOnly)는 받지 않음, 방이 비어 있어도', () => {
  const room = rooms.createRoom('div-secret-3');
  assert.match(rooms.joinRoom(room, { secret: 'h', role: 'host' }).error, /진행만 하기가 없어요/);
  assert.equal(room.players.length, 0);
  for (let i = 0; i < 8; i++) assert.ok(rooms.joinRoom(room, { secret: `p-${i}`, avatarId: avatar(i) }).player);
  assert.match(rooms.joinRoom(room, { secret: 'h2', role: 'host' }).error, /진행만 하기가 없어요/);
  assert.equal(room.players.length, 8);
});

// 게임을 시작하고 b를 아웃시킨다 (a의 파가 b에게 명중)
function playUntilOut(room, a, b) {
  assert.ok(game.startGame(room).ok);
  a.ki = 1;
  assert.ok(game.submitAction(room, a.id, { skill: '파', targetId: b.id }, room.round).ok);
  assert.ok(game.submitAction(room, b.id, { skill: '아' }, room.round).ok);
  return game.reveal(room, { force: true, now: 5000 });
}

test('관전석 채팅: 한 사람 3초 2개에 더해 관전자 전체가 3초에 6개, 방 전체가 3초에 8개까지', () => {
  const room = rooms.createRoom('div-secret-5');
  const a = rooms.joinRoom(room, { secret: 'a', avatarId: avatar(0) }).player;
  const b = rooms.joinRoom(room, { secret: 'b', avatarId: avatar(1) }).player;
  const c = rooms.joinRoom(room, { secret: 'c', avatarId: avatar(2) }).player;
  const ws = Array.from({ length: 8 }, (_, i) => legacySpectator(room, `w-${i}`).player);
  playUntilOut(room, a, b);
  const t0 = 100000;
  const text = chat.SPECTATOR_CHATS[0];
  for (let i = 0; i < chat.SPECTATOR_ROOM_MAX; i++) assert.ok(chat.addMessage(room, ws[i], text, t0 + i).message);
  assert.match(chat.addMessage(room, ws[7], text, t0 + 10).error, /관전석/);
  // 아웃된 참가자는 관전석 제한과 상관없지만, 방 전체 제한(8개)은 받는다
  assert.equal(chat.ROOM_MAX, 8);
  assert.ok(chat.addMessage(room, b, text, t0 + 11).message);
  assert.ok(chat.addMessage(room, b, text, t0 + 12).message);
  assert.match(chat.addMessage(room, b, text, t0 + 13).error, /너무 빨리/);
  assert.ok(c.alive);
  assert.ok(chat.addMessage(room, ws[7], text, t0 + chat.RATE_WINDOW_MS + 20).message);
});

test('방 전체 채팅 제한: 3초에 8개를 넘으면 누구든 잠시 막힘', () => {
  const room = rooms.createRoom('div-secret-6');
  const t0 = 100000;
  const ws = Array.from({ length: 12 }, (_, i) => legacySpectator(room, `w-${i}`).player);
  // 관전석 제한(6)을 피해 시간을 나눠 보내도 방 전체 8개에서 막힌다
  room.spectatorChatTimes = [];
  for (let i = 0; i < chat.ROOM_MAX; i++) {
    room.spectatorChatTimes = []; // 관전석 제한은 이 테스트에서 보지 않는다
    assert.ok(chat.addMessage(room, ws[i], '👍', t0 + i).message, `메시지 ${i + 1}`);
  }
  room.spectatorChatTimes = [];
  assert.match(chat.addMessage(room, ws[9], '👍', t0 + 20).error, /몰리고/);
  assert.ok(chat.addMessage(room, ws[9], '👍', t0 + chat.RATE_WINDOW_MS + 1).message);
});

test('채팅 권한: 관전자·아웃된 참가자만. 살아 있는 참가자·진행자·대기실의 참가자는 못 보냄', () => {
  const room = rooms.createRoom('div-secret-7');
  // v3에는 진행만 하기 입장이 없지만, 남아 있는 코드 경로(게임에 참가하지 않는 호스트)도 채팅은 못 한다.
  const host = rooms.addPlayer(room, { secret: 'h', nickname: '진행자', playing: false }).player;
  room.hostId = host.id;
  const a = rooms.joinRoom(room, { secret: 'a', avatarId: avatar(0) }).player;
  const b = rooms.joinRoom(room, { secret: 'b', avatarId: avatar(1) }).player;
  const c = rooms.joinRoom(room, { secret: 'c', avatarId: avatar(2) }).player;
  const w = legacySpectator(room, 'w').player;
  const text = chat.SPECTATOR_CHATS[1];
  // 대기실: 관전자만
  assert.ok(chat.addMessage(room, w, text, 1000).message);
  for (const p of [host, a, b]) assert.match(chat.addMessage(room, p, text, 1000).error, /관전자와 아웃된/);
  playUntilOut(room, a, b);
  assert.equal(b.alive, false);
  assert.equal(room.status, 'revealing');
  // 결과 공개 연출 중에는 이번에 아웃된 사람도 아직 못 보낸다 (결과를 미리 알리지 않게)
  assert.match(chat.addMessage(room, b, text, 5000 + 100, { revealMs: 5200 }).error, /관전자와 아웃된/);
  assert.ok(chat.addMessage(room, b, text, 5000 + 5200, { revealMs: 5200 }).message);
  for (const p of [host, a, c]) assert.match(chat.addMessage(room, p, text, 20000).error, /관전자와 아웃된/);
  // 다음 라운드에도 아웃된 사람은 계속 보낼 수 있다
  assert.ok(game.nextRound(room, { now: 20000 }).ok);
  assert.ok(chat.addMessage(room, b, text, 30000).message);
  // 나간 사람은 못 보낸다
  w.left = true;
  assert.match(chat.addMessage(room, w, text, 40000).error, /참가해 있지/);
});

test('v3 말풍선 위치: 아웃된 사람은 자기 캐릭터, 관전자는 사업부가 없어 위에 띄움(null)', () => {
  const room = rooms.createRoom('div-secret-8');
  const a = rooms.joinRoom(room, { secret: 'a', avatarId: avatar(0) }).player;
  const b = rooms.joinRoom(room, { secret: 'b', avatarId: avatar(1) }).player;
  rooms.joinRoom(room, { secret: 'c', avatarId: avatar(2) });
  const w0 = legacySpectator(room, 'w0').player;
  playUntilOut(room, a, b);
  const send = (p, now) => chat.addMessage(room, p, '👏', now).message;
  assert.equal(send(w0, 100000).anchorId, null);
  const mine = send(b, 100003);
  assert.equal(mine.anchorId, b.id);
  assert.equal(mine.playerId, b.id);
  assert.equal(mine.nickname, '노을');
  assert.equal(send(w0, 200000).nickname, '관전1');
});

test('v3 응원: 사업부가 없으니 "○○ 화이팅"은 누구도 못 보냄, 빠른 말은 그대로', () => {
  const room = rooms.createRoom('div-secret-9');
  const w = legacySpectator(room, 'w').player;
  assert.match(chat.addMessage(room, w, '📣 인천공장 화이팅!', 1000).error, /내 사업부만/);
  assert.ok(chat.addMessage(room, w, '⏰ 빨리빨리!', 1001).message);
  assert.deepEqual([...chat.SPECTATOR_CHATS], ['🙅 쏘지 마세요!', '⏰ 빨리빨리!', '🎯 나이스 샷!', '😂 ㅋㅋㅋㅋ', '😱 헉!', '🤝 굿 게임!']);
});

test("v3: 관전자는 사업부가 없어 '막' 연속 횟수를 받지 않고, 참가자는 본인 것만", () => {
  const room = rooms.createRoom('team-block-1');
  const p1 = rooms.joinRoom(room, { secret: 'p1', avatarId: avatar(0) }).player;
  const p2 = rooms.joinRoom(room, { secret: 'p2', avatarId: avatar(1) }).player;
  const w1 = legacySpectator(room, 'w1').player;
  assert.ok(game.startGame(room).ok);
  assert.ok(game.submitAction(room, p1.id, { skill: '막' }, room.round).ok);
  assert.ok(game.submitAction(room, p2.id, { skill: '막' }, room.round).ok);
  assert.ok(game.reveal(room).ok);
  assert.equal(rooms.publicState(room, w1.id).teamBlock, null);
  assert.equal(rooms.publicState(room, p1.id).myBlockStreak, 1);
  assert.ok(!JSON.stringify(rooms.publicState(room, w1.id)).includes('"streak"'));
});

test('v3 사업부 연습방: 사업부마다 고정 코드, 처음 열 때 만들어지고 처음 들어온 사람이 방장 후보', () => {
  assert.equal(rooms.PRACTICE_CODES.length, D.length);
  for (const code of rooms.PRACTICE_CODES) assert.match(code, /^[A-HJKMNP-Z2-9]{6}$/, '헷갈리는 글자 없음');
  const before = rooms.practiceRooms();
  assert.deepEqual(before.map((r) => r.division), [...D]);
  for (const r of before) assert.ok(r.status === 'empty' || rooms.getRoom(r.code));
  // 없는 코드는 열리지 않고, 연습방 코드는 소문자·공백도 받아 그 방을 만든다
  assert.equal(rooms.openRoom('NOPE99'), null);
  assert.equal(rooms.practiceDivision('__proto__'), null);
  const code = rooms.PRACTICE_CODES[2];
  const room = rooms.openRoom(` ${code.toLowerCase()} `);
  assert.equal(room.code, code);
  assert.equal(room.division, D[2]);
  assert.equal(room.creatorSecret, null);
  assert.equal(room.hostId, null);
  assert.equal(rooms.openRoom(code), room, '같은 방을 돌려줌');
  assert.equal(rooms.publicState(room, null).division, D[2]);
  // 목록: 인원과 상태
  const a = rooms.joinRoom(room, { secret: 'pa', avatarId: avatar(0) }).player;
  rooms.joinRoom(room, { secret: 'pb', avatarId: avatar(1) });
  let entry = rooms.practiceRooms().find((r) => r.code === code);
  assert.deepEqual([entry.players, entry.status], [2, 'lobby']);
  room.hostId = a.id;
  assert.ok(game.startGame(room).ok);
  entry = rooms.practiceRooms().find((r) => r.code === code);
  assert.equal(entry.status, 'choosing');
  rooms.deleteRoom(code);
  entry = rooms.practiceRooms().find((r) => r.code === code);
  assert.deepEqual([entry.players, entry.status], [0, 'empty']);
});
