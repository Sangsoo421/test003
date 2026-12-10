'use strict';

// 사업부로 입장하기, 순수 관전자(최대 50명), 진행만 하는 방장
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const rooms = require('../server/rooms');
const game = require('../server/game');
const chat = require('../server/chat');

const D = rooms.DIVISIONS;
const avatar = (i) => rooms.avatarIds()[i];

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

test('참가자: 이름은 고른 사업부, 사업부마다 한 명, 목록에 없는 사업부·빈 값은 거부', () => {
  const room = rooms.createRoom('div-secret-1');
  const a = rooms.joinRoom(room, { secret: 's-a', division: D[0], avatarId: avatar(0) });
  assert.equal(a.player.nickname, '선강사업부');
  assert.equal(a.player.division, '선강사업부');
  assert.equal(a.player.playing, true);
  assert.equal(a.player.spectator, false);
  assert.match(rooms.joinRoom(room, { secret: 's-b', division: D[0], avatarId: avatar(1) }).error, /이미 다른 참가자가 고른 사업부/);
  for (const bad of ['', '영업부', '<b>선강사업부</b>', 42, null, undefined, { name: D[0] }, '__proto__']) {
    assert.match(rooms.joinRoom(room, { secret: 's-x', division: bad, avatarId: avatar(2) }).error, /사업부를 골라/, String(bad));
  }
  // 앞뒤 공백·NFD는 정리해서 받는다
  const b = rooms.joinRoom(room, { secret: 's-c', division: ` ${D[1].normalize('NFD')} `, avatarId: avatar(3) });
  assert.equal(b.player.nickname, '압연사업부');
  assert.deepEqual(rooms.takenDivisions(room), ['선강사업부', '압연사업부']);
  assert.match(rooms.joinRoom(room, { secret: 's-d', division: D[2], avatarId: avatar(4), role: 'king' }).error, /입장 방법/);
});

test('8개 사업부가 모두 참가하면 가득 참, 관전은 계속 가능', () => {
  const room = rooms.createRoom('div-secret-2');
  D.forEach((d, i) => assert.ok(rooms.joinRoom(room, { secret: `p-${i}`, division: d, avatarId: avatar(i) }).player));
  assert.ok(rooms.isFull(room));
  assert.ok(rooms.joinRoom(room, { secret: 'w-1', division: D[0], role: 'spectator' }).player);
});

test('관전자: 같은 사업부도 여럿, 이름은 "○○ 관전N", 인원·호스트에 세지 않음, 최대 50명', () => {
  const room = rooms.createRoom('div-secret-3');
  // 진행자는 사업부를 고르지 않아도 된다 (보내도 무시)
  const host = rooms.joinRoom(room, { secret: 'h', role: 'host' }).player;
  room.hostId = host.id;
  assert.equal(host.nickname, '진행자');
  assert.equal(host.division, null);
  assert.equal(host.playing, false);
  assert.equal(host.spectator, false);
  rooms.joinRoom(room, { secret: 'p1', division: D[0], avatarId: avatar(0) });
  rooms.joinRoom(room, { secret: 'p2', division: D[1], avatarId: avatar(1) });
  const w1 = rooms.joinRoom(room, { secret: 'w1', division: D[0], role: 'spectator' }).player;
  const w2 = rooms.joinRoom(room, { secret: 'w2', division: D[0], role: 'spectator' }).player;
  const w3 = rooms.joinRoom(room, { secret: 'w3', division: D[7], role: 'spectator' }).player;
  assert.deepEqual([w1.nickname, w2.nickname, w3.nickname], ['선강사업부 관전1', '선강사업부 관전2', '본부직속(실) 관전1']);
  assert.equal(w1.avatarId, null);
  assert.equal(rooms.playingPlayers(room).length, 2);
  assert.deepEqual(rooms.takenDivisions(room), ['선강사업부', '압연사업부']); // 관전자·방장 사업부는 막지 않음
  // 관전자는 게임에 참가하지 않고, 호스트를 넘겨받지 않는다
  assert.ok(game.startGame(room).ok);
  assert.equal(w1.inGame, false);
  assert.ok(game.submitAction(room, w1.id, { skill: '아' }, room.round).error);
  const next = rooms.transferHost(room, host.id);
  assert.equal(next.playing, true);
  // 공개 상태에 관전 표시가 있고 비밀 값은 없다
  const state = rooms.publicState(room, w1.id);
  assert.equal(state.players.find((p) => p.id === w1.id).spectator, true);
  assert.ok(!JSON.stringify(state).includes('w1"'));
  for (const p of state.players) assert.equal(p.secret, undefined);
});

