'use strict';

// 방·플레이어 상태 관리. 데이터 모델은 PRD §6을 따른다.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 헷갈리는 글자(0/O, 1/I/L)를 뺀 방 코드 문자 집합
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const NICKNAME_MAX = 10;
const AVATAR_COUNT = 20;
const MAX_PLAYERS = 8;
const MAX_SPECTATORS = 5; // v3(연습 게임): 운영자용 숨은 관전 모드로만 들어온다. 참가자는 최대 8명.

// 이름 대신 고르는 사업부. 참가자는 사업부 하나에 한 명, 관전자는 같은 사업부를 여럿이 고를 수 있다.
// public/app.js에도 같은 목록이 있다 (단위 테스트가 같은지 확인).
const DIVISIONS = Object.freeze([
  '선강사업부',
  '압연사업부',
  '정비기술센터',
  '품질사업부',
  '인천공장',
  '포항공장',
  '노무지원총괄',
  '본부직속(실)',
]);
const ROLES = Object.freeze(['player', 'spectator', 'host']);

const rooms = new Map();

function generateCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < CODE_LENGTH; i++) {
      code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    }
  } while (rooms.has(code));
  return code;
}

function normalizeCode(code) {
  return typeof code === 'string' ? code.trim().toUpperCase() : '';
}

// v3(연습 게임): 사업부를 고르지 않고 캐릭터 이름이 참가자 이름이 된다.
// 캐릭터 이름은 브라우저와 같은 public/avatar-data.js에서 읽는다 (scripts/generate-avatars.js가 만든 파일).
const AVATAR_NAMES = Object.freeze(
  Object.fromEntries(
    vm
      .runInNewContext(`${fs.readFileSync(path.join(__dirname, '..', 'public', 'avatar-data.js'), 'utf8')};AVATARS`)
      .map((a) => [a.id, a.name]),
  ),
);

function avatarName(avatarId) {
  return typeof avatarId === 'string' && Object.prototype.hasOwnProperty.call(AVATAR_NAMES, avatarId) ? AVATAR_NAMES[avatarId] : null;
}

function avatarIds() {
  return Array.from({ length: AVATAR_COUNT }, (_, i) => `char-${String(i + 1).padStart(2, '0')}`);
}

// 보이지 않는 글자: 제어 문자, 서식 문자(너비 없는 공백·방향 제어 등, 이모지를 잇는 ZWJ는 남김),
// 그리고 서식 문자는 아니지만 빈칸으로 보이는 한글 채움 문자·점자 빈칸.
const INVISIBLE_RE = /[\p{Cc}\p{Zl}\p{Zp}]|(?!‍)\p{Cf}|[ᅟᅠㅤﾠ⠀]/gu;

// 보이지 않는 글자를 지우고 공백을 하나로 모은 뒤 앞뒤 공백을 지운다. 글자 수는 이모지도 1자로 센다.
// 보이는 글자 없이 ZWJ만 남으면 빈 값으로 본다.
function normalizeNickname(nickname) {
  if (typeof nickname !== 'string' || nickname.length > 200) return '';
  const name = nickname.normalize('NFC').replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
  return name.replace(/‍/g, '').trim() ? name : '';
}

function nicknameKey(nickname) {
  return normalizeNickname(nickname).toLowerCase();
}

// 플레이어 식별은 두 가지로 나눈다 (F-15).
// - secret: 브라우저가 localStorage에 보관하고 접속할 때만 보내는 비밀 값. 서버 밖으로 절대 내보내지 않는다.
// - id: 서버가 만든 공개 ID. 다른 참가자에게 보내고 공격 대상 지정 등에 쓴다. 이것만으로는 접속할 수 없다.
function newPublicId() {
  return `p${crypto.randomBytes(8).toString('hex')}`;
}

