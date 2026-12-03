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
  await expect(botBubble).toContainText(`${NAMES[1]}님`, { timeout: 5000 });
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

test('@smoke 빠른 말: 누르면 바로 내 캐릭터 옆 말풍선으로 보내지고, 화면이 옆으로 넘치지 않음', async ({ game }) => {
  const { host: A, players } = await game.lobby(2);
  const [, B] = players;
  await expect(A.locator('#chat-bar')).toBeVisible(); // 처음부터 떠 있다
  const quick = A.locator('.chat-quick-btn');
  expect(await quick.count()).toBeGreaterThanOrEqual(8);
  await A.locator('.chat-quick-btn', { hasText: '쏘지 마세요' }).click();
  await expect(B.locator(`.chat-bubble[data-player="${A.pid}"] .chat-bubble-text`)).toHaveText("🙅 쏘지 마세요!");
  await expect(A.locator('#input-chat')).toHaveCount(0); // 직접 입력은 없다
  await expect(A.locator('.chat-quick-btn', { hasText: '나이스 샷' })).toHaveCount(1);
  await expect(A.locator('.chat-quick-btn', { hasText: '굿 게임' })).toHaveCount(1);
  await expect(A.locator('.chat-quick-btn', { hasText: '각오해' })).toHaveCount(0);
  const box = await quick.first().boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(44);
  const overflow = await A.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  // 입력줄이 열려 있어도 결정 버튼이 가려지지 않는다
  await game.start(players);
  await A.locator('.skill-btn[data-skill="아"]').click();
  const decide = await A.locator('#btn-decide').boundingBox();
  const bar = await A.locator('#chat-bar').boundingBox();
  expect(decide.y + decide.height).toBeLessThanOrEqual(bar.y + 1);
});

test('@smoke 이모지 반응은 크게 뜨고, 아웃되거나 관전 중이면 응원·구경 문구로 바뀜', async ({ game }) => {
  const { host: A, players } = await game.lobby(3);
  const [, B, C] = players;
  await game.start(players);
  const late = await game.player('늦은이');
  await late.goto(`${late.baseUrl}/room/${await A.evaluate(() => state.code)}`);
  await late.joinForm('늦은이', 5);
  await late.waitScreen('screen-round');
  const everyone = [...players, late];

  // 이모지 반응: 말풍선에 이모지만 크게
  await expect(A.locator('.chat-react-btn')).toHaveCount(5);
  await A.locator('.chat-react-btn', { hasText: '👏' }).click();
  const bubble = B.locator(`.chat-bubble[data-player="${A.pid}"]`);
  await expect(bubble).toHaveClass(/is-emoji/);
  await expect(bubble.locator('.chat-bubble-text')).toHaveText('👏');

  // 플레이어는 게임용 빠른 말, 관전자(게임 중에 들어온 사람)는 구경 문구
  await expect(B.locator('.chat-quick-btn', { hasText: '쏘지 마세요' })).toHaveCount(1);
  await expect(late.locator('.chat-quick-btn', { hasText: '구경할게요' })).toHaveCount(1);
  await expect(late.locator('.chat-quick-btn', { hasText: '쏘지 마세요' })).toHaveCount(0);

  // B가 아웃되면 B도 응원·구경 문구로 바뀌고, 관전 문구도 보낼 수 있다
  await game.round(A, [[A, '파', B], [B, '아'], [C, '아']], everyone);
  await game.next(A, everyone);
  await expect(B.locator('.chat-quick-btn', { hasText: '힘내세요' })).toHaveCount(1);
  await expect(B.locator('.chat-quick-btn', { hasText: '쏘지 마세요' })).toHaveCount(0);
  await expect(A.locator('.chat-quick-btn', { hasText: '쏘지 마세요' })).toHaveCount(1);
  await B.locator('.chat-quick-btn', { hasText: '힘내세요' }).click();
  await expect(A.locator(`.chat-bubble[data-player="${B.pid}"] .chat-bubble-text`)).toHaveText('📣 힘내세요!');
});
