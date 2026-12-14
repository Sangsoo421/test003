// @ts-check
'use strict';

const path = require('node:path');
const { test, expect, REAL } = require('./helpers');

const SHOT_DIR = path.join(__dirname, '..', '..', 'screenshots');

// ---------- 원기옥 '원' ----------
test('원기옥: 기 5개 전에는 잠겨 있고, 쓰면 나머지 전원 아웃 → 승리', async ({ game }) => {
  const { host: A, players } = await game.lobby(3);
  const [, B, C] = players;
  await game.start(players);
  await expect(A.locator('.skill-btn[data-skill="원"]')).toBeDisabled();
  await expect(A.locator('.skill-btn[data-skill="원"]')).toContainText('기 5개 필요');
  await game.charge(A, players, players, 4); // 기 1 → 5
  await expect(A.locator('.skill-btn[data-skill="원"]')).toBeEnabled();
  await A.click('.skill-btn[data-skill="원"]');
  await expect(A.locator('#target-area')).toBeHidden(); // 대상을 고르지 않음
  await A.click('#btn-decide');
  await B.choose('파', A); // 원기옥에 흡수
  await C.choose('막'); // 막으로도 못 막음
  await A.click('#btn-reveal');
  await Promise.all(players.map((p) => p.waitSummary()));
  const r = await A.evaluate(() => state.room.lastResult);
  expect([...r.eliminated].sort()).toEqual([B.pid, C.pid].sort());
  expect(r.winnerId).toBe(A.pid);
  expect(r.attacks.find((x) => x.attackerId === B.pid).outcome).toBe('absorbed');
  await expect(B.locator('#summary-list')).toContainText('원기옥 발동! 2명 명중');
  await expect(B.locator('#summary-list')).toContainText('원기옥에 흡수');
  await game.next(A, players, 'screen-end');
  await expect(C.locator('#end-title')).toHaveText('승리!');
});

test('원기옥: 두 명이 함께 쓰면 모두 아웃, 무승부', async ({ game }) => {
  const { host: A, players } = await game.lobby(2);
  const [, B] = players;
  await game.start(players);
  await game.charge(A, players, players, 4);
  const r = await game.round(A, [[A, '원'], [B, '원']], players);
  expect(r.draw).toBe(true);
  expect(r.eliminated).toHaveLength(2);
  await game.next(A, players, 'screen-end');
  await expect(B.locator('#end-title')).toHaveText('무승부');
});

test('원기옥: 서버는 기가 모자라거나 대상을 지정한 원기옥을 거부', async ({ game }) => {
  const { host: A, players } = await game.lobby(2);
  await game.start(players);
  const round = (await A.room()).round;
  expect((await A.emitAck('round:submit', { round, skill: '원', targetId: null })).ok).toBe(false);
});

test('원기옥 연출: 금빛 무대·구체·충격 표시가 나오고, 움직임 줄이기에서도 글자는 전달', async ({ game }) => {
  game.base = REAL;
  const { host: A, players } = await game.lobby(3);
  const [, B, C] = players;
  await C.emulateMedia({ reducedMotion: 'reduce' });
  await game.start(players);
  await game.charge(A, players, players, 4);
  await A.choose('원');
  await B.choose('아');
  await C.choose('순');
  await A.click('#btn-reveal');
  await B.waitForFunction(() => state.reveal.phase === 'skills', null, { polling: 30 });
  await expect(B.locator('#arena')).toHaveClass(/is-genki/);
  await expect(B.locator('#arena-fx .genki-orb')).toHaveCount(1);
  await expect(C.locator('#arena-fx .genki-orb')).toHaveCount(0);
  await C.waitForFunction(() => state.reveal.phase === 'attacks', null, { polling: 30 });
  expect(await C.evaluate(() => document.querySelector('.genki-banner')?.textContent)).toContain('원기옥');
  // 단계가 짧아(0.6초) 상태를 한 번에 읽어 확인한다.
  await C.waitForFunction(() => state.reveal.phase === 'impact', null, { polling: 30 });
  const seen = await C.evaluate(() => ({
    impact: document.getElementById('arena').classList.contains('is-genki-impact'),
    labels: document.querySelectorAll('.impact-genki').length,
    caption: document.getElementById('reveal-caption').textContent,
  }));
  expect(seen).toEqual({ impact: true, labels: 2, caption: expect.stringContaining('원기옥: 전원 명중') });
  await B.waitSummary();
  await C.waitSummary();
});