test('관전자 50명이 차면 더 받지 않음 (참가자·방장과 별도)', () => {
  const room = rooms.createRoom('div-secret-4');
  for (let i = 0; i < rooms.MAX_SPECTATORS; i++) {
    assert.ok(rooms.joinRoom(room, { secret: `w-${i}`, division: D[i % 8], role: 'spectator' }).player, `관전 ${i + 1}`);
  }
  assert.equal(rooms.MAX_SPECTATORS, 50);
  assert.ok(rooms.spectatorsFull(room));
  assert.match(rooms.joinRoom(room, { secret: 'w-x', division: D[0], role: 'spectator' }).error, /관전석이 가득/);
  assert.ok(rooms.joinRoom(room, { secret: 'p-1', division: D[0], avatarId: avatar(0) }).player);
  assert.ok(rooms.joinRoom(room, { secret: 'h-1', division: D[1], role: 'host' }).player); // 사업부를 보내도 됨
  assert.equal(room.players.length, 52);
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
  const a = rooms.joinRoom(room, { secret: 'a', division: D[0], avatarId: avatar(0) }).player;
  const b = rooms.joinRoom(room, { secret: 'b', division: D[1], avatarId: avatar(1) }).player;
  const c = rooms.joinRoom(room, { secret: 'c', division: D[2], avatarId: avatar(2) }).player;
  const ws = Array.from({ length: 8 }, (_, i) => rooms.joinRoom(room, { secret: `w-${i}`, division: D[i], role: 'spectator' }).player);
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
  const ws = Array.from({ length: 12 }, (_, i) => rooms.joinRoom(room, { secret: `w-${i}`, division: D[i % 8], role: 'spectator' }).player);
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
  const host = rooms.joinRoom(room, { secret: 'h', role: 'host' }).player;
  room.hostId = host.id;
  const a = rooms.joinRoom(room, { secret: 'a', division: D[0], avatarId: avatar(0) }).player;
  const b = rooms.joinRoom(room, { secret: 'b', division: D[1], avatarId: avatar(1) }).player;
  const c = rooms.joinRoom(room, { secret: 'c', division: D[2], avatarId: avatar(2) }).player;
  const w = rooms.joinRoom(room, { secret: 'w', division: D[0], role: 'spectator' }).player;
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

test('말풍선 위치: 아웃된 사람은 자기 캐릭터, 관전자는 같은 사업부 대표 캐릭터, 없으면 null', () => {
  const room = rooms.createRoom('div-secret-8');
  const a = rooms.joinRoom(room, { secret: 'a', division: D[0], avatarId: avatar(0) }).player;
  const b = rooms.joinRoom(room, { secret: 'b', division: D[1], avatarId: avatar(1) }).player;
  rooms.joinRoom(room, { secret: 'c', division: D[2], avatarId: avatar(2) });
  const w0 = rooms.joinRoom(room, { secret: 'w0', division: D[0], role: 'spectator' }).player;
  const w1 = rooms.joinRoom(room, { secret: 'w1', division: D[1], role: 'spectator' }).player;
  const w7 = rooms.joinRoom(room, { secret: 'w7', division: D[7], role: 'spectator' }).player;
  playUntilOut(room, a, b);
  const send = (p, now) => chat.addMessage(room, p, '👏', now).message;
  assert.equal(send(w0, 100000).anchorId, a.id);
  assert.equal(send(w1, 100001).anchorId, b.id); // 대표가 아웃돼도 그 캐릭터에 뜬다
  assert.equal(send(w7, 100002).anchorId, null); // 본부직속(실) 참가자가 없음
  const mine = send(b, 100003);
  assert.equal(mine.anchorId, b.id);
  assert.equal(mine.playerId, b.id);
  assert.equal(mine.nickname, '압연사업부');
  assert.equal(send(w0, 200000).nickname, '선강사업부 관전1');
});

test('내 사업부 화이팅: 관전자·아웃된 사람은 자기 사업부만 응원할 수 있음', () => {
  const room = rooms.createRoom('div-secret-9');
  const w = rooms.joinRoom(room, { secret: 'w', division: D[4], role: 'spectator' }).player;
  assert.equal(chat.cheerText(D[4]), '📣 인천공장 화이팅!');
  assert.ok(chat.addMessage(room, w, '📣 인천공장 화이팅!', 1000).message);
  assert.match(chat.addMessage(room, w, '📣 포항공장 화이팅!', 1001).error, /내 사업부만/);
  assert.match(chat.addMessage(room, w, '📣 없는부서 화이팅!', 5000).error, /빠른 말만/);
  for (const gone of ['👀 구경할게요', '📣 힘내세요!', '🍿 꿀잼이에요', '😭 다음 판엔 꼭!']) {
    assert.match(chat.addMessage(room, w, gone, 9000).error, /빠른 말만/, gone);
  }
  assert.deepEqual([...chat.SPECTATOR_CHATS], ['🙅 쏘지 마세요!', '⏰ 빨리빨리!', '🎯 나이스 샷!', '😂 ㅋㅋㅋㅋ', '😱 헉!', '🤝 굿 게임!']);
});

test("v0.8: 관전자는 고른 사업부 대표의 '막' 연속 횟수만 받는다", () => {
  const room = rooms.createRoom('team-block-1');
  const p1 = rooms.joinRoom(room, { secret: 'p1', division: D[0], avatarId: avatar(0) }).player;
  const p2 = rooms.joinRoom(room, { secret: 'p2', division: D[1], avatarId: avatar(1) }).player;
  const w1 = rooms.joinRoom(room, { secret: 'w1', division: D[0], role: 'spectator' }).player;
  const w7 = rooms.joinRoom(room, { secret: 'w7', division: D[7], role: 'spectator' }).player;
  assert.equal(rooms.publicState(room, w1.id).teamBlock, null); // 게임 전
  assert.ok(game.startGame(room).ok);
  assert.ok(game.submitAction(room, p1.id, { skill: '막' }, room.round).ok);
  assert.ok(game.submitAction(room, p2.id, { skill: '막' }, room.round).ok);
  assert.ok(game.reveal(room).ok);
  assert.deepEqual(rooms.publicState(room, w1.id).teamBlock, { playerId: p1.id, streak: 1 });
  assert.equal(rooms.publicState(room, w7.id).teamBlock, null); // 그 사업부엔 참가자가 없음
  assert.equal(rooms.publicState(room, p1.id).teamBlock, null); // 참가자는 본인 것만 (myBlockStreak)
  assert.equal(rooms.publicState(room, p2.id).myBlockStreak, 1);
  assert.ok(!JSON.stringify(rooms.publicState(room, w1.id)).includes(`"playerId":"${p2.id}","streak"`));
});
