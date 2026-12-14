// @ts-check
// 라운드 제한 시간, 진행봇 재촉, 빠른 말, 진동
const { test, expect, TIMER, NAMES } = require('./helpers');

/** navigator.vibrate를 가로채 호출 기록을 window.__vib에 남긴다. */
async function recordVibration(page) {
  await page.evaluate(() => {
    window.__vib = [];
    navigator.vibrate = (pattern) => {
      window.__vib.push(pattern);
      return true;
    };
  });
}
const vibs = (page) => page.evaluate(() => window.__vib);

test('@smoke 라운드 제한 시간이 보이고, 진행봇이 안 고른 사람만 재촉, 시간이 지나도 자동 진행 없음', async ({ game }) => {
  const { host: A, players } = await game.lobby(2, { base: TIMER });
  const [, B] = players;
  await game.start(players);
  await Promise.all(players.map(recordVibration));

  // 모두 같은 남은 시간을 본다 (서버 기준 경과 시간)
  await expect(A.locator('#round-timer-text')).toHaveText(/⏱️ 0:0[4-6]|⏰ 0:0[4-6]/);
  await expect(B.locator('#round-timer-text')).toHaveText(/⏱️ 0:0[4-6]|⏰ 0:0[4-6]/);

  await A.choose('아');
  // 3초쯤: 진행봇이 아직 안 고른 B만 재촉한다. 말풍선은 모두에게 보인다.
  const botBubble = A.locator('.chat-bubble.is-bot');
  await expect(botBubble).toContainText(`${NAMES[1]}님`, { timeout: 8000 });
  await expect(botBubble).not.toContainText(`${NAMES[0]}님`);
  await expect(botBubble.locator('.chat-bubble-name')).toHaveText('🤖 진행봇');
  await expect(B.locator('.chat-bubble.is-bot')).toBeVisible();
  await expect.poll(() => vibs(B)).toContainEqual([80, 60, 80]);
  expect(await vibs(A)).toEqual([]);

  // 6초가 지나면 시간 초과 표시. 하지만 라운드는 그대로이고 B는 아직 고를 수 있다.
  await expect(A.locator('#round-timer-text')).toContainText('시간 초과', { timeout: 6000 });
  await expect(A.locator('#round-timer')).toHaveClass(/is-over/);
  await A.waitForTimeout(1500);
  expect(await A.screenId()).toBe('screen-round');
  expect(await B.screenId()).toBe('screen-round');
  await expect(A.locator('#btn-reveal')).toBeDisabled();
  await B.choose('막');
  await expect(A.locator('#btn-reveal')).toBeEnabled();
  await A.click('#btn-reveal');
  await Promise.all(players.map((p) => p.waitSummary()));

  // 다음 라운드에서 시간이 새로 시작된다
  await game.next(A, players);
  await expect(A.locator('#round-timer-text')).toHaveText(/0:0[4-6]/);
  await expect(A.locator('#round-timer')).not.toHaveClass(/is-over/);
});

test('파에 맞으면 강한 진동, 파를 막거나 상쇄되면 약한 진동', async ({ game }) => {
  const { host: A, players } = await game.lobby(3);
  const [, B, C] = players;
  await game.start(players);
  await Promise.all(players.map(recordVibration));

  // A 파→B, B 막: A(쏜 사람)와 B(막은 사람) 모두 약한 진동, 관계없는 C는 진동 없음
  await game.round(A, [[A, '파', B], [B, '막'], [C, '아']], players);
  expect(await vibs(A)).toEqual([[60]]);
  expect(await vibs(B)).toEqual([[60]]);
  expect(await vibs(C)).toEqual([]);
  await game.next(A, players);

  // B 파→C, C 파→B: 서로를 겨눈 파는 상쇄 → 약한 진동
  await game.round(A, [[A, '아'], [B, '아'], [C, '아']], players);
  await game.next(A, players);
  await Promise.all(players.map(recordVibration));
  await game.round(A, [[A, '아'], [B, '파', C], [C, '파', B]], players);
  expect(await vibs(B)).toEqual([[60]]);
  expect(await vibs(C)).toEqual([[60]]);
  expect(await vibs(A)).toEqual([]);
  await game.next(A, players);

  // A 파→C, C 아: C는 맞아서 아웃 → 강한 진동, 명중시킨 A는 진동 없음
  await Promise.all(players.map(recordVibration));
  await game.round(A, [[A, '파', C], [B, '아'], [C, '아']], players);
  expect(await vibs(C)).toEqual([[220, 80, 320]]);
  expect(await vibs(A)).toEqual([]);
});

