// @ts-check
// 결과 공개 무대: 2~8명을 정다각형 꼭짓점에 배치. 카드가 겹치지 않고, 무대 밖으로 나가지 않으며,
// 보는 사람이 맨 아래(관전자에게는 첫 번째 사람이 맨 위)에 온다. 인원별 스크린샷을 남긴다.
const path = require('node:path');
const fs = require('node:fs');
const { test, expect, NAMES } = require('./helpers');

const SHOT_DIR = path.join(__dirname, '..', '..', 'screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

/** 무대 카드 위치를 읽고 겹침·넘침을 검사한다. */
async function checkArena(page, label) {
  const r = await page.evaluate(() => {
    const arena = document.getElementById('arena').getBoundingClientRect();
    const cards = [...document.querySelectorAll('#arena-cards .arena-card')].map((c) => {
      const b = c.getBoundingClientRect();
      return { id: c.dataset.player, me: c.classList.contains('is-me'), x: b.x, y: b.y, w: b.width, h: b.height };
    });
    return { arena: { x: arena.x, y: arena.y, w: arena.width, h: arena.height }, cards, overflow: document.documentElement.scrollWidth - window.innerWidth };
  });
  expect(r.overflow, `${label}: 가로 스크롤`).toBeLessThanOrEqual(0);
  for (const [i, a] of r.cards.entries()) {
    expect(a.x, `${label}: 카드가 무대 왼쪽 밖`).toBeGreaterThanOrEqual(r.arena.x);
    expect(a.x + a.w, `${label}: 카드가 무대 오른쪽 밖`).toBeLessThanOrEqual(r.arena.x + r.arena.w + 0.5);
    expect(a.y + a.h, `${label}: 카드가 무대 아래 밖`).toBeLessThanOrEqual(r.arena.y + r.arena.h + 0.5);
    for (const b of r.cards.slice(i + 1)) {
      const overlap = a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1;
      expect(overlap, `${label}: 카드 겹침`).toBe(false);
    }
  }
  return r;
}

// 인원별 공격 상황 (기를 1번 모은 뒤). [쏘는 사람 번호, 기술, 대상 번호]
const SCENES = {
  2: [[0, '파', 1], [1, '막']],
  3: [[0, '파', 1], [1, '파', 2], [2, '순']],
  4: [[0, '파', 2], [1, '파', 3], [2, '막'], [3, '파', 1]],
  5: [[0, '파', 2], [1, '파', 4], [2, '막'], [3, '순'], [4, '파', 0]],
  6: [[0, '파', 3], [1, '파', 2], [2, '파', 1], [3, '막'], [4, '파', 5], [5, '아']],
  7: [[0, '파', 3], [1, '파', 5], [2, '막'], [3, '파', 0], [4, '순'], [5, '아'], [6, '파', 2]],
  8: [[0, '파', 4], [1, '막'], [2, '파', 6], [3, '순'], [4, '파', 0], [5, '파', 1], [6, '아'], [7, '파', 3]],
};

for (const n of [2, 3, 4, 5, 6, 7, 8]) {
  test(`${n}명: 정다각형 배치, 겹침 없음, 보는 사람이 맨 아래`, async ({ game }) => {
    test.setTimeout(120_000);
    const { host: A, players, code } = await game.lobby(n);
    await game.start(players);
    await game.charge(A, players, players);
    // 관전자: 게임 중에 들어와 이번 라운드에 참가하지 않는 사람
    // (8명이면 방이 가득 차 들어올 수 없으므로 관전자 화면은 생략)
    const S = n < 8 ? await game.player(NAMES[8]) : null;
    if (S) await S.join(code, NAMES[8], 15);
    await game.round(A, SCENES[n].map(([i, skill, t]) => [players[i], skill, t === undefined ? undefined : players[t]]), players);
    if (S) await S.waitSummary();

    const B = players[1];
    for (const width of [360, 412]) {
      for (const [page, who] of [[B, 'player'], [S, 'spectator']]) {
        if (who === 'spectator' && (width === 360 || !S)) continue;
        await page.setViewportSize({ width, height: 900 });
        await page.waitForTimeout(200);
        const r = await checkArena(page, `${n}명 ${who} @${width}`);
        const top = r.cards.reduce((m, c) => (c.y < m.y ? c : m));
        const bottom = r.cards.reduce((m, c) => (c.y > m.y ? c : m));
        // 반 칸 돌린 배치(맨 아래가 두 자리)면 그중 하나
        if (who === 'player') expect(r.cards.find((c) => c.me).y, '보는 사람이 맨 아래').toBeGreaterThanOrEqual(bottom.y - 1);
        if (who === 'spectator' && n !== 2 && n % 2) expect(top.id).toBe(A.pid);
        await page.locator('#arena').screenshot({ path: path.join(SHOT_DIR, `arena-${n}p-${who}-${width}.png`) });
      }
    }
    await B.setViewportSize({ width: 412, height: 915 });
    await B.screenshot({ path: path.join(SHOT_DIR, `arena-${n}p-full-412.png`), fullPage: true });
    await B.setViewportSize({ width: 1280, height: 900 });
    await B.waitForTimeout(200);
    await checkArena(B, `${n}명 @1280`);
    await B.locator('#arena').screenshot({ path: path.join(SHOT_DIR, `arena-${n}p-player-1280.png`) });
  });
}