// v3(연습 게임): 사업부마다 미리 정해 둔 연습방. 시작 화면에서 사업부를 누르면 그 방으로 들어간다.
// 방은 처음 누가 들어올 때 만들어지고(비면 다른 방처럼 정리됨), 먼저 입장한 사람이 호스트가 된다.
// 코드는 헷갈리는 글자(0 O 1 I L) 없이 고정한다.
const PRACTICE_CODES = Object.freeze(['PRACTA', 'PRACTB', 'PRACTC', 'PRACTD', 'PRACTE', 'PRACTF', 'PRACTG', 'PRACTH']);

function practiceDivision(code) {
  const i = PRACTICE_CODES.indexOf(normalizeCode(code));
  return i === -1 ? null : DIVISIONS[i];
}

// 연습방이면 (없을 때 만들어서) 돌려준다. 다른 코드는 기존 방만.
function openRoom(code) {
  const room = getRoom(code);
  if (room) return room;
  const division = practiceDivision(code);
  return division ? createRoom(null, { code: normalizeCode(code), division }) : null;
}

// 시작 화면의 연습방 목록: 사업부, 코드, 참가 인원(나가지 않은 참가자), 상태
function practiceRooms() {
  return PRACTICE_CODES.map((code, i) => {
    const room = getRoom(code);
    const players = room ? playingPlayers(room).filter((p) => !p.left).length : 0;
    return { code, division: DIVISIONS[i], players, status: room && players ? room.status : 'empty' };
  });
}

function createRoom(creatorSecret, { code = generateCode(), division = null } = {}) {
  const room = {
    code,
    division, // 연습방의 사업부 (일반 방은 null)
    hostId: null, // 호스트의 공개 ID. 방을 만든 사람이 입장하면 정해진다.
    creatorSecret, // 방을 만든 사람의 비밀 값 (입장 전 호스트 판별용, 밖으로 보내지 않음)
    status: 'lobby', // "lobby" | "choosing" | "revealing" | "finished"
    round: 0,
    players: [], // 입장 순서대로. F-29 호스트 승계에 쓴다.
    history: [],
    lastResult: null,
    ranking: null,
    revealedAt: null,
    roundStartedAt: null, // 이번 라운드 선택 시간이 시작된 때 (제한 시간 표시·진행봇)
    nudgeStep: 0,
    chatSeq: 0, // 채팅 메시지 번호 (server/chat.js)
  };
  rooms.set(room.code, room);
  return room;
}

function getRoom(code) {
  return rooms.get(normalizeCode(code)) || null;
}

function allRooms() {
  return [...rooms.values()];
}

function count() {
  return rooms.size;
}

function deleteRoom(code) {
  rooms.delete(code);
}

function findPlayer(room, playerId) {
  return room.players.find((p) => p.id === playerId) || null;
}

function findPlayerBySecret(room, secret) {
  if (typeof secret !== 'string' || !secret) return null;
  return room.players.find((p) => p.secret === secret) || null;
}

function takenAvatars(room) {
  return room.players.filter((p) => p.avatarId).map((p) => p.avatarId);
}

// 게임에 참가하는 사람 (진행만 하는 호스트는 빼고 센다)
function playingPlayers(room) {
  return room.players.filter((p) => p.playing);
}

function isFull(room) {
  return playingPlayers(room).length >= MAX_PLAYERS;
}

function spectators(room) {
  return room.players.filter((p) => p.spectator);
}

function spectatorsFull(room) {
  return spectators(room).length >= MAX_SPECTATORS;
}

// 참가자가 이미 고른 사업부 (관전자·방장 것은 세지 않는다)
function takenDivisions(room) {
  return playingPlayers(room).map((p) => p.division).filter(Boolean);
}

function parseDivision(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  const name = value.normalize('NFC').trim();
  return DIVISIONS.includes(name) ? name : null;
}

// 입장: 닉네임 대신 사업부를 고른다. 이름은 서버가 정한다.
// - player: 사업부 이름 그대로 (사업부마다 한 명)
// - host: 진행만 하는 방장 "○○ 방장"
// - spectator: 운영자 관전 (시작 화면의 氣 구슬을 5번 눌러 켠다). 캐릭터 없이 "관전N"
const HOST_NAME = '진행자';

