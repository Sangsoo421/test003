'use strict';

// 진행봇: 라운드 제한 시간 동안 아직 고르지 않은 사람을 재촉하는 말풍선을 만든다.
// 소켓·타이머는 다루지 않는다 (index.js가 1초마다 nudge()를 부른다).
// 제한 시간이 지나도 강제로 진행하지는 않는다. 진행은 언제나 호스트가 한다.

const BOT_ID = 'bot';
const BOT_NAME = '🤖 진행봇';
const MAX_NUDGES = 6;
const LATE_TEXTS = [
  (names) => `😴 ${names}님… 모두 기다리고 있어요!`,
  (names) => `📣 ${names}님! 결정 버튼을 눌러 주세요`,
  (names) => `🐢 ${names}님, 조금만 서둘러 주세요~`,
];

// step번째 재촉을 보낼 시각 (라운드 시작부터 ms). 제한 시간 60초면 30·50·60·80·100·120초.
function nudgeAt(step, roundMs) {
  if (step === 0) return roundMs * 0.5;
  if (step === 1) return roundMs * (5 / 6);
  if (step === 2) return roundMs;
  return roundMs * (1 + (step - 2) / 3);
}

function nameList(players) {
  const names = players.slice(0, 2).map((p) => p.nickname).join(', ');
  return players.length > 2 ? `${names} 외 ${players.length - 2}명` : names;
}

function nudgeText(step, names, secondsLeft) {
  if (step === 0) return `⏰ ${secondsLeft}초 남았어요! ${names}님, 기술을 골라 주세요`;
  if (step === 1) return `🔥 ${secondsLeft}초 남았어요! ${names}님 서둘러요!`;
  if (step === 2) return `⌛ 시간 끝! ${names}님 빨리 눌러 주세요 🙏`;
  return LATE_TEXTS[(step - 3) % LATE_TEXTS.length](names);
}

// 보낼 재촉이 있으면 채팅 메시지를, 없으면 null을 돌려준다. 같은 재촉은 한 번만 보낸다.
// room.nudgeStep은 이번 라운드에 다음으로 보낼 재촉 번호다 (라운드가 시작될 때 game.js가 0으로 되돌린다).
function nudge(room, now, roundMs) {
  if (room.status !== 'choosing' || typeof room.roundStartedAt !== 'number') return null;
  const elapsed = now - room.roundStartedAt;
  let step = room.nudgeStep || 0;
  if (step >= MAX_NUDGES || elapsed < nudgeAt(step, roundMs)) return null;
  // 여러 단계를 한꺼번에 지났으면(서버가 바빴던 경우) 가장 늦은 단계 하나만 보낸다.
  while (step + 1 < MAX_NUDGES && elapsed >= nudgeAt(step + 1, roundMs)) step += 1;
  room.nudgeStep = step + 1;

  const waiting = room.players.filter((p) => p.inGame && p.alive && !p.submitted);
  if (!waiting.length) return null;
  const secondsLeft = Math.max(0, Math.round((roundMs - elapsed) / 1000));
  room.chatSeq = (room.chatSeq || 0) + 1;
  return {
    id: room.chatSeq,
    playerId: BOT_ID,
    nickname: BOT_NAME,
    bot: true,
    // 재촉받는 사람의 공개 ID. 그 사람의 휴대폰만 짧게 진동한다. (선택 여부는 원래 공개 정보다.)
    targets: waiting.map((p) => p.id),
    text: nudgeText(step, nameList(waiting), secondsLeft),
  };
}

module.exports = { BOT_ID, BOT_NAME, MAX_NUDGES, nudgeAt, nudge };
