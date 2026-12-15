// @ts-check
// v3 운영자 관전: 노트북을 HDMI로 빔 프로젝터에 연결해 모두가 같이 본다.
// 관전 화면에서 라운드·결과 화면이 스크롤 없이 한 화면에 들어와야 한다.
const { test, expect } = require('./helpers');

for (const viewport of [{ width: 1366, height: 768 }, { width: 1024, height: 768 }, { width: 1920, height: 1080 }]) {
  test(`관전 넓은 화면(${viewport.width}×${viewport.height}): 8명 상태 칸과 대결창·결과 문구가 스크롤 없이 보이고, 빠른 말 줄은 닫혀 있음`, async ({ game }) => {
    test.setTimeout(120_000);
    const players = [];
    const first = await game.player('P0');
    const code = await first.createRoom(null, 0);
    players.push(first);
    for (let i = 1; i < 8; i++) {
      const p = await game.player(`P${i}`);
      await p.join(code, null, i);
      players.push(p);
    }

    const O = await game.player('관전', { context: { viewport, isMobile: false, hasTouch: false, deviceScaleFactor: 1 } });
    await O.goto(`${game.base}/room/${code}`);
    await O.waitScreen('screen-join');
    expect((await O.emitAck('room:join', { code, role: 'spectator' })).ok).toBe(true);
    await O.locator('#app > .screen:not([hidden]):not(#screen-join)').waitFor();
    await O.closeRulesIfShown();
    await O.waitScreen('screen-lobby');

    await first.click('#btn-start');
    await O.waitScreen('screen-round');
    const fitsStatus = () => O.evaluate(() => {
      const list = document.getElementById('status-list');
      return { overflow: list.scrollWidth - list.clientWidth, count: list.querySelectorAll('.status-item').length };
    });
    expect(await fitsStatus()).toEqual({ overflow: 0, count: 8 });
    // 관전자는 채팅할 수 있지만, 넓은 화면에서는 빠른 말 줄이 기본으로 닫혀 있다 (💬로 연다)
    await expect(O.locator('#btn-chat')).toBeVisible();
    await expect(O.locator('#chat-bar')).toBeHidden();

    await game.round(first, players.map((p, i) => [p, i % 2 ? '아' : '막']), [...players, O]);
    await O.waitForFunction(() => state.reveal.phase === 'done', null, { polling: 50 });
    const m = await O.evaluate(() => {
      const rect = (id) => document.getElementById(id).getBoundingClientRect();
      return {
        scrollY,
        arenaBottom: rect('arena').bottom,
        captionBottom: rect('reveal-caption').bottom,
        vh: innerHeight,
        sideScroll: document.documentElement.scrollWidth - innerWidth,
      };
    });
    expect(m.scrollY).toBe(0);
    expect(m.sideScroll).toBeLessThanOrEqual(0);
    expect(m.arenaBottom, '대결창이 화면 안에 들어옴').toBeLessThanOrEqual(m.vh);
    expect(m.captionBottom, '결과 문구가 화면 안에 보임').toBeLessThanOrEqual(m.vh);
    expect(await fitsStatus()).toEqual({ overflow: 0, count: 8 });
    await expect(O.locator('#chat-bar')).toBeHidden();
  });
}