// ---------- 채팅 (캐릭터 옆 말풍선) ----------
/** viewer 화면에서 speaker가 보낸 말풍선이 anchor 캐릭터 바로 위(또는 아래)에 붙어 있는지 */
async function bubbleNextToAvatar(viewer, speaker, scope, anchor = speaker) {
  const bubble = viewer.locator(`.chat-bubble[data-player="${speaker.pid}"]`);
  await expect(bubble).toBeVisible();
  await expect(bubble).not.toHaveClass(/is-floating/);
  // 등장 애니메이션(0.25초 동안 커지며 튀어나옴)이 끝나야 크기·위치가 최종값이 된다.
  await bubble.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await viewer.waitForTimeout(100); // 다음 프레임에 위치가 정해진다
  const b = await bubble.boundingBox();
  const a = await viewer.locator(`${scope} [data-chat-anchor="${anchor.pid}"]`).first().boundingBox();
  const centerX = a.x + a.width / 2;
  expect(centerX, '말풍선이 캐릭터와 가로로 겹침').toBeGreaterThanOrEqual(b.x - 1);
  expect(centerX).toBeLessThanOrEqual(b.x + b.width + 1);
  const gapAbove = a.y - (b.y + b.height);
  const gapBelow = b.y - (a.y + a.height);
  expect(Math.min(Math.abs(gapAbove - 12), Math.abs(gapBelow - 12)), '캐릭터 바로 위나 아래').toBeLessThan(3);
}