function joinRoom(room, { secret, avatarId, role = 'player', id }) {
  if (!ROLES.includes(role)) return { error: '입장 방법을 골라 주세요.' };
  const extra = id ? { id } : {};
  // v3(연습 게임)에는 진행만 하기가 없다. 모두 캐릭터를 골라 참가하고, 먼저 들어온 참가자가 방장이 된다.
  if (role === 'host') return { error: '연습 게임에는 진행만 하기가 없어요. 캐릭터를 골라 참가해 주세요.' };
  if (role === 'player') {
    // v3(연습 게임): 사업부 대신 고른 캐릭터의 이름이 참가자 이름이 된다.
    const name = avatarName(avatarId);
    if (!name) return { error: '캐릭터를 골라 주세요.' };
    if (isFull(room)) return { error: `참가자가 가득 찼습니다. (최대 ${MAX_PLAYERS}명)` };
    if (takenAvatars(room).includes(avatarId)) return { error: '다른 참가자가 먼저 고른 캐릭터입니다. 다른 캐릭터를 골라 주세요.' };
    return addPlayer(room, { secret, nickname: name, avatarId, playing: true, division: null, ...extra });
  }
  // v3(연습 게임): 관전은 운영자용. 방마다 최대 MAX_SPECTATORS명.
  if (spectatorsFull(room)) return { error: `관전자가 가득 찼습니다. (최대 ${MAX_SPECTATORS}명)` };
  const used = new Set(room.players.map((p) => nicknameKey(p.nickname)));
  let n = 1;
  while (used.has(nicknameKey(`관전${n}`))) n += 1;
  return addPlayer(room, { secret, nickname: `관전${n}`, playing: false, spectator: true, division: null, ...extra });
}

// F-03(닉네임), F-04(캐릭터), 최대 인원, F-05(게임 중 입장은 관전 대기)
// playing이 false면 게임에는 참가하지 않고 진행만 하는 호스트다. 캐릭터를 고르지 않고 인원에도 세지 않는다.
function addPlayer(room, { secret, nickname, avatarId, playing = true, spectator = false, division = null, id = newPublicId() }) {
  const name = normalizeNickname(nickname);
  const length = [...name].length;
  // 관전자 이름("본부직속(실) 관전12")은 서버가 만들어 10자를 넘을 수 있다.
  if (length < 1 || length > (spectator || !playing ? NICKNAME_MAX + 10 : NICKNAME_MAX)) {
    return { error: `닉네임은 1~${NICKNAME_MAX}자로 입력해 주세요.` };
  }
  if (playing && isFull(room)) {
    return { error: `방이 가득 찼습니다. (최대 ${MAX_PLAYERS}명)` };
  }
  if (room.players.some((p) => nicknameKey(p.nickname) === nicknameKey(name))) {
    return { error: '이미 이 방에서 쓰고 있는 닉네임입니다.' };
  }
  if (playing && !avatarIds().includes(avatarId)) {
    return { error: '캐릭터를 골라 주세요.' };
  }
  if (playing && takenAvatars(room).includes(avatarId)) {
    return { error: '다른 참가자가 먼저 고른 캐릭터입니다. 다른 캐릭터를 골라 주세요.' };
  }
  const player = {
    id,
    secret, // 비밀 값. publicState는 이 필드를 내보내지 않는다.
    nickname: name,
    avatarId: playing ? avatarId : null,
    playing: Boolean(playing), // false: 진행만 하는 호스트 또는 순수 관전자 (게임에 참가하지 않음)
    spectator: Boolean(spectator) && !playing, // 순수 관전자 (호스트가 될 수 없고 인원에 세지 않음)
    division, // 고른 사업부
    ki: 0,
    alive: true,
    connected: true,
    submitted: false,
    action: null, // { skill, targetId } — 공개 전에는 서버만 보관
    inGame: false, // 이번 게임 참가 여부. false면 대기실 또는 관전 대기
    eliminatedRound: null,
    left: false, // 끊긴 채 유예 시간이 지나 "나간 것"으로 처리됨
  };
  room.players.push(player);
  return { player };
}

