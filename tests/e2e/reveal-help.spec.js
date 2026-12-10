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
  await expect(A.locator('#my-result-main')).toHaveText('🎯 압연사업부님을 맞혔어요!');
  // 아무도 날 노리지 않았으면 내 공격이 어떻게 됐는지가 제목
  await expect(C.locator('#my-result-main')).toHaveText("🛡️ 내 '파'를 품질사업부님이 막았어요");
  await expect(D.locator('#my-result-main')).toHaveText('🛡️ 공격을 막아 살아남았어요!');
  await expect(D.locator('#my-result-details')).toContainText("정비기술센터님의 '파'를 막았어요");

  // 맞은 카드에 누가 무엇으로 쐈는지, 화살표는 공격 수만큼 결과 아이콘과 함께
  await expect(B.locator(`#arena-cards [data-player="${B.pid}"] .impact-from`)).toHaveText('← 선강의 파');
  await expect(B.locator('#arena-lines .arrow')).toHaveCount(2);
  await expect(B.locator('#arena-lines .arrow-hit .arrow-icon')).toHaveText('🎯');
  await expect(B.locator('#arena-lines .arrow-blocked .arrow-icon')).toHaveText('🛡️');
  await expect(B.locator('#arena-lines .arrow-blocked')).toHaveClass(/arrow-failed/); // 실패한 공격은 점선
  await expect(B.locator('#arena-lines .arrow-hit')).not.toHaveClass(/arrow-failed/);

  // 아웃되어 다음 라운드에 참가하지 않으면 내 결과는 보이지 않는다
  await game.next(A, players);
  await game.charge(A, [A, C, D], players); // 정비기술센터·품질사업부가 '파'를 쓸 기를 모은다
  await game.round(A, [[A, '아'], [C, '파', D], [D, '파', C]], players);
  await expect(B.locator('#my-result')).toBeHidden();
  await expect(C.locator('#my-result-main')).toHaveText('⚡ 서로 상쇄돼 무사해요!');
  await expect(C.locator('#arena-lines .arrow-clash')).toHaveCount(1); // 상쇄는 선 하나
});

test("내 결과: '에'를 '순'으로 피하면 공격한 쪽은 '피했어요', 피한 쪽은 '피해 살아남았어요', 화살표에 💨", async ({ game }) => {
  const { host: A, players } = await game.lobby(3);
  const [, B, C] = players;
  await game.start(players);
  await game.charge(A, players, players, 2);
  await game.round(A, [[A, '에', B], [B, '순'], [C, '아']], players);
  await expect(A.locator('#my-result-main')).toHaveText("💨 내 '에'를 압연사업부님이 피했어요");
  await expect(B.locator('#my-result-main')).toHaveText('💨 공격을 피해 살아남았어요!');
  await expect(B.locator('#my-result-details')).toContainText("선강사업부님의 '에'를 피했어요");
  await expect(C.locator('#my-result-main')).toHaveText('😌 아무도 나를 노리지 않았어요');
  for (const p of players) {
    await expect(p.locator(`#arena-cards [data-player="${A.pid}"] .reveal-target`)).toHaveText('→ 압연');
    await expect(p.locator(`#arena-cards [data-player="${B.pid}"] .impact-from`)).toHaveText('← 선강의 에');
    await expect(p.locator('#arena-lines .arrow-dodged .arrow-icon')).toHaveText('💨');
  }
});

