'use strict';

// 참가자 채팅 (캐릭터 옆 말풍선). 직접 입력은 없고, 정해진 빠른 말만 보낼 수 있다.
// 메시지를 검증만 하고 보관하지 않는다. 소켓·타이머는 다루지 않는다.

// 아래 세 목록은 public/app.js의 같은 이름 목록과 같아야 한다 (tests/game.test.js가 확인).
// 게임 중 플레이어가 쓰는 빠른 말
const QUICK_CHATS = Object.freeze([
  '🙅 쏘지 마세요!',
  '🛡️ 막을 거예요~',
  '🔆 기 모으는 중…',
  '🙏 살려 주세요',
  '💥 파 간다!',
  '🎯 나이스 샷!',
  '⏰ 빨리빨리!',
  '😂 ㅋㅋㅋㅋ',
  '😱 헉!',
  '🤝 굿 게임!',
]);
// 아웃됐거나 관전 중인 사람에게 보여 주는 빠른 말
const SPECTATOR_CHATS = Object.freeze([
  '👀 구경할게요',
  '📣 힘내세요!',
  '🍿 꿀잼이에요',
  '😭 다음 판엔 꼭!',
  '🎯 나이스 샷!',
  '😂 ㅋㅋㅋㅋ',
  '😱 헉!',
  '🤝 굿 게임!',
]);
// 이모지 하나로 보내는 반응 (말풍선이 크게, 짧게 뜬다)
const REACTIONS = Object.freeze(['👍', '😂', '😱', '😡', '👏']);
// 화면에 보여 주는 목록과 상관없이, 서버는 세 목록 중 하나에 있는 말이면 받는다.
const ALLOWED = new Set([...QUICK_CHATS, ...SPECTATOR_CHATS, ...REACTIONS]);
// 버튼만 누르면 되니 도배가 쉬워 제한을 좁게 둔다: 3초에 2개까지.
const RATE_WINDOW_MS = 3000; // 이 시간 동안
const RATE_MAX = 2; // 최대 이만큼 보낼 수 있다

// 빠른 말 목록에 있는 문구면 그 문구, 아니면 null.
function parseQuickChat(text) {
  if (typeof text !== 'string' || text.length > 40) return null;
  const normalized = text.normalize('NFC').trim();
  return ALLOWED.has(normalized) ? normalized : null;
}

// 보낼 수 있으면 { message }, 아니면 { error }.
// player.chatTimes는 서버만 보관한다 (publicState는 허용 목록 필드만 내보낸다).
const SPECTATOR_ROOM_MAX = 6; // 관전자 전체가 RATE_WINDOW_MS 안에 보낼 수 있는 메시지 수

function addMessage(room, player, rawText, now = Date.now()) {
  if (!player || player.left) return { error: '방에 참가해 있지 않습니다.' };
  const text = parseQuickChat(rawText);
  if (!text) return { error: '정해진 빠른 말만 보낼 수 있어요.' };
  const recent = (player.chatTimes || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) return { error: '메시지를 너무 빨리 보내고 있어요. 잠시 뒤에 보내 주세요.' };
  // 관전자는 최대 50명이라, 관전석 전체가 3초에 보낼 수 있는 수도 제한한다 (말풍선이 화면을 덮지 않게).
  if (player.spectator) {
    const crowd = (room.spectatorChatTimes || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (crowd.length >= SPECTATOR_ROOM_MAX) return { error: '관전석 채팅이 많아요. 잠시 뒤에 보내 주세요.' };
    room.spectatorChatTimes = [...crowd, now];
  }
  player.chatTimes = [...recent, now];

  room.chatSeq = (room.chatSeq || 0) + 1;
  const message = {
    id: room.chatSeq,
    playerId: player.id,
    nickname: player.nickname, // 캐릭터가 화면에 없을 때 말풍선에 이름을 붙인다
    text,
  };
  return { message };
}

module.exports = { QUICK_CHATS, SPECTATOR_CHATS, REACTIONS, RATE_MAX, RATE_WINDOW_MS, SPECTATOR_ROOM_MAX, parseQuickChat, addMessage };