test('@smoke 채팅: 관전자의 말은 같은 사업부 대표 캐릭터에, 아웃된 사람의 말은 쓰러진 자기 캐릭터에 말풍선으로', async ({ game }) => {
  const { host: A, players, code } = await game.lobby(3);
  const [, B, C] = players;
  // 살아서 겨루는 참가자는 채팅하지 않는다
  for (const p of players) {
    await expect(p.locator('#btn-chat')).toBeHidden();
    await expect(p.locator('#chat-bar')).toBeHidden();
  }
  expect((await A.emitAck('chat:send', { text: '👍' })).ok).toBe(false);
  // 관전자: B와 같은 사업부를 고르면 B 캐릭터 옆에 말풍선
  const W = await game.player('관전');
  await W.watch(code, B.nickname);
  await expect(W.locator('#btn-chat')).toBeVisible();
  await expect(W.locator('#chat-bar')).toBeVisible();
  await expect(W.locator('#btn-chat')).toHaveAttribute('aria-expanded', 'true');
  await expect(W.locator('#input-chat')).toHaveCount(0); // 직접 입력칸은 없다
  await W.locator('.chat-quick-btn', { hasText: '화이팅' }).click();
  for (const p of players) await bubbleNextToAvatar(p, W, '#lobby-players', B);
  await expect(A.locator(`.chat-bubble[data-player="${W.pid}"]`)).toHaveAttribute('data-anchor', B.pid);
  await expect(A.locator(`.chat-bubble[data-player="${W.pid}"] .chat-bubble-text`)).toHaveText('📣 압연사업부 화이팅!');
  await expect(A.locator(`.chat-bubble[data-player="${W.pid}"] .chat-bubble-name`)).toHaveText('압연 관전1');
  await expect(W.locator('.chat-bubble.is-mine')).toHaveCount(1);
  await expect(A.locator('.chat-bubble.is-mine')).toHaveCount(0);
  // 말풍선은 누르기를 막지 않는다
  expect(await A.locator('#chat-bubbles').evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
  const overflow = await W.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await A.screenshot({ path: path.join(SHOT_DIR, `chat-lobby-${test.info().project.name}.png`) });
  // 몇 초 뒤 사라진다
  await expect(A.locator('.chat-bubble')).toHaveCount(0, { timeout: 12_000 });

  const everyone = [...players, W];
  await game.start(players);
  await W.waitScreen('screen-round');
  // 게임 중: 상태창의 B 캐릭터 옆
  await W.locator('.chat-quick-btn', { hasText: '빨리빨리' }).click();
  await bubbleNextToAvatar(A, W, '#status-panel', B);
  await A.screenshot({ path: path.join(SHOT_DIR, `chat-round-${test.info().project.name}.png`) });
  // 같은 캐릭터에 새 말이 오면 바뀐다 (쌓이지 않음)
  await W.locator('.chat-quick-btn', { hasText: 'ㅋㅋㅋㅋ' }).click();
  await expect(A.locator(`.chat-bubble[data-anchor="${B.pid}"]`)).toHaveCount(1);
  await expect(A.locator(`.chat-bubble[data-anchor="${B.pid}"]`)).toContainText('😂 ㅋㅋㅋㅋ');

  // C가 아웃된다. 결과 연출이 끝나기 전에는 아직 채팅 줄이 없다가, 끝나면 생긴다.
  await A.choose('파', C);
  await B.choose('아');
  await C.choose('아');
  await A.click('#btn-reveal');
  await C.waitForFunction(() => state.room.status === 'revealing', null, { polling: 30 });
  expect(await C.evaluate(() => state.reveal.phase === 'done' || document.getElementById('chat-bar').hidden)).toBe(true);
  await Promise.all(everyone.map((p) => p.waitSummary()));
  await expect(C.locator('#chat-bar')).toBeVisible();
  await expect(A.locator('#chat-bar')).toBeHidden();
  await C.locator('.chat-quick-btn', { hasText: '굿 게임' }).click();
  // 쓰러진 C 캐릭터(결과 화면) 옆에
  await bubbleNextToAvatar(B, C, '#arena-cards');
  await expect(B.locator(`.chat-bubble[data-player="${C.pid}"]`)).toHaveAttribute('data-anchor', C.pid);
  await B.screenshot({ path: path.join(SHOT_DIR, `chat-out-${test.info().project.name}.png`) });
  // 캐릭터가 안 보이는 화면(룰 안내)에서는 이름을 붙여 띄운다
  await B.click('#btn-rules');
  await expect(B.locator(`.chat-bubble[data-player="${C.pid}"]`)).toHaveClass(/is-floating/);
  await expect(B.locator(`.chat-bubble[data-player="${C.pid}"] .chat-bubble-name`)).toBeVisible();
  // 숨기면 새로고침해도 숨긴 채로, 💬로 다시 연다
  await W.click('#btn-chat-close');
  await expect(W.locator('#chat-bar')).toBeHidden();
  await W.reload();
  await W.waitScreen('screen-reveal');
  await expect(W.locator('#chat-bar')).toBeHidden();
  await W.click('#btn-chat');
  await expect(W.locator('#chat-bar')).toBeVisible();
  // 결과 화면에서 새로고침한 아웃된 참가자도 채팅 줄이 바로 뜬다
  await C.reload();
  await C.waitScreen('screen-reveal');
  await expect(C.locator('#btn-chat')).toBeVisible();
  await expect(C.locator('#chat-bar')).toBeVisible();
});

test('채팅: 같은 사업부 참가자가 없는 관전자는 이름을 달고 위쪽에, 화면 말풍선은 10개까지', async ({ game }) => {
  const { players, code } = await game.lobby(2);
  const [A] = players;
  const W = await game.player('직속관전');
  await W.watch(code, '본부직속(실)');
  await W.locator('.chat-react-btn', { hasText: '👏' }).click();
  const bubble = A.locator(`.chat-bubble[data-player="${W.pid}"]`);
  await expect(bubble).toHaveClass(/is-floating/);
  await expect(bubble.locator('.chat-bubble-name')).toHaveText('직속 관전1');
  // 말풍선이 한꺼번에 많이 와도 화면에는 10개까지만 (오래된 것부터 지움)
  const count = await A.evaluate(() => {
    for (let i = 0; i < 25; i++) showBubble({ id: 1000 + i, playerId: `px${i}`, anchorId: null, nickname: `관전${i}`, text: '👍' });
    return document.querySelectorAll('#chat-bubbles .chat-bubble').length;
  });
  expect(count).toBe(10);
});

test('채팅: 서버는 빠른 말이 아닌 말(직접 입력·HTML·빈 값), 살아 있는 참가자, 방 밖 사람, 도배를 거부', async ({ game }) => {
  const { host: A, code } = await game.lobby(2);
  const W = await game.player('관전');
  await W.watch(code, A.nickname);
  expect((await W.emitAck('chat:send', { text: '   ' })).ok).toBe(false);
  expect((await W.emitAck('chat:send', { text: '​' })).ok).toBe(false);
  expect((await W.emitAck('chat:send', { text: 'x'.repeat(101) })).ok).toBe(false);
  expect((await W.emitAck('chat:send', { text: { toString: 'x' } })).ok).toBe(false);
  expect((await W.emitAck('chat:send', { text: '안녕 <b>모두</b>' })).ok).toBe(false);
  expect((await W.emitAck('chat:send', { text: '직접 쓴 말' })).ok).toBe(false);
  // 살아 있는 참가자는 목록에 있는 말이라도 거부
  const alive = await A.emitAck('chat:send', { text: '😱 헉!' });
  expect(alive.ok).toBe(false);
  expect(alive.error).toContain('관전자와 아웃된');
  // 3초에 2개까지
  for (let i = 0; i < 2; i++) expect((await W.emitAck('chat:send', { text: '😱 헉!' })).ok).toBe(true);
  expect((await W.emitAck('chat:send', { text: '👍' })).ok).toBe(false);
  await W.waitForTimeout(3100);
  expect((await W.emitAck('chat:send', { text: '👍' })).ok).toBe(true);

  // 입장 화면에만 있는 사람(참가 전)은 채팅을 보내지도 받지도 못한다.
  const outsider = await game.player('밖');
  await outsider.goto(`${outsider.baseUrl}/room/${code}`);
  await outsider.waitScreen('screen-join');
  await expect(outsider.locator('#btn-chat')).toBeHidden();
  expect((await outsider.emitAck('chat:send', { text: '🤝 굿 게임!' })).ok).toBe(false);
  expect(outsider.frames_.some((f) => f.payload.includes('헉'))).toBe(false);
  await expect(outsider.locator('.chat-bubble')).toHaveCount(0);
});