test('결과 화면: 시간이 지나도 넘어가지 않고 진행자가 넘길 때까지 떠 있음, 다시 보기·요약 상자 없음', async ({ game }) => {
  const { host: A, players } = await game.lobby(2);
  const [, B] = players;
  await game.start(players);
  await game.round(A, [[A, '파', B], [B, '막']], players);
  await expect(B.locator('#btn-replay')).toHaveCount(0);
  // 라운드 요약은 화면 낭독기용으로만 남고 화면에는 상자가 없다
  await expect(B.locator('#reveal-summary')).toHaveClass(/sr-only/);
  await expect(B.locator('#reveal-summary')).not.toHaveClass(/card/);
  await expect(B.locator('#reveal-caption')).toHaveText('아무도 아웃되지 않았습니다.');
  // 연출(1.2초)이 끝나고 한참 지나도 결과 화면 그대로
  await B.waitForTimeout(4000);
  for (const p of players) {
    expect(await p.evaluate(() => [state.room.status, state.currentScreen])).toEqual(['revealing', 'screen-reveal']);
  }
  await expect(B.locator('#my-result')).toBeVisible();
  await expect(B.locator('#next-wait')).toBeVisible();
  await expect(A.locator('#btn-next')).toBeVisible();
  // 진행자(호스트)만 넘길 수 있다
  expect((await B.emitAck('round:next')).ok).toBe(false);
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

test("공격 연출: 나를 겨눈 '에'에 먹힌 '파'는 상대까지 못 가고 가운데서 사라짐, '에'는 끝까지", async ({ game }) => {
  const { host: A, players } = await game.lobby(2);
  const [, B] = players;
  await game.start(players);
  await game.charge(A, players, players, 2); // 모두 기 3
  await A.choose('파', B);
  await B.choose('에', A);
  const watch = B.evaluate(
    () =>
      new Promise((resolve) => {
        const t = setInterval(() => {
          if (state.reveal.phase !== 'attacks') return;
          const dots = [...document.querySelectorAll('#arena-fx .projectile')];
          if (dots.length < 2) return;
          clearInterval(t);
          resolve(
            dots.map((d) => {
              const frames = d.getAnimations()[0].effect.getKeyframes();
              return { skill: d.dataset.skill, last: frames[frames.length - 1].transform, opacity: frames[frames.length - 1].opacity };
            }),
          );
        }, 10);
      }),
  );
  await A.click('#btn-reveal');
  const dots = await watch;
  const center = (id) =>
    B.evaluate((pid) => {
      const box = document.querySelector(`#arena-cards [data-player="${pid}"] .avatar`).getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }, id);
  const [a, b] = [await center(A.pid), await center(B.pid)];
  const move = (tr) => tr.match(/translate\(([-\d.e]+)px, ([-\d.e]+)px\)/).slice(1).map(Number);
  const pa = dots.find((d) => d.skill === '파');
  const e = dots.find((d) => d.skill === '에');
  // 파: A→B 거리의 절반에서 멈추고 사라진다
  const [px, py] = move(pa.last);
  expect(Math.abs(px - (b.x - a.x) / 2)).toBeLessThan(3);
  expect(Math.abs(py - (b.y - a.y) / 2)).toBeLessThan(3);
  expect(Number(pa.opacity)).toBe(0);
  // 에: B→A 끝까지 간다
  const [ex, ey] = move(e.last);
  expect(Math.abs(ex - (a.x - b.x))).toBeLessThan(3);
  expect(Math.abs(ey - (a.y - b.y))).toBeLessThan(3);
  const r = await A.evaluate(() => state.room.lastResult);
  expect(r.attacks.find((x) => x.skill === '파').outcome).toBe('overpowered');

  // 결과 화살표: 성공한 '에'는 실선으로 대상까지(화살촉), 먹힌 '파'는 점선으로 가운데까지만(❌, 화살촉 없음)
  await B.waitForFunction(() => state.reveal.phase === 'done', null, { polling: 30 });
  const hit = B.locator('#arena-lines .arrow-hit');
  const eaten = B.locator('#arena-lines .arrow-overpowered');
  await expect(hit).not.toHaveClass(/arrow-failed/);
  await expect(hit.locator('.arrow-head')).toHaveCount(1);
  expect(await hit.locator('path').evaluate((n) => getComputedStyle(n).strokeDasharray)).toBe('none');
  await expect(eaten).toHaveClass(/arrow-failed/);
  await expect(eaten.locator('.arrow-icon')).toHaveText('❌');
  await expect(eaten.locator('.arrow-head')).toHaveCount(0);
  expect(await eaten.locator('path').evaluate((n) => getComputedStyle(n).strokeDasharray)).not.toBe('none');
  // 먹힌 '파'의 끝은 두 카드 사이 (대상 카드까지 가지 않음)
  const eatenLen = await eaten.locator('path').evaluate((n) => n.getTotalLength());
  const hitLen = await hit.locator('path').evaluate((n) => n.getTotalLength());
  expect(eatenLen).toBeLessThan(hitLen * 0.6);
});
