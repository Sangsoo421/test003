'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const rooms = require('../server/rooms');
const game = require('../server/game');
const bot = require('../server/bot');

const ROUND = 60_000;

function startedRoom(now = 1000) {
  const room = rooms.createRoom('creator-secret-bot-1');
  for (const [i, name] of ['에이', '비이', '씨이'].entries()) {
    rooms.addPlayer(room, { secret: `secret-bot-${i}-123`, nickname: name, avatarId: rooms.avatarIds()[i] });
  }
  assert.ok(game.startGame(room, { now }).ok);
  return room;
}

test('라운드 시작·다음 라운드에서 제한 시간이 새로 시작되고, 공개·대기실에서는 멈춤', () => {
  const room = startedRoom(1000);
  assert.equal(room.roundStartedAt, 1000);
  assert.equal(room.nudgeStep, 0);
  for (const p of room.players) game.submitAction(room, p.id, { skill: '아' }, 1);
  assert.ok(game.reveal(room, { now: 5000 }).ok);
  assert.equal(room.roundStartedAt, null);
  room.nudgeStep = 3;
  assert.ok(game.nextRound(room, { now: 9000, revealMs: 0 }).ok);
  assert.equal(room.roundStartedAt, 9000);
  assert.equal(room.nudgeStep, 0);
});

test('진행봇: 30·50·60초에 아직 안 고른 사람만 재촉하고, 같은 재촉은 한 번만', () => {
  const room = startedRoom(0);
  const [a, b, c] = room.players;
  game.submitAction(room, a.id, { skill: '아' }, 1);
  assert.equal(bot.nudge(room, 29_000, ROUND), null);
  const m1 = bot.nudge(room, 30_000, ROUND);
  assert.ok(m1.bot);
  assert.equal(m1.playerId, bot.BOT_ID);
  assert.deepEqual(m1.targets, [b.id, c.id]);
  assert.match(m1.text, /30초 남았어요! 비이, 씨이님/);
  assert.equal(bot.nudge(room, 31_000, ROUND), null);
  game.submitAction(room, b.id, { skill: '막' }, 1);
  const m2 = bot.nudge(room, 50_000, ROUND);
  assert.deepEqual(m2.targets, [c.id]);
  assert.match(m2.text, /10초 남았어요! 씨이님/);
  assert.match(bot.nudge(room, 60_000, ROUND).text, /시간 끝! 씨이님/);
  assert.ok(m2.id > m1.id);
});

test('진행봇: 시간이 지나도 강제로 진행하지 않고, 재촉은 최대 횟수까지만', () => {
  const room = startedRoom(0);
  const sent = [];
  for (let t = 0; t <= 10 * ROUND; t += 1000) {
    const m = bot.nudge(room, t, ROUND);
    if (m) sent.push(t);
  }
  assert.deepEqual(sent, [30_000, 50_000, 60_000, 80_000, 100_000, 120_000]);
  assert.equal(sent.length, bot.MAX_NUDGES);
  assert.equal(room.status, 'choosing'); // 자동 진행 없음
  assert.equal(room.round, 1);
});

test('진행봇: 모두 골랐으면 재촉하지 않음, 서버가 바빠 여러 단계를 건너뛰면 마지막 것 하나만', () => {
  const room = startedRoom(0);
  for (const p of room.players) game.submitAction(room, p.id, { skill: '아' }, 1);
  assert.equal(bot.nudge(room, 30_000, ROUND), null);
  const late = startedRoom(0);
  const m = bot.nudge(late, 61_000, ROUND);
  assert.match(m.text, /시간 끝/);
  assert.equal(bot.nudge(late, 62_000, ROUND), null);
});

test('진행봇: 많이 기다리면 이름은 둘까지만, 공개·대기실에서는 재촉 없음', () => {
  const room = startedRoom(0);
  assert.match(bot.nudge(room, 30_000, ROUND).text, /에이, 비이 외 1명님/);
  room.status = 'revealing';
  assert.equal(bot.nudge(room, 50_000, ROUND), null);
});
