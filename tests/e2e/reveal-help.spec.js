// @ts-check
// 결과를 알아보기 쉽게: 내 결과 한 줄, 공격 화살표·누가 쐈는지, 느리게 다시 보기, 단계 시간 배분
const { test, expect, REAL } = require('./helpers');

test('@smoke 내 결과 한 줄: 맞은 사람·맞힌 사람·막은 사람·상관없는 사람 각자에게 알맞은 문장', async ({ game }) => {
  const { host: A, players } = await game.lobby(4);
  const [, B, C, D] = players;
  await game.start(players);
  // A 파→B (B 아: 명중·아웃), C 파→D (D 막: 막힘)
  await game.round(A, [[A, '파', B], [B, '아'], [C, '파', D], [D, '막']], players);
  await expect(B.locator('#my-result')).toHaveClass(/is-out/);
  await expect(B.locator('#my-result-main')).toHaveText("😵 선강사업부님의 '파'에 맞아 아웃!");
  await expect(A.locator('#my-result-main')).toHaveText('💥 압연사업부님을 맞혔어요!');
  await expect(C.locator('#my-result-main')).toHaveText('😌 아무도 나를 노리지 않았어요');
  await expect(C.locator('#my-result-details')).toContainText("내 '파'를 품질사업부님이 막았어요");
  await expect(D.locator('#my-result-main')).toHaveText('🛡️ 공격을 막아 살아남았어요!');
  await expect(D.locator('#my-result-details')).toContainText("정비기술센터님의 '파'를 막았어요");

  // 맞은 카드에 누가 무엇으로 쐈는지, 화살표는 공격 수만큼 결과 아이콘과 함께
  await expect(B.locator(`#arena-cards [data-player="${B.pid}"] .impact-from`)).toHaveText('← 선강사업부의 파');
  await expect(B.locator('#arena-lines .arrow')).toHaveCount(2);
  await expect(B.locator('#arena-lines .arrow-hit .arrow-icon')).toHaveText('💥');
  await expect(B.locator('#arena-lines .arrow-blocked .arrow-icon')).toHaveText('🛡️');

  // 아웃되어 다음 라운드에 참가하지 않으면 내 결과는 보이지 않는다
  await game.next(A, players);
  await game.charge(A, [A, C, D], players); // 정비기술센터·품질사업부가 '파'를 쓸 기를 모은다
  await game.round(A, [[A, '아'], [C, '파', D], [D, '파', C]], players);
  await expect(B.locator('#my-result')).toBeHidden();
  await expect(C.locator('#my-result-main')).toHaveText('⚡ 서로 상쇄돼 무사해요!');
  await expect(C.locator('#arena-lines .arrow-clash')).toHaveCount(1); // 상쇄는 선 하나
});

test('느리게 다시 보기: 내 화면에서만 카운트다운 없이 다시 재생, 진행·다른 사람에게 영향 없음', async ({ game }) => {
  const { host: A, players } = await game.lobby(2);
  const [, B] = players;
  await game.start(players);
  await game.round(A, [[A, '파', B], [B, '막']], players);
  await expect(B.locator('#btn-replay')).toBeVisible();
  await B.evaluate(() => {
    window.__vib = [];
    navigator.vibrate = (p) => window.__vib.push(p) > 0;
  });
  await B.click('#btn-replay');
  const seen = await B.evaluate(
    () =>
      new Promise((resolve) => {
        const phases = [];
        const t = setInterval(() => {
          if (phases[phases.length - 1] !== state.reveal.phase) phases.push(state.reveal.phase);
          if (state.reveal.phase === 'done') {
            clearInterval(t);
            resolve(phases);
          }
        }, 10);
      }),
  );
  expect(seen).toEqual(['skills', 'attacks', 'impact', 'outs', 'done']); // 카운트다운 없음
  expect(await B.evaluate(() => window.__vib)).toEqual([]); // 다시 볼 때는 진동 없음
  // 다른 사람 화면은 그대로이고, 호스트는 다시 보는 중에도 다음으로 넘어갈 수 있다
  expect(await A.evaluate(() => state.reveal.phase)).toBe('done');
  await B.click('#btn-replay');
  await expect(B.locator('#btn-replay')).toBeDisabled();
  await expect(B.locator('#my-result')).toBeVisible(); // 다시 보는 중에도 결과·요약은 남는다
  await A.click('#btn-next');
  await B.waitScreen('screen-round');
});

test('공개 연출: 카운트다운은 처음 길이(약 1.75초), 공격·명중 장면은 길게 (전체 약 5.2초)', async ({ game }) => {
  const { host: A, players } = await game.lobby(2, { base: REAL });
  const [, B] = players;
  await game.start(players);
  await A.choose('파', B);
  await B.choose('막');
  await A.click('#btn-reveal');
  const times = await B.evaluate(
    () =>
      new Promise((resolve) => {
        const at = {};
        const t0 = performance.now();
        const t = setInterval(() => {
          const p = state.reveal.phase;
          if (p && !(p in at)) at[p] = performance.now() - t0;
          if (p === 'done') {
            clearInterval(t);
            resolve(at);
          }
        }, 10);
      }),
  );
  const len = (a, b) => times[b] - times[a];
  expect(len('count3', 'skills')).toBeGreaterThan(1550); // 카운트다운 3번이 처음처럼 약 1.75초
  expect(len('count3', 'skills')).toBeLessThan(2000);
  expect(len('attacks', 'impact')).toBeGreaterThan(700); // 날아가는 장면 0.7초 넘게
  expect(len('impact', 'outs')).toBeGreaterThan(800); // 명중 장면 0.8초 넘게
  expect(times.done).toBeLessThan(5600);
});
