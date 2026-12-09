// @ts-check
// 호스트가 게임에 참가하지 않고 진행만 하기
const { test, expect } = require('./helpers');

test.describe('진행만 하는 호스트', () => {
  test('@smoke 방을 만든 사람은 캐릭터 없이 진행만 하고, 참가자 2명으로 게임이 끝까지 진행됨', async ({ game }) => {
    const host = await game.player('진행자');
    await host.goto(`${game.base}/`);
    await host.click('#btn-create');
    await host.waitForURL(/\/room\/[A-Z0-9]+$/);
    const code = host.url().split('/').pop();
    await host.waitScreen('screen-join');
    await expect(host.locator('#host-only-option')).toBeVisible();
    // 방을 만든 사람에게는 관전 대신 진행만 하기가 보인다
    await expect(host.locator('#role-spectator-option')).toBeHidden();
    // 진행자는 사업부·캐릭터를 고르지 않는다
    await host.check('#input-host-only');
    await expect(host.locator('#division-fieldset')).toBeHidden();
    await expect(host.locator('#avatar-fieldset')).toBeHidden();
    await host.click('#btn-join');
    // 처음 입장하면 룰 안내가 먼저 뜬다 (F-08).
    await host.locator('#app > .screen:not([hidden]):not(#screen-join)').waitFor();
    await host.closeRulesIfShown();
    await host.waitScreen('screen-lobby');
    // 목록에는 경기하는 사업부 대표만 나오고, 진행자는 나오지 않는다
    expect(await host.evaluate(() => state.room.players.find((p) => p.id === state.room.you).nickname)).toBe('진행자');
    await expect(host.locator('#lobby-players li')).toHaveCount(0);
    await expect(host.locator('#lobby-count')).toHaveText('참가자 0명 / 최대 8명');

    // 다른 사람에게는 진행만 하기가 보이지 않고, 억지로 보내도 거부된다.
    const A = await game.player('선강사업부');
    await A.goto(`${game.base}/room/${code}`);
    await A.waitScreen('screen-join');
    await expect(A.locator('#host-only-option')).toBeHidden();
    const rejected = await A.emitAck('room:join', { code, division: '선강사업부', avatarId: null, role: 'host' });
    expect(rejected.ok).toBe(false);
    const rejectedOld = await A.emitAck('room:join', { code, division: '선강사업부', avatarId: null, hostOnly: true });
    expect(rejectedOld.ok).toBe(false);
    await A.joinForm('선강사업부', 0);
    await expect(host.locator('#btn-start')).toBeDisabled(); // 참가자 1명
    const B = await game.player('압연사업부');
    await B.join(code, '압연사업부', 1);
    await expect(host.locator('#lobby-count')).toHaveText('참가자 2명 / 최대 8명');
    await expect(host.locator('#btn-start')).toBeEnabled();

    const everyone = [host, A, B];
    await expect(host.locator('#lobby-players li')).toHaveCount(2);
    await expect(host.locator('#lobby-players')).not.toContainText('진행자');
    await game.start(everyone);
    await expect(host.locator('#host-only-notice')).toBeVisible();
    // 진행자 화면의 상태창에도 경기 중인 두 사업부만
    await expect(host.locator('#status-list .status-item')).toHaveCount(2);
    // 진행자는 채팅하지 않는다
    await expect(host.locator('#btn-chat')).toBeHidden();
    await expect(host.locator('#chat-bar')).toBeHidden();
    expect((await host.emitAck('chat:send', { text: '👍' })).ok).toBe(false);
    await expect(host.locator('#choice-area')).toBeHidden();
    await expect(host.locator('.my-ki')).toBeHidden();
    await expect(host.locator('#btn-reveal')).toBeDisabled();
    // 진행자는 공격 대상에 없다
    await A.click('.skill-btn[data-skill="파"]');
    await expect(A.locator('.target-btn')).toHaveCount(1);

    await game.round(host, [[A, '파', B], [B, '아']], everyone);
    const r = await host.evaluate(() => state.room.lastResult);
    expect(r.actions.map((a) => a.playerId)).not.toContain(host.pid);
    await game.next(host, everyone, 'screen-end');
    await expect(host.locator('#end-winner')).toContainText('선강사업부 승리!');
    await expect(host.locator('#ranking-list li')).toHaveCount(2);
    await expect(host.locator('#btn-new-game')).toBeEnabled();
  });
});
