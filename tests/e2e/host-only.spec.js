// @ts-check
// v3(연습 게임)에는 진행만 하기(게임에 참가하지 않는 방장)가 없다. 먼저 들어온 참가자가 방장이 된다.
const { test, expect } = require('./helpers');

test.describe('진행만 하기 없음 (v3 연습 게임)', () => {
  test('@smoke 방에 처음 들어온 사람에게도 진행만 하기가 없고, 서버도 거부하며, 첫 참가자가 방장', async ({ game }) => {
    const first = await game.player('첫째');
    const code = await first.newRoom();
    await expect(first.locator('#host-only-option')).toHaveCount(0);
    await expect(first.locator('#input-host-only')).toHaveCount(0);
    await expect(first.locator('input[name="join-role"]')).toHaveCount(1);
    await expect(first.locator('#role-player')).toBeChecked();
    await expect(first.locator('#avatar-fieldset')).toBeVisible();
    for (const payload of [{ role: 'host' }, { hostOnly: true }]) {
      const res = await first.emitAck('room:join', { code, ...payload });
      expect(res.ok, JSON.stringify(payload)).toBe(false);
      expect(res.error).toContain('진행만 하기가 없어요');
    }
    await first.joinForm(null, 0);
    await first.waitScreen('screen-lobby');
    expect(await first.evaluate(() => state.room.isHost)).toBe(true);
    await expect(first.locator('#lobby-players li')).toHaveCount(1);
  });
});