test('@smoke 빠른 말: 아웃된 사람이 누르면 바로 말풍선으로 보내지고, 화면이 옆으로 넘치지 않음', async ({ game }) => {
  const { host: A, players } = await game.lobby(3);
  const [, B, W] = players;
  await game.start(players);
  await game.round(A, [[A, '파', W], [B, '아'], [W, '아']], players);
  await expect(W.locator('#chat-bar')).toBeVisible(); // 아웃되면 바로 떠 있다
  await expect(A.locator('#chat-bar')).toBeHidden(); // 살아 있는 참가자는 채팅 없음
  const quick = W.locator('.chat-quick-btn');
  expect(await quick.count()).toBe(6); // 빠른 말 6개 (v3: 사업부 화이팅 없음)
  await W.locator('.chat-quick-btn', { hasText: '빨리빨리' }).click();
  await expect(B.locator(`.chat-bubble[data-player="${W.pid}"] .chat-bubble-text`)).toHaveText('⏰ 빨리빨리!');
  await expect(W.locator('#input-chat')).toHaveCount(0); // 직접 입력은 없다
  await expect(W.locator('.chat-quick-btn', { hasText: '나이스 샷' })).toHaveCount(1);
  await expect(W.locator('.chat-quick-btn', { hasText: '굿 게임' })).toHaveCount(1);
  await expect(W.locator('.chat-quick-btn', { hasText: '쏘지 마세요' })).toHaveCount(1);
  await expect(W.locator('.chat-quick-btn', { hasText: '각오해' })).toHaveCount(0);
  const box = await quick.first().boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  const overflow = await W.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('@smoke 이모지 반응은 크게 뜨고, 아웃되면 그때부터 채팅할 수 있음 (게임 중에 들어온 대기 참가자는 못 함)', async ({ game }) => {
  const { host: A, players } = await game.lobby(3);
  const [, B, C] = players;
  await game.start(players);
  const late = await game.player('늦은이');
  await late.goto(`${late.baseUrl}/room/${await A.evaluate(() => state.code)}`);
  await late.joinForm('늦은이', 5);
  await late.waitScreen('screen-round');
  const everyone = [...players, late];
  for (const p of everyone) await expect(p.locator('#chat-bar')).toBeHidden();

  // B가 아웃되면 B만 채팅 줄이 생긴다
  await game.round(A, [[A, '파', B], [B, '아'], [C, '아']], everyone);
  await expect(B.locator('#chat-bar')).toBeVisible();
  for (const p of [A, C, late]) await expect(p.locator('#chat-bar')).toBeHidden();
  await expect(B.locator('.chat-react-btn')).toHaveCount(5);
  await B.locator('.chat-react-btn', { hasText: '👏' }).click();
  const bubble = A.locator(`.chat-bubble[data-player="${B.pid}"]`);
  await expect(bubble).toHaveClass(/is-emoji/);
  await expect(bubble.locator('.chat-bubble-text')).toHaveText('👏');
  await game.next(A, everyone);
  await expect(B.locator('.chat-quick-btn', { hasText: '화이팅' })).toHaveCount(0);
  await B.locator('.chat-quick-btn', { hasText: '굿 게임' }).click();
  await expect(A.locator(`.chat-bubble[data-player="${B.pid}"] .chat-bubble-text`)).toHaveText('🤝 굿 게임!');
});

test('@smoke 라운드 제한 시간은 생존자 수로: 5명 60초 → 4명 40초 → 3명 30초 → 2명 20초', async ({ game }) => {
  const { host: A, players } = await game.lobby(5); // 고정값(DBG_ROUND_MS) 없는 서버
  const [, B, C, D, E] = players;
  const limit = () => A.evaluate(() => [state.room.roundMs, state.timer.total]);
  await game.start(players);
  expect(await limit()).toEqual([60000, 60000]);
  await expect(A.locator('#round-timer-text')).toHaveText(/0:5[89]|1:00/);
  // 한 라운드에 한 명씩 아웃: 공격자가 파, 나머지는 아로 기 모으기 (A는 1라운드, B는 기를 모아 2·3라운드)
  let alive = players;
  for (const [attacker, target, ms, text] of [[A, E, 40000, /0:[34]\d/], [B, D, 30000, /0:[23]\d/], [B, C, 20000, /0:[12]\d/]]) {
    await game.round(A, alive.map((p) => (p === attacker ? [p, '파', target] : [p, '아'])), players);
    alive = alive.filter((p) => p !== target);
    await game.next(A, players);
    expect(await limit()).toEqual([ms, ms]);
    await expect(A.locator('#round-timer-text')).toHaveText(text);
    await expect(B.locator('#round-timer-text')).toHaveText(text);
  }
});
