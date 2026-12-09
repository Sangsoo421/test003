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
  const host = rooms.joinRoom(room, { secret: 'h', division: D[3], role: 'host' }).player;
  room.hostId = host.id;
  assert.equal(host.nickname, '품질사업부 방장');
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
  assert.ok(rooms.joinRoom(room, { secret: 'h-1', division: D[1], role: 'host' }).player);
  assert.equal(room.players.length, 52);
});

test('관전석 채팅: 한 사람 3초 2개에 더해 관전자 전체가 3초에 6개까지', () => {
  const room = rooms.createRoom('div-secret-5');
  const ws = Array.from({ length: 8 }, (_, i) => rooms.joinRoom(room, { secret: `w-${i}`, division: D[i], role: 'spectator' }).player);
  const text = chat.SPECTATOR_CHATS[0];
  for (let i = 0; i < chat.SPECTATOR_ROOM_MAX; i++) assert.ok(chat.addMessage(room, ws[i], text, 1000 + i).message);
  assert.match(chat.addMessage(room, ws[7], text, 1010).error, /관전석/);
  // 참가자는 관전석 제한과 상관없다
  const p = rooms.joinRoom(room, { secret: 'p', division: D[0], avatarId: avatar(0) }).player;
  assert.ok(chat.addMessage(room, p, chat.QUICK_CHATS[0], 1011).message);
  assert.ok(chat.addMessage(room, ws[7], text, 1000 + chat.RATE_WINDOW_MS + 20).message);
});