function removePlayer(room, playerId) {
  room.players = room.players.filter((p) => p.id !== playerId);
}

// F-29: 가장 먼저 입장한 참가자(연결된 사람 우선)에게 호스트를 넘긴다.
// 진행만 하던 호스트가 나가도 게임에 참가하는 사람이 이어받는다.
function transferHost(room, leavingId) {
  const others = room.players.filter((p) => p.id !== leavingId && !p.left && p.playing);
  const next = others.find((p) => p.connected) || others[0];
  if (next) room.hostId = next.id;
  return next || null;
}

function teamBlockFor(room, me) {
  if (!me || !me.spectator || !me.division) return null;
  const rep = room.players.find((p) => p.playing && p.division === me.division);
  if (!rep || !rep.inGame) return null;
  return { playerId: rep.id, streak: rep.blockStreak || 0 };
}

// 받는 사람별로 걸러서 보내는 상태. 이번 라운드의 다른 사람 선택(action)은 절대 포함하지 않는다 (F-15).
// 본인의 선택만 myAction으로 돌려줘 재접속 때 복구한다 (F-06).
// viewerId는 받는 사람의 공개 ID. 플레이어 필드는 허용 목록으로만 복사해 secret·action이 섞여 나가지 않게 한다.
function publicState(room, viewerId, extra = {}) {
  const me = findPlayer(room, viewerId);
  const showResult = room.status === 'revealing' || room.status === 'finished';
  return {
    code: room.code,
    division: room.division || null, // 연습방의 사업부 (일반 방은 null)
    hostId: room.hostId,
    status: room.status,
    round: room.round,
    players: room.players.map((p) => ({
      id: p.id,
      nickname: p.nickname,
      avatarId: p.avatarId,
      playing: p.playing,
      spectator: p.spectator,
      division: p.division,
      ki: p.ki,
      alive: p.alive,
      connected: p.connected,
      submitted: p.submitted,
      inGame: p.inGame,
      eliminatedRound: p.eliminatedRound,
    })),
    myAction: me && room.status === 'choosing' && me.action ? { skill: me.action.skill, targetId: me.action.targetId } : null,
    // '막' 연속 사용 횟수는 본인에게만 보낸다 (다른 사람 것은 유추하게 둔다).
    myBlockStreak: me && me.inGame ? me.blockStreak || 0 : 0,
    // 순수 관전자는 자기가 고른 사업부 대표 참가자의 '막' 연속 횟수까지만 볼 수 있다 (다른 사업부 것은 보내지 않음).
    teamBlock: teamBlockFor(room, me),
    lastResult: showResult ? room.lastResult : null,
    ranking: room.status === 'finished' ? room.ranking : null,
    you: me ? me.id : null,
    isHost: Boolean(me) && room.hostId === me.id,
    ...extra,
  };
}

module.exports = {
  CODE_LENGTH,
  NICKNAME_MAX,
  MAX_PLAYERS,
  MAX_SPECTATORS,
  DIVISIONS,
  HOST_NAME,
  avatarIds,
  avatarName,
  AVATAR_NAMES,
  joinRoom,
  parseDivision,
  takenDivisions,
  spectators,
  spectatorsFull,
  normalizeNickname,
  createRoom,
  PRACTICE_CODES,
  practiceDivision,
  openRoom,
  practiceRooms,
  getRoom,
  count,
  allRooms,
  deleteRoom,
  findPlayer,
  findPlayerBySecret,
  takenAvatars,
  playingPlayers,
  isFull,
  addPlayer,
  removePlayer,
  transferHost,
  publicState,
};
