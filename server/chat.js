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
  '🙅 쏘지 마세요!',
  '⏰ 빨리빨리!',
  '🎯 나이스 샷!',
  '😂 ㅋㅋㅋㅋ',
  '😱 헉!',
  '🤝 굿 게임!',
]);
// 이모지 하나로 보내는 반응 (말풍선이 크게, 짧게 뜬다)
const REACTIONS = Object.freeze(['👍', '😂', '😱', '😡', '👏']);
// 화면에 보여 주는 목록과 상관없이, 서버는 세 목록 중 하나에 있는 말이면 받는다.
// 내 사업부 응원: "📣 <사업부 풀네임> 화이팅!" (빠른 말 줄 두 번째). 보낸 사람 자기 사업부만 된다.
const { DIVISIONS } = require('./rooms');
const cheerText = (division) => `📣 ${division} 화이팅!`;
const CHEERS = new Set(DIVISIONS.map(cheerText));
const ALLOWED = new Set([...QUICK_CHATS, ...SPECTATOR_CHATS, ...REACTIONS]);
// 버튼만 누르면 되니 도배가 쉬워 제한을 좁게 둔다: 3초에 2개까지.
const RATE_WINDOW_MS = 3000; // 이 시간 동안
const RATE_MAX = 2; // 최대 이만큼 보낼 수 있다

// 빠른 말 목록에 있는 문구면 그 문구, 아니면 null.
function parseQuickChat(text) {
  if (typeof text !== 'string' || text.length > 40) return null;
  const normalized = text.normalize('NFC').trim();
  return ALLOWED.has(normalized) || CHEERS.has(normalized) ? normalized : null;
}

// 채팅은 관전자와 게임에서 아웃된 사람만 할 수 있다. 살아서 겨루는 참가자와 진행자는 보낼 수 없다.
// 이번 라운드에 아웃된 사람은 결과 공개 연출(revealMs)이 끝난 뒤부터 보낼 수 있다 (말풍선이 결과를 미리 알리지 않게).
function canChat(room, player, { now = Date.now(), revealMs = 0 } = {}) {
  if (!player || player.left) return false;
  if (player.spectator) return true;
  if (!player.playing || !player.inGame || player.alive) return false;
  if (room.status === 'revealing' && player.eliminatedRound === room.round && now - room.revealedAt < revealMs) return false;
  return room.status === 'choosing' || room.status === 'revealing' || room.status === 'finished';
}

// 말풍선을 띄울 캐릭터: 아웃된 사람은 자기(쓰러진) 캐릭터, 관전자는 같은 사업부 대표 참가자의 캐릭터.
// 같은 사업부 참가자가 없으면 null (말풍선이 이름을 달고 위쪽에 뜬다).
function anchorFor(room, player) {
  if (!player.spectator) return player.id;
  const rep = room.players.find((p) => p.playing && !p.left && p.division && p.division === player.division);
  return rep ? rep.id : null;
}

// 보낼 수 있으면 { message }, 아니면 { error }.
// player.chatTimes, room.chatTimes, room.spectatorChatTimes는 서버만 보관한다 (publicState는 허용 목록 필드만 내보낸다).
const SPECTATOR_ROOM_MAX = 6; // 관전자 전체가 RATE_WINDOW_MS 안에 보낼 수 있는 메시지 수
const ROOM_MAX = 8; // 방 전체가 RATE_WINDOW_MS 안에 보낼 수 있는 메시지 수 (부하·화면 덮임 방지)

function addMessage(room, player, rawText, now = Date.now(), { revealMs = 0 } = {}) {
  if (!player || player.left) return { error: '방에 참가해 있지 않습니다.' };
  if (!canChat(room, player, { now, revealMs })) return { error: '채팅은 관전자와 아웃된 참가자만 할 수 있어요.' };
  const text = parseQuickChat(rawText);
  if (!text) return { error: '정해진 빠른 말만 보낼 수 있어요.' };
  if (CHEERS.has(text) && text !== cheerText(player.division)) return { error: '내 사업부만 응원할 수 있어요.' };
  const recent = (player.chatTimes || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (recent.length >= RATE_MAX) return { error: '메시지를 너무 빨리 보내고 있어요. 잠시 뒤에 보내 주세요.' };
  // 방 전체가 3초에 보낼 수 있는 수를 제한한다. 몰리면 서버·폰 부하가 커지고 말풍선이 화면을 덮는다.
  const roomRecent = (room.chatTimes || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (roomRecent.length >= ROOM_MAX) return { error: '채팅이 몰리고 있어요. 잠시 뒤에 보내 주세요.' };
  // 관전자는 최대 50명이라, 관전석 전체가 보낼 수 있는 수는 더 좁게 둔다 (아웃된 참가자 몫을 남긴다).
  let crowd = null;
  if (player.spectator) {
    crowd = (room.spectatorChatTimes || []).filter((t) => now - t < RATE_WINDOW_MS);
    if (crowd.length >= SPECTATOR_ROOM_MAX) return { error: '관전석 채팅이 많아요. 잠시 뒤에 보내 주세요.' };
    room.spectatorChatTimes = [...crowd, now];
  }
  room.chatTimes = [...roomRecent, now];
  player.chatTimes = [...recent, now];

  room.chatSeq = (room.chatSeq || 0) + 1;
  const message = {
    id: room.chatSeq,
    playerId: player.id,
    anchorId: anchorFor(room, player), // 말풍선을 띄울 캐릭터 (공개 ID)
    nickname: player.nickname, // 말풍선에 붙이는 보낸 사람 이름
    text,
  };
  return { message };
}

module.exports = { QUICK_CHATS, SPECTATOR_CHATS, REACTIONS, RATE_MAX, RATE_WINDOW_MS, SPECTATOR_ROOM_MAX, ROOM_MAX, cheerText, parseQuickChat, canChat, anchorFor, addMessage };
