'use strict';

// 참가자 채팅 (캐릭터 옆 말풍선). 직접 입력은 없고, 정해진 빠른 말만 보낼 수 있다.
// 메시지를 검증만 하고 보관하지 않는다. 소켓·타이머는 다루지 않는다.

// 빠른 말 목록. public/app.js의 QUICK_CHATS와 같아야 한다 (tests/game.test.js가 확인).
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
const ALLOWED = new Set(QUICK_CHATS);
const RATE_WINDOW_MS = 5000; // 이 시간 동안
const RATE_MAX = 5; // 최대 이만큼 보낼 수 있다

// 빠른 말 목록에 있는 문구면 그 문구, 아니면 null.
function parseQuickChat(text) {
  if (typeof text !== 'string' || text.length > 40) return null;
  const normalized = text.normalize('NFC').trim();
  return ALLOWED.has(normalized) ? normalized : null;
}

// 보낼 수 있으면 { message }, 아니면 { error }.
// player.chatTimes는 서버만 보관한다 (publicState는 허용 목록 필드만 내보낸다).
function addMessage(room, player, rawText, now = Date.now()) {
  if (!player || player.left) return { error: '방에 참가해 있지 않습니다.' };
  const text = parseQuickChat(rawText);
  if (!text) return { error: '정해진 빠른 말만 보낼 수 있어요.' };
  const recent = (player.chatTimes || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) return { error: '메시지를 너무 빨리 보내고 있어요. 잠시 뒤에 보내 주세요.' };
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

module.exports = { QUICK_CHATS, RATE_MAX, RATE_WINDOW_MS, parseQuickChat, addMessage };
