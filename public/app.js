'use strict';

const MAX_SPECTATORS = 5; // v3(연습 게임): 운영자 관전 모드로만 들어온다 (서버와 같은 값).
// 이름 대신 고르는 사업부. server/rooms.js에도 같은 목록이 있다 (단위 테스트가 같은지 확인).
const DIVISIONS = [
  '선강사업부',
  '압연사업부',
  '정비기술센터',
  '품질사업부',
  '인천공장',
  '포항공장',
  '노무지원총괄',
  '본부직속(실)',
];
// 게임 중 캐릭터 카드(상태창·공개 무대·대상 버튼)에는 두 글자로 줄여 보여 준다. 고를 때와 요약·순위는 전체 이름.
const DIVISION_SHORT = {
  '선강사업부': '선강',
  '압연사업부': '압연',
  '정비기술센터': '정비',
  '품질사업부': '품질',
  '인천공장': '인천',
  '포항공장': '포항',
  '노무지원총괄': '노무',
  '본부직속(실)': '직속',
};

// 글 안의 사업부 이름을 두 글자로 바꾼다 ("정비기술센터 관전1" → "정비 관전1", "← 정비기술센터의 파" → "← 정비의 파")
function shortName(text) {
  let out = String(text);
  for (const [full, short] of Object.entries(DIVISION_SHORT)) out = out.split(full).join(short);
  return out;
}

// 카드용 짧은 이름 요소. 전체 이름은 title로 남긴다.
function shortEl(tag, text, className) {
  const node = el(tag, shortName(text), className);
  if (text && shortName(text) !== text) node.title = text;
  return node;
}
const MIN_PLAYERS = 2;
const STORAGE_PLAYER_ID = 'dbg.playerId';
const STORAGE_RULES_SEEN = 'dbg.rulesSeen';

// 서버 server/judge.js의 SKILLS와 같은 값 (화면 표시용. 판정과 검증은 서버가 한다)
const SKILLS = [
  { name: '아', icon: '🔆', cost: 0, attack: false, effect: '기 +1 모으기' },
  { name: '막', icon: '🛡️', cost: 0, attack: false, effect: '파 방어하기' },
  { name: '파', icon: '💥', cost: 1, attack: true, effect: '공격하기' },
  { name: '에', icon: '🔥', cost: 3, attack: true, effect: '강력한 공격하기' },
  { name: '순', icon: '💨', cost: 1, attack: false, effect: '공격(에·파) 피하기' },
  { name: '원', icon: '🌕', cost: 5, attack: false, ultimate: true, effect: '나 빼고 전원 아웃' },
];
const ULTIMATE = '원';
const SKILL_BY_NAME = Object.fromEntries(SKILLS.map((s) => [s.name, s]));
// '막' 연속 사용 한도 (server/judge.js의 MAX_BLOCK_STREAK와 같게)
const MAX_BLOCK_STREAK = 2;

const OUTCOME_TEXT = {
  hit: '명중! 아웃',
  blocked: '막힘',
  dodged: '피함',
  clash: '상쇄',
  overpowered: "'에'에 밀림",
  absorbed: '원기옥에 흡수',
};

// 결과 공개 때 대상 카드에 붙는 표시. 색과 함께 아이콘·글자로 구분한다.
const IMPACT_LABEL = {
  hit: '💥 명중',
  blocked: '🛡️ 막음',
  dodged: '💨 피함',
  clash: '⚡ 상쇄',
  overpowered: '🔥 파를 이김',
  absorbed: '🌕 흡수',
};

const AVATAR_BY_ID = Object.fromEntries(AVATARS.map((a) => [a.id, a]));

const STATUS_SCREEN = {
  lobby: 'screen-lobby',
  choosing: 'screen-round',
  revealing: 'screen-reveal',
  finished: 'screen-end',
};

// 화면별 배경음악 (F-30). 결과 공개 중에는 음악을 멈추고 효과음만 낸다.
const STATUS_TRACK = {
  lobby: 'lobby',
  choosing: 'battle',
  revealing: null,
  finished: 'lobby',
};

// 결과 공개 연출 단계 (F-19). 전체 길이(revealMs)에 대한 비율로 나눈다.
// ① 카운트다운 → ② 기술 공개 → ③ 공격 이펙트(날아감 → 맞음) → ④ 아웃 표시
// 공개 연출 단계. 기본 길이(서버 REVEAL_MS 5200ms) 기준 ms로 적고, 실제 길이에 맞춰 비율로 바꿔 쓴다.
// 카운트다운은 숫자마다 0.585초(처음 길이 그대로), 공격·명중 장면은 0.8~0.9초로 길게 보여 준다.
const REVEAL_PHASE_MS = [
  ['count3', 585],
  ['count2', 585],
  ['count1', 585],
  ['skills', 900],
  ['attacks', 810],
  ['impact', 900],
  ['outs', 835],
];
const REVEAL_PHASES = (() => {
  const sum = REVEAL_PHASE_MS.reduce((n, [, ms]) => n + ms, 0);
  let at = 0;
  return REVEAL_PHASE_MS.map(([name, ms], i) => {
    at += ms;
    return { name, until: i === REVEAL_PHASE_MS.length - 1 ? 1 : at / sum };
  });
})();
// '느리게 다시 보기': 카운트다운 없이 기술 공개부터, 이 배수만큼 느리게 (내 화면에서만)
const PHASE_ORDER = [...REVEAL_PHASES.map((p) => p.name), 'done'];

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

const $ = (id) => document.getElementById(id);

// ---------- 저장소 ----------
function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 저장이 막혀 있어도 게임은 계속한다.
  }
}

// crypto.randomUUID는 http://내부IP 같은 비보안 환경에서 없으므로 getRandomValues를 쓴다.
function newPlayerId() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function loadPlayerId() {
  let id = readStorage(STORAGE_PLAYER_ID);
  if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
    id = newPlayerId();
    writeStorage(STORAGE_PLAYER_ID, id);
  }
  return id;
}

// ---------- 상태 ----------
const state = {
  playerId: loadPlayerId(),
  code: null, // 지금 보고 있는 방 코드
  room: null, // 서버가 보낸 publicState
  selectedAvatar: null,
  takenAvatars: [],
  takenDivisions: [],
  rulesOpen: false,
  currentScreen: null,
  pick: { round: 0, skill: null, targetId: null }, // 결정 전에 고르고 있는 기술
  reveal: { key: null, phase: null, timer: null, timeline: null },
  celebratedKey: null, // 승리 연출을 이미 보여준 게임
  timer: { round: null, code: null, deadline: 0, total: 60000 }, // 라운드 제한 시간 (performance.now 기준 마감 시각)
};

const socket = io({ auth: { playerId: state.playerId } });

// ---------- 공통 ----------
function showScreen(id) {
  // 넓은 가로 화면에서 라운드·결과 화면을 넓게 쓰는 CSS가 지금 화면을 알 수 있게 한다.
  document.body.dataset.screen = id;
  document.querySelectorAll('.screen').forEach((node) => {
    node.hidden = node.id !== id;
  });
  if (state.currentScreen !== id) {
    state.currentScreen = id;
    const heading = $(id).querySelector('h1, h2');
    if (heading) heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (id === 'screen-start') loadPracticeRooms();
  }
}

let toastTimer = null;
function toast(message) {
  $('toast').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $('toast').textContent = '';
  }, 3000);
}

// 응답이 실패면 안내를 띄운다.
function emit(event, payload) {
  socket.emit(event, payload, (res) => {
    if (res && !res.ok) toast(res.error);
  });
}

function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function avatarName(avatarId) {
  return AVATAR_BY_ID[avatarId] ? AVATAR_BY_ID[avatarId].name : '';
}

function createAvatar(avatarId) {
  // 진행만 하는 호스트는 캐릭터가 없다.
  if (!avatarId) {
    const host = el('span', '🎙️', 'avatar avatar-host');
    host.setAttribute('aria-hidden', 'true');
    return host;
  }
  const wrap = el('span', undefined, 'avatar');
  const img = document.createElement('img');
  img.src = `/avatars/${avatarId}.svg`;
  img.alt = '';
  img.decoding = 'async';
  wrap.appendChild(img);
  return wrap;
}

function createBadge(text, className = '') {
  return el('span', text, `badge ${className}`.trim());
}

function me() {
  const room = state.room;
  return room ? room.players.find((p) => p.id === room.you) || null : null;
}

function playingCount(room) {
  return room.players.filter((p) => p.playing).length;
}

function playerById(id) {
  return state.room.players.find((p) => p.id === id);
}

function nameOf(id) {
  const p = playerById(id);
  return p ? p.nickname : '(나간 참가자)';
}

// ---------- 음악 (F-30~F-33) ----------
function renderMusicButton() {
  const on = Sound.isEnabled();
  const btn = $('btn-music');
  btn.setAttribute('aria-pressed', String(on));
  btn.querySelector('.icon').textContent = on ? '🔊' : '🔇';
  btn.querySelector('.label').textContent = on ? '음악 켜짐' : '음악 꺼짐';
}

$('btn-music').addEventListener('click', () => {
  Sound.toggle();
  renderMusicButton();
});

// 모바일 자동 재생 제한: 사용자가 처음 누른 순간부터 재생한다 (F-33).
['pointerdown', 'keydown'].forEach((type) => {
  document.addEventListener(type, () => Sound.unlock(), { capture: true });
});

document.addEventListener('visibilitychange', () => Sound.setVisible(!document.hidden));

// ---------- 시작 화면 (S-01) ----------
function goStart(errorMessage) {
  // 뒤로 가기 등으로 방 화면을 떠나면 서버에 알린다. 소켓은 유지되므로 알리지 않으면 계속 접속 중으로 남는다 (F-29).
  if (state.code && socket.connected) socket.emit('room:leave');
  state.code = null;
  state.room = null;
  stopReveal();
  resetChat();
  if (location.pathname !== '/') history.replaceState(null, '', '/');
  $('start-error').textContent = errorMessage || '';
  render();
  showScreen('screen-start');
}

// v3(연습 게임): 방 만들기 대신 사업부마다 정해진 연습방에 들어간다. 먼저 들어온 사람이 방장.
// 목록(인원·상태)은 시작 화면이 보이는 동안 몇 초마다 새로 받는다.
const PRACTICE_REFRESH_MS = 5000;
let practiceTimer = null;

function practiceStatusText(r) {
  if (r.status === 'empty') return '⚪ 비어 있음';
  if (r.players >= 8) return `🔒 ${r.players}명 · 가득 참`;
  if (r.status === 'lobby') return `🟢 ${r.players}명 대기 중`;
  return `🎮 ${r.players}명 게임 중`;
}

function renderPracticeRooms(list) {
  const grid = $('practice-grid');
  grid.replaceChildren(
    ...list.map((r) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-secondary practice-btn';
      btn.dataset.practice = r.code;
      btn.classList.toggle('is-playing', r.status !== 'empty' && r.status !== 'lobby');
      btn.classList.toggle('is-waiting', r.status === 'lobby');
      const name = document.createElement('strong');
      name.className = 'practice-name';
      name.textContent = r.division;
      const status = document.createElement('span');
      status.className = 'practice-status';
      status.textContent = practiceStatusText(r);
      btn.append(name, status);
      if (observerMode()) btn.append(el('span', '👀 관전하기', 'practice-watch'));
      btn.setAttribute(
        'aria-label',
        `${r.division} 연습방${observerMode() ? ' 관전하기' : ''}, ${status.textContent.replace(/^\S+ /, '')}`,
      );
      return btn;
    }),
  );
}

function loadPracticeRooms() {
  clearTimeout(practiceTimer);
  if ($('screen-start').hidden) return;
  socket.emit('practice:list', (res) => {
    if (res && res.ok) {
      state.practiceList = res.rooms;
      renderPracticeRooms(res.rooms);
    }
    practiceTimer = setTimeout(loadPracticeRooms, PRACTICE_REFRESH_MS);
  });
}

$('practice-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-practice]');
  if (!btn) return;
  const code = btn.dataset.practice;
  history.pushState(null, '', `/room/${code}`);
  enterRoom(code, { observe: observerMode() });
});

// ---------- 운영자 관전 모드 (v3) ----------
// 시작 화면의 氣 구슬을 3초 안에 5번 누르면 켜지고, 다시 5번 누르면 꺼진다 (이 기기에 기억: dbg.observer).
// 켜져 있으면 연습방 버튼이 "관전하기"가 되고, 누르면 캐릭터 없이 관전자로 바로 들어간다.
const OBSERVER_TAPS = 5;
const OBSERVER_TAP_WINDOW_MS = 3000;
let observerTaps = [];

function observerMode() {
  return readStorage('dbg.observer') === 'on';
}

function renderObserverMode() {
  const on = observerMode();
  $('observer-badge').hidden = !on;
  $('practice-title').textContent = on ? '관전할 사업부 연습방을 고르세요' : '내 사업부 연습방에 들어가세요';
  $('practice-hint').textContent = on
    ? '캐릭터 없이 관전자로 들어가요. 게임에는 참가하지 않아요.'
    : '먼저 들어온 사람이 방장이 돼요. 방마다 최대 8명.';
  document.body.classList.toggle('observer-mode', on);
}

$('ki-orb').addEventListener('click', () => {
  const now = performance.now();
  observerTaps = [...observerTaps.filter((t) => now - t < OBSERVER_TAP_WINDOW_MS), now];
  if (observerTaps.length < OBSERVER_TAPS) return;
  observerTaps = [];
  writeStorage('dbg.observer', observerMode() ? 'off' : 'on');
  renderObserverMode();
  $('start-error').textContent = observerMode() ? '👀 관전 모드를 켰어요.' : '관전 모드를 껐어요.';
  if (state.practiceList) renderPracticeRooms(state.practiceList);
});
renderObserverMode();

// 방 이름: 연습방은 사업부 이름, 따로 만든 방은 코드
function roomLabel(code, division) {
  return division ? `${division} 연습방` : `방 ${code}`;
}

// ---------- 방 들어가기 ----------
function enterRoom(code, { observe = false } = {}) {
  state.code = code;
  socket.emit('room:enter', { code }, (res) => {
    if (!res || !res.ok) return goStart(res && res.error);
    // 이미 참가한 사람은 서버가 room:state를 보내 자리로 돌려보낸다 (F-06).
    if (res.member) return;
    if (!observe) return showJoin(res);
    // 운영자 관전 모드: 입장 화면 없이 관전자로 들어간다.
    socket.emit('room:join', { code, role: 'spectator' }, (r) => {
      if (!r || !r.ok) goStart(r && r.error);
    });
  });
}

// ---------- 입장 화면 (S-02) ----------
function showJoin(info) {
  state.room = null;
  state.code = info.code;
  stopReveal();
  $('join-code').textContent = info.code;
  state.joinDivision = info.division || null;
  $('join-room-name').textContent = info.division ? `${info.division} 연습방` : '';
  $('join-room-name').hidden = !info.division;
  $('join-error').textContent = '';
  // v3(연습 게임): 입장 방법은 게임 참가 하나뿐 (관전·진행만 하기 없음).
  if (!joinRole()) $('role-player').checked = true;
  updateJoinInfo(info);
  render();
  showScreen('screen-join');
}

// F-05 관전 안내, 최대 인원 안내, 다른 사람이 고른 캐릭터 갱신
function joinRole() {
  const checked = document.querySelector('input[name="join-role"]:checked');
  return checked ? checked.value : null;
}

function updateJoinInfo(info) {
  const { status, takenAvatars, takenDivisions, full } = info;
  state.joinInfo = info;
  state.takenAvatars = takenAvatars || [];
  state.takenDivisions = takenDivisions || [];
  if (state.takenAvatars.includes(state.selectedAvatar)) state.selectedAvatar = null;
  // 참가자 8명이 다 차면 게임 참가를 막는다. (v3 연습 게임에는 관전이 없다)
  $('role-player').disabled = Boolean(full);
  const notice = $('join-notice');
  const role = joinRole();
  if (full) {
    notice.textContent = '참가자 8명이 모두 찼어요. 연습 게임은 최대 8명까지 참가할 수 있어요.';
  } else if (role === 'player' && status && status !== 'lobby') {
    notice.textContent = '게임이 진행 중입니다. 입장하면 관전하다가 다음 게임부터 참가합니다.';
  } else {
    notice.textContent = '';
  }
  notice.hidden = !notice.textContent;
  $('btn-join').disabled = !role || (role === 'player' && full);
  updateRole();
}

function selectAvatar(id) {
  state.selectedAvatar = id;
  $('avatar-grid').querySelectorAll('.avatar-option').forEach((b) => {
    b.setAttribute('aria-pressed', String(b.dataset.avatar === id));
  });
}

function renderAvatarGrid() {
  const grid = $('avatar-grid');
  grid.replaceChildren();
  for (const avatar of AVATARS) {
    const taken = state.takenAvatars.includes(avatar.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'avatar-option';
    btn.dataset.avatar = avatar.id;
    btn.disabled = taken;
    btn.setAttribute('aria-pressed', String(state.selectedAvatar === avatar.id));
    btn.setAttribute('aria-label', `${avatar.name}${taken ? ' (다른 참가자가 선택함)' : ''}`);
    const img = document.createElement('img');
    img.src = `/avatars/${avatar.id}.svg`;
    img.alt = '';
    btn.appendChild(img);
    btn.appendChild(el('span', avatar.name));
    if (taken) btn.appendChild(el('span', '선택됨', 'taken'));
    btn.addEventListener('click', () => selectAvatar(avatar.id));
    grid.appendChild(btn);
  }
}

// 게임에 참가할 때만 캐릭터를 고른다 (진행만 하기·관전은 캐릭터 없음).
// 진행만 하기는 캐릭터도 고르지 않는다 (서버가 이름을 "진행자"로 붙인다).
// v3(연습 게임): 사업부는 고르지 않는다. 참가자는 고른 캐릭터의 이름으로, 관전자는 "관전N"으로 들어간다.
function updateRole() {
  $('avatar-fieldset').hidden = joinRole() !== 'player';
  if (joinRole() === 'player') renderAvatarGrid();
}

document.querySelectorAll('input[name="join-role"]').forEach((input) => {
  input.addEventListener('change', () => {
    if (state.joinInfo) updateJoinInfo(state.joinInfo);
    else updateRole();
  });
});

$('btn-random').addEventListener('click', () => {
  const free = AVATARS.filter((a) => !state.takenAvatars.includes(a.id));
  if (free.length) selectAvatar(free[Math.floor(Math.random() * free.length)].id);
});

socket.on('room:avatars', (info) => {
  if (info.code === state.code && state.currentScreen === 'screen-join') updateJoinInfo(info);
});

$('form-join').addEventListener('submit', (e) => {
  e.preventDefault();
  const role = joinRole();
  if (role === 'player' && !state.selectedAvatar) {
    $('join-error').textContent = '캐릭터를 골라 주세요.';
    return;
  }
  $('btn-join').disabled = true;
  const avatarId = role === 'player' ? state.selectedAvatar : null;
  socket.emit('room:join', { code: state.code, avatarId, role }, (res) => {
    $('btn-join').disabled = false;
    if (!res || !res.ok) {
      if (res && res.takenAvatars) {
        state.takenAvatars = res.takenAvatars;
        state.takenDivisions = res.takenDivisions || state.takenDivisions;
        if (state.takenAvatars.includes(state.selectedAvatar)) state.selectedAvatar = null;
        updateRole();
      }
      $('join-error').textContent = (res && res.error) || '입장하지 못했습니다.';
      return;
    }
    // F-08: 처음 입장한 사람에게 룰 안내를 한 번 보여준다.
    if (!readStorage(STORAGE_RULES_SEEN)) {
      writeStorage(STORAGE_RULES_SEEN, '1');
      state.rulesOpen = true;
    }
  });
});

// ---------- 룰 안내 (S-03) ----------
$('btn-rules').addEventListener('click', () => {
  state.rulesOpen = true;
  if (state.room) {
    render();
  } else {
    // 방에 들어가기 전(시작·입장 화면)에는 닫으면 보던 화면으로 돌아간다.
    if (state.currentScreen !== 'screen-rules') $('btn-rules').dataset.returnTo = state.currentScreen;
    showScreen('screen-rules');
  }
});

$('btn-rules-close').addEventListener('click', () => {
  state.rulesOpen = false;
  if (state.room) {
    render();
  } else {
    showScreen($('btn-rules').dataset.returnTo || 'screen-start');
  }
});

// ---------- 대기실 (S-04) ----------
function playerMeta(p, room, { compact = false } = {}) {
  const meta = el('div', undefined, 'player-meta');
  // 상태창(compact)은 카드가 좁아 두 글자 이름
  meta.appendChild(compact ? shortEl('span', p.nickname, 'player-name') : el('span', p.nickname, 'player-name'));
  const badges = el('div', undefined, 'badges');
  if (!compact && p.id === room.hostId) badges.appendChild(createBadge('👑 호스트', 'badge-host'));
  if (p.spectator) badges.appendChild(createBadge('👀 관전'));
  else if (!p.playing) badges.appendChild(createBadge('🎙️ 진행만'));
  if (p.id === room.you) badges.appendChild(createBadge('나', 'badge-me'));
  if (!p.connected) badges.appendChild(createBadge('📵 연결 끊김', 'badge-off'));
  meta.appendChild(badges);
  return { meta, badges };
}

function renderLobby(room) {
  const list = $('lobby-players');
  list.replaceChildren();
  // 목록에는 게임에 참가하는 사업부 대표(최대 8명)만 보여 준다.
  // 진행자는 목록에 넣지 않고, 순수 관전자는 최대 50명이라 수만 보여 준다.
  for (const p of room.players.filter((x) => x.playing)) {
    const li = document.createElement('li');
    li.appendChild(chatAnchor(createAvatar(p.avatarId), p.id));
    li.appendChild(playerMeta(p, room).meta);
    list.appendChild(li);
  }
  renderSpectatorCount(room, $('lobby-spectators'));
  $('lobby-code').textContent = room.code;
  $('lobby-count').textContent = `참가자 ${playingCount(room)}명 / 최대 8명`;
  $('share-link').value = shareLink(room);
  const qrSrc = `/qr/${room.code}`;
  if ($('qr-image').getAttribute('src') !== qrSrc) $('qr-image').src = qrSrc;
  const enough = playingCount(room) >= MIN_PLAYERS;
  $('btn-start').disabled = !enough;
  $('start-hint').textContent = enough ? '' : `참가자가 ${MIN_PLAYERS}명 이상이어야 시작할 수 있습니다.`;
}

function renderSpectatorCount(room, node) {
  const watchers = room.players.filter((p) => p.spectator && !p.left);
  node.hidden = !watchers.length;
  node.textContent = watchers.length ? `👀 관전 ${watchers.length}명` : '';
}

function shareLink(room) {
  return `${room.shareOrigin || location.origin}/room/${room.code}`;
}

$('btn-copy').addEventListener('click', async () => {
  const input = $('share-link');
  let copied = false;
  // navigator.clipboard는 보안 환경(https, localhost)에서만 동작한다.
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(input.value);
      copied = true;
    } catch {
      copied = false;
    }
  }
  if (!copied) {
    input.select();
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
  }
  $('copy-status').textContent = copied ? '✔ 링크를 복사했습니다.' : '복사하지 못했습니다. 링크를 길게 눌러 복사해 주세요.';
});

$('btn-start').addEventListener('click', () => emit('game:start'));

// ---------- 상태창 (F-22~F-25) ----------
// 공개 연출 중에는 아직 공개되지 않은 결과(아웃, 기 변화)를 미리 보여주지 않는다.
function displayedPlayers(room) {
  const result = room.lastResult;
  const phase = state.reveal.phase;
  if (room.status !== 'revealing' || !result || phase === 'done') return room.players;
  return room.players.map((p) => {
    const action = result.actions.find((a) => a.playerId === p.id);
    if (!action) return p;
    const skill = SKILL_BY_NAME[action.skill];
    const kiBefore = p.ki + skill.cost - (action.skill === '아' ? 1 : 0);
    return { ...p, ki: kiBefore, alive: phase === 'outs' ? p.alive : true };
  });
}

function renderStatusPanel(room) {
  const list = $('status-list');
  list.replaceChildren();
  // 경기 중인 사업부 대표만 (진행자·관전자 제외)
  for (const p of displayedPlayers(room).filter((x) => x.playing)) {
    const li = el('li', undefined, 'status-item');
    if (p.inGame && !p.alive) li.classList.add('is-out');
    if (p.id === room.you) li.classList.add('is-me');
    if (p.id === room.hostId) {
      const crown = el('span', '👑', 'host-crown');
      crown.setAttribute('role', 'img');
      crown.setAttribute('aria-label', '호스트');
      li.appendChild(crown);
    }
    li.appendChild(chatAnchor(createAvatar(p.avatarId), p.id));
    const { meta, badges } = playerMeta(p, room, { compact: true });
    if (!p.inGame) {
      badges.prepend(createBadge('관전'));
    } else {
      const status = [];
      status.push(createBadge(`기 ${p.ki}`, 'badge-ki'));
      if (!p.alive) {
        status.push(createBadge('OUT', 'badge-out'));
      } else if (room.status === 'choosing') {
        status.push(p.submitted ? createBadge('✔ 선택 완료', 'badge-done') : createBadge('… 선택 중', 'badge-wait'));
      }
      badges.prepend(...status);
    }
    li.appendChild(meta);
    list.appendChild(li);
  }
}

// ---------- 라운드 선택 (S-05) ----------
function renderRound(room) {
  const self = me();
  $('round-title').textContent = `라운드 ${room.round}`;
  $('my-ki').textContent = self && self.inGame ? self.ki : '-';
  document.querySelector('.my-ki').hidden = Boolean(self && !self.playing);

  const canPlay = Boolean(self && self.inGame && self.alive);
  $('choice-area').hidden = !canPlay;
  $('out-notice').hidden = !(self && self.inGame && !self.alive); // F-26
  $('spectator-notice').hidden = !(self && self.playing && !self.inGame); // F-05
  $('host-only-notice').hidden = !(self && !self.playing && !self.spectator);
  $('watch-notice').hidden = !(self && self.spectator);
  renderTeamBlock(room, self);

  if (canPlay) {
    // 새 라운드면 고르던 것을 비우고, 재접속이면 결정한 선택을 되살린다.
    if (state.pick.round !== room.round) state.pick = { round: room.round, skill: null, targetId: null };
    if (room.myAction) state.pick = { round: room.round, ...room.myAction };
    renderChoice(room, self);
  }

  const alive = room.players.filter((p) => p.inGame && p.alive);
  const done = alive.filter((p) => p.submitted).length;
  $('submit-progress').textContent = `선택 완료 ${done} / ${alive.length}명`;
  $('btn-reveal').disabled = done < alive.length; // F-16
  $('btn-force').hidden = done === alive.length; // F-17
  syncRoundTimer(room);
}

// ---------- 라운드 제한 시간 ----------
// 서버가 보낸 경과 시간으로 마감 시각을 정한다. 같은 라운드의 상태가 다시 와도 마감 시각은 그대로 둔다.
// 시간이 지나도 자동으로 진행하지 않는다 (진행은 호스트가 한다).
function syncRoundTimer(room) {
  const t = state.timer;
  if (room.roundElapsedMs == null || !room.roundMs) return;
  if (t.round === room.round && t.code === room.code && t.key === room.roundKey) return;
  state.timer = {
    round: room.round,
    code: room.code,
    key: room.roundKey,
    total: room.roundMs,
    deadline: performance.now() + room.roundMs - room.roundElapsedMs,
  };
  renderRoundTimer();
}

function renderRoundTimer() {
  if (!state.room || state.room.status !== 'choosing') return;
  const { deadline, total } = state.timer;
  const leftMs = Math.max(0, deadline - performance.now());
  const left = Math.ceil(leftMs / 1000);
  const clock = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  const box = $('round-timer');
  const over = leftMs <= 0;
  // 남은 시간이 전체의 1/4 이하(최대 10초)면 재촉 표시. 60초 라운드면 10초부터.
  const urgent = !over && left <= Math.min(10, total / 4000);
  // 색만으로 구분하지 않게 글자와 아이콘도 바꾼다.
  const text = over ? '⌛ 시간 초과 · 아직 고를 수 있어요' : urgent ? `⏰ ${clock} 서둘러요!` : `⏱️ ${clock}`;
  if ($('round-timer-text').textContent !== text) $('round-timer-text').textContent = text;
  box.classList.toggle('is-urgent', urgent);
  box.classList.toggle('is-over', over);
  box.setAttribute('aria-label', over ? '제한 시간 초과' : `남은 시간 ${left}초`);
  $('round-timer-fill').style.width = `${(leftMs / total) * 100}%`;
}

setInterval(renderRoundTimer, 250);

// ---------- 진동 ----------
// 안드로이드 크롬 등 navigator.vibrate를 지원하는 기기에서만 울린다 (아이폰 사파리는 지원하지 않음).
const VIBRATE = {
  hit: [220, 80, 320], // 내가 맞아서 아웃
  guard: [60], // 파 등 공격을 막거나 피하거나 상쇄됨 (내가 쏜 것 또는 나를 노린 것)
  nudge: [80, 60, 80], // 진행봇이 나를 재촉
};

function vibrate(kind) {
  try {
    if (typeof navigator.vibrate === 'function') navigator.vibrate(VIBRATE[kind]);
  } catch {
    // 진동을 막은 브라우저는 조용히 넘어간다.
  }
}

// 이번 결과에서 나와 관련된 진동 종류. 맞았으면 강한 진동, 막기·피하기·상쇄면 약한 진동.
function myImpact(result, myId) {
  if (!myId) return null;
  const mine = result.attacks.filter((a) => a.attackerId === myId || a.targetId === myId);
  if (mine.some((a) => a.targetId === myId && a.outcome === 'hit')) return 'hit';
  const guarded = ['blocked', 'dodged', 'clash', 'overpowered', 'absorbed'];
  if (mine.some((a) => guarded.includes(a.outcome))) return 'guard';
  return null;
}

// 관전자: 내가 고른 사업부 대표의 '막' 연속 사용 횟수 (서버가 그 사업부 것만 보내 준다)
function renderTeamBlock(room, self) {
  const box = $('team-block');
  const team = self && self.spectator ? room.teamBlock : null;
  const rep = team && playerById(team.playerId);
  box.hidden = !(rep && rep.inGame && rep.alive);
  if (box.hidden) return;
  const locked = team.streak >= MAX_BLOCK_STREAK;
  box.replaceChildren(
    el('strong', `🛡️ ${rep.nickname}`),
    document.createTextNode(` 막기 연속 사용 ${team.streak}/${MAX_BLOCK_STREAK}${locked ? ' ⏸️' : ''}`),
  );
}

function renderChoice(room, self) {
  const decided = Boolean(room.myAction);
  const pick = state.pick;

  const skillBox = $('skill-buttons');
  skillBox.replaceChildren();
  for (const s of SKILLS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = s.ultimate ? 'skill-btn skill-btn-ultimate' : 'skill-btn';
    btn.dataset.skill = s.name;
    const lacking = self.ki < s.cost;
    // '막'은 연속 MAX_BLOCK_STREAK번까지만 (본인 횟수만 서버가 알려 준다)
    const streak = s.name === '막' ? room.myBlockStreak || 0 : 0;
    const streakLocked = s.name === '막' && streak >= MAX_BLOCK_STREAK;
    if (lacking) btn.classList.add('is-lacking');
    // 연속 사용으로 잠긴 '막'은 기 부족과 다르게 보이게 (빗금·실선 테두리·⏸️)
    else if (streakLocked) btn.classList.add('is-resting');
    btn.disabled = lacking || streakLocked || decided;
    btn.setAttribute('aria-pressed', String(pick.skill === s.name));
    btn.appendChild(el('span', s.icon, 'skill-icon')).setAttribute('aria-hidden', 'true');
    btn.appendChild(el('span', s.name, 'skill-name'));
    // 설명 한 줄, 기 한 줄 (좁은 화면에서도 단어 중간에서 줄이 바뀌지 않게)
    btn.appendChild(el('span', s.effect, 'skill-effect'));
    // 기가 드는 기술만: 쓸 수 있으면 "기 N개 소모", 모자라면 "🔒 기 N개 필요". 기 0인 아·막은 이 줄이 없다.
    if (s.cost > 0) btn.appendChild(el('span', lacking ? `🔒 기 ${s.cost}개 필요` : `기 ${s.cost}개 소모`, 'skill-cost'));
    if (s.name === '막') {
      btn.appendChild(el('span', `${streakLocked ? '⏸️ ' : ''}연속 사용 ${streak}/${MAX_BLOCK_STREAK}`, 'skill-streak'));
    }
    btn.addEventListener('click', () => {
      state.pick = { round: room.round, skill: s.name, targetId: s.attack ? pick.targetId : null };
      renderRound(state.room);
    });
    skillBox.appendChild(btn);
  }

  // F-13: 공격 기술이면 자신을 제외한 생존자 중에서 캐릭터로 대상을 고른다.
  const attack = pick.skill && SKILL_BY_NAME[pick.skill].attack;
  $('target-area').hidden = !attack;
  const targetBox = $('target-buttons');
  targetBox.replaceChildren();
  if (attack) {
    const targets = room.players.filter((p) => p.inGame && p.alive && p.id !== room.you);
    if (!targets.some((p) => p.id === pick.targetId)) pick.targetId = null;
    for (const p of targets) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'target-btn';
      btn.dataset.target = p.id;
      btn.disabled = decided;
      btn.setAttribute('aria-pressed', String(pick.targetId === p.id));
      btn.appendChild(createAvatar(p.avatarId));
      btn.appendChild(shortEl('span', p.nickname));
      btn.addEventListener('click', () => {
        state.pick.targetId = p.id;
        renderRound(state.room);
      });
      targetBox.appendChild(btn);
    }
  }

  const ready = Boolean(pick.skill) && (!attack || Boolean(pick.targetId));
  let summary = '';
  if (pick.skill) {
    const icon = SKILL_BY_NAME[pick.skill].icon;
    summary = attack && pick.targetId ? `${icon} ${pick.skill} → ${nameOf(pick.targetId)}` : `${icon} ${pick.skill}`;
  }
  $('choice-summary').textContent = decided
    ? `✔ 선택 완료: ${summary} (결과 확인 전까지 바꿀 수 있어요)`
    : summary
      ? `고른 기술: ${summary}${attack && !pick.targetId ? ' — 대상을 골라 주세요' : ''}`
      : '기술을 골라 주세요.';
  $('btn-decide').hidden = decided;
  $('btn-decide').disabled = !ready;
  $('btn-change').hidden = !decided;
}

$('btn-decide').addEventListener('click', () => {
  const { round, skill, targetId } = state.pick;
  emit('round:submit', { round, skill, targetId });
});

$('btn-change').addEventListener('click', () => emit('round:cancel', { round: state.room.round }));

$('btn-reveal').addEventListener('click', () => emit('round:reveal'));

// F-17: 강제 진행 확인 창
$('btn-force').addEventListener('click', () => {
  const waiting = state.room.players.filter((p) => p.inGame && p.alive && !p.submitted);
  const names = waiting.map((p) => p.nickname).join(', ');
  $('force-message').textContent = `아직 선택하지 않은 ${waiting.length}명(${names})은 '막'을 쓴 것으로 처리돼요.`;
  $('force-dialog').showModal();
  $('force-cancel').focus();
});

$('force-cancel').addEventListener('click', () => $('force-dialog').close());

$('force-confirm').addEventListener('click', () => {
  $('force-dialog').close();
  emit('round:force');
});

// ---------- 결과 공개 (S-06, F-18~F-21) ----------
// timeline: { total(ms), phases: [{ name, until(비율) }] }
function phaseAt(elapsed, timeline) {
  const ratio = elapsed / timeline.total;
  const phase = timeline.phases.find((p) => ratio < p.until);
  return phase ? phase.name : 'done';
}

// 한 단계의 길이 (ms)
function phaseMs(timeline, name) {
  const i = timeline.phases.findIndex((p) => p.name === name);
  if (i < 0) return 0;
  const from = i === 0 ? 0 : timeline.phases[i - 1].until;
  return (timeline.phases[i].until - from) * timeline.total;
}

function phaseReached(name) {
  return PHASE_ORDER.indexOf(state.reveal.phase) >= PHASE_ORDER.indexOf(name);
}

function stopReveal() {
  clearInterval(state.reveal.timer);
  state.reveal.timer = null;
}

// 단계가 바뀔 때마다 다시 그리고 효과를 낸다. 끝나면(done) 멈춘다.
function runTimeline(timeline, startedAt) {
  state.reveal.timeline = timeline;
  const currentPhase = () => phaseAt(performance.now() - startedAt, timeline);
  state.reveal.phase = currentPhase();
  state.reveal.timer = setInterval(() => {
    const phase = currentPhase();
    if (phase === state.reveal.phase) return;
    state.reveal.phase = phase;
    if (phase === 'done') stopReveal();
    render();
    onPhaseEnter(phase, state.room, timeline);
  }, 30);
}

// 서버가 보낸 경과 시간 기준으로 재생해, 모든 기기가 같은 순서·시간으로 본다.
// 연출 도중 새로고침하면 남은 부분부터 이어서 보여준다.
function startReveal(room) {
  const key = `${room.code}:${room.lastResult.revealedAt}`;
  if (state.reveal.key === key) return;
  stopReveal();
  state.reveal.key = key;
  const startedAt = performance.now() - (room.revealElapsedMs || 0);
  // 첫 단계는 지금 그리는 render()가 그대로 쓰고, 이후 단계가 바뀔 때마다 다시 그린다.
  runTimeline({ total: room.revealMs, phases: REVEAL_PHASES }, startedAt);
  if (state.reveal.phase === 'done') return stopReveal();
  if (state.reveal.phase === 'count3') Sound.play('count');
}

// 단계가 실제로 바뀌는 순간에만 효과음과 날아가는 이펙트를 낸다.
function onPhaseEnter(phase, room, timeline) {
  if (!room || room.status !== 'revealing') return;
  const result = room.lastResult;
  if (phase.startsWith('count')) Sound.play('count');
  const genki = genkiCasters(result).length > 0;
  if (phase === 'skills') {
    Sound.play('reveal');
    if (genki) {
      Sound.play('genkiCharge');
      chargeGenki(result, phaseMs(timeline, 'skills'));
    }
  }
  if (phase === 'attacks' && result.attacks.length) {
    Sound.play(genki ? 'genkiLaunch' : 'attack');
    launchProjectiles(result, phaseMs(timeline, 'attacks'));
  }
  if (phase === 'impact') {
    const impact = myImpact(result, room.you);
    if (impact) vibrate(impact);
    if (genki) Sound.play('genkiBoom');
    else if (result.attacks.some((a) => a.outcome === 'hit')) Sound.play('hit');
    else if (result.attacks.length) Sound.play('block');
  }
  if (phase === 'outs' && result.eliminated.length) Sound.play('out');
}

function cardCenter(playerId) {
  const card = $('arena-cards').querySelector(`[data-player="${playerId}"]`);
  if (!card) return null;
  const box = $('arena').getBoundingClientRect();
  const avatar = card.querySelector('.avatar').getBoundingClientRect();
  return { x: avatar.left - box.left + avatar.width / 2, y: avatar.top - box.top + avatar.height / 2 };
}

// ③ 공격 연출: 공격자 캐릭터에서 대상으로 날아간다. 서로를 겨눈 상쇄는 가운데에서 부딪힌다.
function launchProjectiles(result, duration) {
  if (reducedMotion.matches) return;
  const fx = $('arena-fx');
  // 모으는 중인 원기옥은 남겨 두고 날려 보낸다.
  fx.querySelectorAll(':scope > :not(.genki-orb)').forEach((node) => node.remove());
  launchGenki(result, duration);
  for (const atk of result.attacks) {
    if (atk.skill === ULTIMATE) continue;
    const from = cardCenter(atk.attackerId);
    const to = cardCenter(atk.targetId);
    if (!from || !to) continue;
    const end = atk.outcome === 'clash' ? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 } : to;
    const dot = el('div', undefined, 'projectile');
    dot.dataset.skill = atk.skill;
    dot.style.setProperty('--c', `var(--skill-${{ 파: 'pa', 에: 'e' }[atk.skill]})`);
    dot.style.left = `${from.x}px`;
    dot.style.top = `${from.y}px`;
    fx.appendChild(dot);
    const anim =
      atk.outcome === 'overpowered'
        ? dot.animate(eatenKeyframes(from, to), { duration, easing: 'linear', fill: 'forwards' })
        : dot.animate(
            [
              { transform: 'translate(0, 0) scale(0.6)', opacity: 0.6 },
              { transform: `translate(${end.x - from.x}px, ${end.y - from.y}px) scale(1.2)`, opacity: 1 },
            ],
            { duration, easing: PROJECTILE_EASING, fill: 'forwards' },
          );
    anim.onfinish = () => dot.remove();
  }
}

// 발사체 움직임: 처음엔 느리다가 빨라진다.
const PROJECTILE_EASING = 'cubic-bezier(0.5, 0, 0.9, 0.6)';
const PROJECTILE_BEZIER = [0.5, 0, 0.9, 0.6];

// cubic-bezier 이징: 시간 비율 t(0~1) → 진행 비율
function bezierProgress(t, [x1, y1, x2, y2] = PROJECTILE_BEZIER) {
  const at = (s, a, b) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (at(mid, x1, x2) < t) lo = mid;
    else hi = mid;
  }
  return at((lo + hi) / 2, y1, y2);
}

// '에'에 먹힌 '파': 서로 마주 쏜 두 발사체는 같은 빠르기로 날아 한가운데서 만난다.
// 파는 거기까지만 가서 터지듯 사라지고, 에는 그대로 상대에게 날아간다.
function eatenKeyframes(from, to) {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (bezierProgress(mid) < 0.5) lo = mid;
    else hi = mid;
  }
  const meet = lo; // 둘이 만나는 시간 비율
  const frames = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = (meet * i) / steps;
    const p = bezierProgress(t);
    frames.push({
      offset: t,
      transform: `translate(${(to.x - from.x) * p}px, ${(to.y - from.y) * p}px) scale(${0.6 + 0.6 * p * 2})`,
      opacity: 0.6 + 0.4 * p * 2,
    });
  }
  const mx = (to.x - from.x) / 2;
  const my = (to.y - from.y) / 2;
  const gone = Math.min(1, meet + 0.08);
  frames.push({ offset: gone, transform: `translate(${mx}px, ${my}px) scale(0.2)`, opacity: 0 });
  if (gone < 1) frames.push({ offset: 1, transform: `translate(${mx}px, ${my}px) scale(0.2)`, opacity: 0 });
  return frames;
}

// ---------- 원기옥 연출 ----------
function genkiCasters(result) {
  return result.actions.filter((a) => a.skill === ULTIMATE).map((a) => a.playerId);
}

function arenaCenter() {
  const box = $('arena').getBoundingClientRect();
  return { x: box.width / 2, y: box.height / 2 };
}

// 기술 공개 때: 원기옥을 쓴 사람 머리 위로 빛 알갱이가 모여들며 거대한 구체가 자란다.
function chargeGenki(result, duration) {
  if (reducedMotion.matches) return;
  const fx = $('arena-fx');
  const box = $('arena').getBoundingClientRect();
  for (const id of genkiCasters(result)) {
    const c = cardCenter(id);
    if (!c) continue;
    const orb = el('div', undefined, 'genki-orb');
    orb.dataset.caster = id;
    const y = Math.max(34, c.y - 46);
    orb.style.left = `${c.x}px`;
    orb.style.top = `${y}px`;
    fx.appendChild(orb);
    orb.animate(
      [
        { transform: 'scale(0.1)', opacity: 0.3 },
        { transform: 'scale(0.7)', opacity: 1, offset: 0.6 },
        { transform: 'scale(1)', opacity: 1 },
      ],
      { duration, easing: 'ease-out', fill: 'forwards' },
    );
    // 사방에서 모여드는 기
    for (let i = 0; i < 14; i++) {
      const angle = (Math.PI * 2 * i) / 14 + Math.random() * 0.4;
      const dist = Math.max(box.width, box.height) * (0.55 + Math.random() * 0.3);
      const mote = el('div', undefined, 'genki-mote');
      mote.style.left = `${c.x}px`;
      mote.style.top = `${y}px`;
      fx.appendChild(mote);
      const anim = mote.animate(
        [
          { transform: `translate(${Math.cos(angle) * dist}px, ${Math.sin(angle) * dist}px) scale(1.4)`, opacity: 0 },
          { opacity: 1, offset: 0.3 },
          { transform: 'translate(0, 0) scale(0.3)', opacity: 0.2 },
        ],
        { duration: duration * (0.55 + Math.random() * 0.4), delay: Math.random() * duration * 0.3, easing: 'ease-in' },
      );
      anim.onfinish = () => mote.remove();
    }
  }
}

// 공격 때: 구체가 무대 한가운데로 떨어지며 무대 전체를 덮을 만큼 커지고, 섬광과 충격파가 퍼진다.
function launchGenki(result, duration) {
  const casters = genkiCasters(result);
  if (!casters.length) return;
  const fx = $('arena-fx');
  const center = arenaCenter();
  for (const id of casters) {
    let orb = fx.querySelector(`.genki-orb[data-caster="${id}"]`);
    if (!orb) {
      // 기술 공개 단계 이후에 화면을 열었으면 그 자리에서 바로 만든다.
      const c = cardCenter(id);
      if (!c) continue;
      orb = el('div', undefined, 'genki-orb');
      orb.dataset.caster = id;
      orb.style.left = `${c.x}px`;
      orb.style.top = `${Math.max(34, c.y - 46)}px`;
      fx.appendChild(orb);
    }
    const from = { x: parseFloat(orb.style.left), y: parseFloat(orb.style.top) };
    orb.getAnimations().forEach((a) => a.cancel());
    const anim = orb.animate(
      [
        { transform: 'translate(0, 0) scale(1)' },
        { transform: `translate(${(center.x - from.x) * 0.15}px, ${(center.y - from.y) * 0.15 - 20}px) scale(1.3)`, offset: 0.25 },
        { transform: `translate(${center.x - from.x}px, ${center.y - from.y}px) scale(9)`, opacity: 1 },
      ],
      { duration, easing: 'cubic-bezier(0.6, 0, 0.9, 0.5)', fill: 'forwards' },
    );
    anim.onfinish = () => {
      orb.remove();
      genkiBlast(center, casters.length > 1);
    };
  }
}

function genkiBlast(center, clash) {
  const fx = $('arena-fx');
  if (fx.querySelector('.genki-flash')) return; // 원기옥이 여러 개여도 폭발은 한 번
  const flash = el('div', undefined, clash ? 'genki-flash is-clash' : 'genki-flash');
  fx.appendChild(flash);
  flash.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: 'ease-out', fill: 'forwards' }).onfinish = () =>
    flash.remove();
  for (let i = 0; i < 3; i++) {
    const ring = el('div', undefined, 'genki-ring');
    ring.style.left = `${center.x}px`;
    ring.style.top = `${center.y}px`;
    fx.appendChild(ring);
    ring.animate(
      [
        { transform: 'scale(0.2)', opacity: 1 },
        { transform: 'scale(7)', opacity: 0 },
      ],
      { duration: 800, delay: i * 140, easing: 'ease-out', fill: 'backwards' },
    ).onfinish = () => ring.remove();
  }
}

function actionText(action) {
  const target = action.targetId ? ` → ${nameOf(action.targetId)}` : '';
  return `${nameOf(action.playerId)}: ${action.skill}${target}`;
}

// 맞은 카드에 대표로 보여 줄 결과 (가장 중요한 것 하나)
const IMPACT_PRIORITY = ['hit', 'absorbed', 'clash', 'dodged', 'blocked', 'overpowered'];

function renderArena(room) {
  const result = room.lastResult;
  const cards = $('arena-cards');
  cards.replaceChildren();
  const players = room.players.filter((p) => result.actions.some((a) => a.playerId === p.id));
  const showSkills = phaseReached('skills');
  const showImpact = phaseReached('impact');
  const showOuts = phaseReached('outs');
  const compact = players.length >= ARENA_COMPACT_FROM;

  for (const p of players) {
    const action = result.actions.find((a) => a.playerId === p.id);
    const card = el('div', undefined, 'arena-card');
    card.dataset.player = p.id;
    if (p.id === room.you) card.classList.add('is-me');
    if (showSkills && action.skill === ULTIMATE) card.classList.add('is-genki-caster');
    const face = el('div', undefined, 'arena-face');
    face.appendChild(chatAnchor(createAvatar(p.avatarId), p.id));
    card.appendChild(face);
    if (p.id === room.you) face.appendChild(el('span', '나', 'me-tag'));
    card.appendChild(shortEl('span', p.nickname, 'player-name'));

    const bubble = el('span', undefined, 'reveal-bubble');
    if (showSkills) {
      const skill = SKILL_BY_NAME[action.skill];
      bubble.dataset.skill = action.skill;
      bubble.textContent = `${skill.icon} ${action.skill}`;
      if (state.reveal.phase === 'skills') bubble.classList.add('pop');
    } else {
      bubble.textContent = '?';
      bubble.classList.add('is-hidden');
    }
    card.appendChild(bubble);
    const target = showSkills && action.targetId ? `→ ${nameOf(action.targetId)}` : '';

    let from = '';
    if (showImpact) {
      const incoming = result.attacks.filter((a) => a.targetId === p.id);
      if (incoming.length) {
        const genki = incoming.find((a) => a.skill === ULTIMATE);
        const main = genki || [...incoming].sort((a, b) => IMPACT_PRIORITY.indexOf(a.outcome) - IMPACT_PRIORITY.indexOf(b.outcome))[0];
        const impacts = el('div', undefined, 'impact-list');
        impacts.appendChild(genki
          ? el('span', '🌕 원기옥', 'impact impact-hit impact-genki')
          : el('span', IMPACT_LABEL[main.outcome], `impact impact-${main.outcome}`));
        face.appendChild(impacts);
        // 누가 무엇으로 노렸는지 (여럿이면 대표 하나와 나머지 수)
        if (!genki) from = `← ${nameOf(main.attackerId)}의 ${main.skill}${incoming.length > 1 ? ` 외 ${incoming.length - 1}` : ''}`;
        if (state.reveal.phase === 'impact') {
          if (incoming.some((a) => a.outcome === 'hit')) card.classList.add('is-hit');
          else if (incoming.some((a) => a.outcome === 'dodged')) card.classList.add('is-dodge');
        }
      }
    }
    // 아래 두 줄: 내가 노린 사람(→), 나를 노린 사람(←). 빈 줄은 뒤로 보내고, 자리는 늘 두 줄을 잡아
    // 단계가 바뀌어도 카드 크기·위치가 흔들리지 않게 한다.
    // 7~8명(작은 카드)은 한 줄만: 공격받았으면 ←, 아니면 → (내가 쏜 곳은 화살표로도 보인다)
    const lines = [];
    if (target && !(compact && from)) lines.push(shortEl('span', target, 'reveal-target'));
    if (from) lines.push(shortEl('span', from, 'impact-from'));
    while (lines.length < (compact ? 1 : 2)) lines.push(el('span', '', 'arena-line-empty'));
    for (const line of lines) card.appendChild(line);
    if (showOuts && result.eliminated.includes(p.id)) {
      card.classList.add('is-out');
      face.appendChild(el('span', 'OUT', 'out-stamp'));
    }
    cards.appendChild(card);
  }
  layoutArena(cards, players, room.you);
  drawArrows(showImpact ? result : null);
}

// ---------- 정다각형 배치 ----------
// 참가자를 무대 가운데를 중심으로 한 정다각형 꼭짓점에 둔다 (2명은 위아래, 3명 삼각형, 4명 마름모, 5명 오각형 …).
// 그래서 어느 두 사람 사이의 화살표도 다른 카드를 가로지르지 않는다.
// 보는 사람이 참가자면 자기가 맨 아래, 나머지는 입장 순서대로 시계 방향. 관전자에게는 첫 번째 사람이 맨 위.
// 휴대폰 세로 화면에서는 카드가 겹치지 않을 만큼 위아래로 늘린 타원 위에 놓는다.
// DOM 순서는 입장 순서 그대로라 화면 읽기 순서는 바뀌지 않는다.
// 카드 너비 (높이는 그려진 카드를 재서 정한다. 줄 수가 늘 같아 단계마다 같은 값이 나온다.)
const ARENA_CARD_W = { normal: 88, compact: 70 };
const ARENA_COMPACT_FROM = 7; // 이 인원부터 작은 카드
const ARENA_GAP = 6;

function polygonPoints(n, offset, base) {
  return Array.from({ length: n }, (_, k) => {
    const angle = base + ((k + offset) / n) * 2 * Math.PI;
    return { x: -Math.sin(angle), y: Math.cos(angle) };
  });
}

// 카드끼리 겹치지 않는 가장 작은 세로 반지름
function minRadiusY(points, rx, w, h) {
  const fits = (ry) => points.every((p, i) => points.every((q, j) => j <= i
    || Math.abs((p.x - q.x) * rx) >= w + ARENA_GAP
    || Math.abs((p.y - q.y) * ry) >= h + ARENA_GAP));
  let ry = 0;
  while (!fits(ry) && ry < 1200) ry += 4;
  return ry;
}

// 넓은 가로 화면(노트북·빔 프로젝터로 띄운 진행 화면 등): 대결창을 옆으로 넓게 펼치고,
// 아래 결과 문구·다음 라운드 버튼까지 스크롤 없이 한 화면에 들어오게 높이를 줄인다. style.css의 같은 조건과 맞춘다.
const WIDE_STAGE = window.matchMedia('(min-width: 1024px) and (min-aspect-ratio: 5/4)');
const WIDE_STAGE_BOTTOM = 150; // 대결창 아래: 결과 문구 + 다음 라운드 버튼

function arenaLayout(n, width, viewerSeat, size, maxRy = Infinity) {
  const rx = Math.max(0, (width - size.w) / 2);
  const base = viewerSeat ? 0 : Math.PI; // 0: 맨 아래부터, π: 맨 위부터
  // 꼭짓점이 바로 아래(위)에 오는 배치와 반 칸 돌린 배치 중, 너무 길어지지 않는 쪽
  const options = [0, 0.5].map((offset) => {
    const points = polygonPoints(n, offset, base);
    // 겹치지 않는 최소 높이는 언제나 지킨다. 넓은 화면에서는 보기 좋은 높이(최대 200)를 화면 높이에 맞춰 줄인다.
    const ry = Math.max(minRadiusY(points, rx, size.w, size.h), Math.min(rx * 0.85, 200, maxRy), n === 2 ? size.h : 0);
    return { points, ry };
  });
  const pick = options[0].ry > options[1].ry * 1.2 ? options[1] : options[0];
  return { ...pick, rx };
}

function layoutArena(cards, players, viewerId) {
  const n = players.length;
  if (!n) return;
  const width = cards.clientWidth || Math.min(520, window.innerWidth - 56);
  const me = players.findIndex((p) => p.id === viewerId);
  const compact = n >= ARENA_COMPACT_FROM;
  cards.classList.toggle('is-compact', compact);
  const list = [...cards.children];
  const w = compact ? ARENA_CARD_W.compact : ARENA_CARD_W.normal;
  for (const card of list) card.style.width = `${w}px`;
  const size = { w, h: Math.max(...list.map((c) => c.offsetHeight)) };
  let maxRy = Infinity;
  if (WIDE_STAGE.matches) {
    const top = cards.getBoundingClientRect().top + window.scrollY;
    maxRy = Math.max(0, (window.innerHeight - top - WIDE_STAGE_BOTTOM - size.h) / 2);
  }
  const { points, rx, ry } = arenaLayout(n, width, me >= 0, size, maxRy);
  cards.style.height = `${Math.round(2 * ry + size.h)}px`;
  list.forEach((card, i) => {
    const seat = (i - Math.max(me, 0) + n) % n;
    const pt = points[seat];
    card.style.height = `${size.h}px`;
    card.style.left = `${Math.round(width / 2 + pt.x * rx - size.w / 2)}px`;
    card.style.top = `${Math.round(ry + pt.y * ry)}px`;
  });
}

// ---------- 공격 화살표 (명중 단계부터 끝까지 남는다) ----------
const SVG_NS = 'http://www.w3.org/2000/svg';
const ARROW_COLOR = {
  hit: 'var(--danger)',
  blocked: 'var(--skill-mak)',
  dodged: 'var(--skill-sun)',
  clash: 'var(--accent)',
  overpowered: 'var(--accent)',
  absorbed: 'var(--accent)',
};

function svg(name, attrs) {
  const node = document.createElementNS(SVG_NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

// 화살표는 카드 뒤에 그려 이름·표시 글자를 가리지 않는다 (캐릭터 그림이 선 끝을 덮음).
// 공격한 사람 카드 테두리 → 대상 카드 테두리로 살짝 휜 화살표. 서로 쏜 두 화살표는 반대쪽으로 휜다.
// 서로를 겨눠 상쇄된 공격은 곧은 선 하나와 가운데 ⚡로 그린다. 결과 아이콘을 화살표 위에 붙인다 (색만으로 구분하지 않음).
function drawArrows(result) {
  const layer = $('arena-lines');
  layer.replaceChildren();
  if (!result) return;
  const box = $('arena').getBoundingClientRect();
  layer.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  const drawnClash = new Set();
  for (const atk of result.attacks) {
    if (atk.skill === ULTIMATE) continue; // 원기옥은 무대 전체 연출과 카드 표시로 보여 준다
    const ra = cardRect(atk.attackerId);
    const rb = cardRect(atk.targetId);
    if (!ra || !rb) continue;
    const a = { x: ra.cx, y: ra.cy };
    const b = { x: rb.cx, y: rb.cy };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 10) continue;
    const ux = dx / len;
    const uy = dy / len;
    const color = ARROW_COLOR[atk.outcome] || 'var(--text)';
    // 성공한 공격(명중)은 실선, 실패한 공격(막힘·피함·상쇄·밀림·흡수)은 점선
    const failed = atk.outcome !== 'hit';
    const g = svg('g', { class: `arrow arrow-${atk.outcome}${failed ? ' arrow-failed' : ''}` });
    if (atk.outcome === 'clash') {
      const pair = [atk.attackerId, atk.targetId].sort().join('|');
      if (drawnClash.has(pair)) continue;
      drawnClash.add(pair);
      const s0 = edgePoint(ra, ux, uy);
      const e0 = edgePoint(rb, -ux, -uy);
      g.appendChild(svg('line', { x1: s0.x, y1: s0.y, x2: e0.x, y2: e0.y, stroke: color }));
      appendArrowLabel(g, (a.x + b.x) / 2, (a.y + b.y) / 2, '⚡', color);
      layer.appendChild(g);
      continue;
    }
    // 진행 방향의 왼쪽으로 휜다. 서로 쏜 화살표는 방향이 반대라 자연히 반대쪽으로 갈라진다.
    const bend = Math.min(28, len * 0.12);
    const cx = (a.x + b.x) / 2 + uy * bend;
    const cy = (a.y + b.y) / 2 - ux * bend;
    // 시작·끝: 카드 테두리에서 (카드가 선을 가리지 않게). 곡선의 접선 방향으로 잡는다.
    const so = Math.hypot(cx - a.x, cy - a.y) || 1;
    const { x: sx, y: sy } = edgePoint(ra, (cx - a.x) / so, (cy - a.y) / so);
    const tx = b.x - cx;
    const ty = b.y - cy;
    const tl = Math.hypot(tx, ty) || 1;
    const { x: ex, y: ey } = edgePoint(rb, -tx / tl, -ty / tl);
    if (atk.outcome === 'overpowered') {
      // '에'에 먹힌 '파'는 대상까지 가지 못한다: 곡선의 가운데(두 공격이 만난 곳)에서 멈추고 ❌
      const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex;
      const my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
      g.appendChild(svg('path', { d: `M ${sx} ${sy} Q ${(sx + cx) / 2} ${(sy + cy) / 2} ${mx} ${my}`, stroke: color }));
      appendArrowLabel(g, mx, my, '❌', color);
      layer.appendChild(g);
      continue;
    }
    g.appendChild(svg('path', { d: `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`, stroke: color }));
    // 화살촉
    const hx = tx / tl;
    const hy = ty / tl;
    const size = 11;
    const p1 = `${ex},${ey}`;
    const p2 = `${ex - hx * size - hy * size * 0.6},${ey - hy * size + hx * size * 0.6}`;
    const p3 = `${ex - hx * size + hy * size * 0.6},${ey - hy * size - hx * size * 0.6}`;
    g.appendChild(svg('polygon', { points: `${p1} ${p2} ${p3}`, fill: color, class: 'arrow-head' }));
    // 결과 아이콘: 곡선의 가운데쯤. 카드가 가까워도 화살촉이 아이콘에 가려지지 않게 한다.
    const t = 0.45;
    const lx = (1 - t) * (1 - t) * sx + 2 * (1 - t) * t * cx + t * t * ex;
    const ly = (1 - t) * (1 - t) * sy + 2 * (1 - t) * t * cy + t * t * ey;
    appendArrowLabel(g, lx, ly, IMPACT_LABEL[atk.outcome].split(' ')[0], color);
    layer.appendChild(g);
  }
}

// 무대 기준 카드 사각형과 가운데
function cardRect(playerId) {
  const card = $('arena-cards').querySelector(`[data-player="${playerId}"]`);
  if (!card) return null;
  const box = $('arena').getBoundingClientRect();
  const r = card.getBoundingClientRect();
  return { cx: r.left - box.left + r.width / 2, cy: r.top - box.top + r.height / 2, hw: r.width / 2, hh: r.height / 2 };
}

// 카드 가운데에서 (ux, uy) 방향으로 나갈 때 카드 테두리(+여백)와 만나는 점
function edgePoint(rect, ux, uy) {
  const gap = 4;
  const t = Math.min(ux ? (rect.hw + gap) / Math.abs(ux) : Infinity, uy ? (rect.hh + gap) / Math.abs(uy) : Infinity);
  return { x: rect.cx + ux * t, y: rect.cy + uy * t };
}

function appendArrowLabel(g, x, y, icon, color) {
  g.appendChild(svg('circle', { cx: x, cy: y, r: 13, fill: 'var(--surface)', stroke: color, class: 'arrow-badge' }));
  const text = svg('text', { x, y: y + 1, 'text-anchor': 'middle', 'dominant-baseline': 'middle', class: 'arrow-icon' });
  text.textContent = icon;
  g.appendChild(text);
}

// 화면 크기가 바뀌면 화살표 위치를 다시 잡는다.
let arrowResizeFrame = null;
window.addEventListener('resize', () => {
  if (arrowResizeFrame || !state.room || state.room.status !== 'revealing') return;
  arrowResizeFrame = requestAnimationFrame(() => {
    arrowResizeFrame = null;
    render();
  });
});

// ---------- 내 결과 한 줄 ----------
// 연출이 끝나면 '나에게 무슨 일이 있었는지'를 맨 위에 크게 보여 준다. 이번 라운드에 참가하지 않았으면 null.
// 이름 뒤에는 '님'을 붙여 받침에 따라 조사가 틀리지 않게 한다. 기술 이름은 모두 받침이 없어 '를·가·와'를 쓴다.
function myResult(result, myId) {
  const mine = result.actions.find((a) => a.playerId === myId);
  if (!mine) return null;
  const q = (skill) => `'${skill}'`;
  const incoming = result.attacks.filter((a) => a.targetId === myId);
  const outgoing = result.attacks.filter((a) => a.attackerId === myId && a.skill !== ULTIMATE);
  const out = result.eliminated.includes(myId);
  const details = [];
  if (result.forced.includes(myId)) details.push(`⏳ 선택하지 않아 '${mine.skill}'${mine.skill === '아' ? '로' : '으로'} 처리됐어요`);

  let tone;
  let main;
  const hits = incoming.filter((a) => a.outcome === 'hit');
  if (out) {
    tone = 'out';
    const genki = hits.filter((a) => a.skill === ULTIMATE);
    if (genki.length && mine.skill === ULTIMATE) main = '🌕 원기옥끼리 충돌! 모두 휩쓸려 아웃';
    else if (genki.length) main = `🌕 ${genki.map((a) => `${nameOf(a.attackerId)}님`).join(', ')}의 원기옥에 휩쓸려 아웃!`;
    else main = `😵 ${hits.map((a) => `${nameOf(a.attackerId)}님의 ${q(a.skill)}`).join(', ')}에 맞아 아웃!`;
  } else if (mine.skill === ULTIMATE) {
    tone = 'win';
    const n = result.attacks.filter((a) => a.attackerId === myId && a.outcome === 'hit').length;
    main = `🌕 원기옥 발동! ${n}명을 쓸어버렸어요`;
  } else if (outgoing.some((a) => a.outcome === 'hit')) {
    tone = 'win';
    main = `💥 ${outgoing.filter((a) => a.outcome === 'hit').map((a) => `${nameOf(a.targetId)}님`).join(', ')}을 맞혔어요!`;
  } else if (incoming.length && incoming.every((a) => a.outcome === 'clash')) {
    tone = 'safe';
    main = '⚡ 서로 상쇄돼 무사해요!';
  } else if (incoming.length) {
    tone = 'safe';
    // '순'으로 피했으면 '피해', '막'으로 막았으면 '막아' (둘 다면 '막고 피해')
    const dodged = incoming.some((a) => a.outcome === 'dodged');
    const guarded = incoming.some((a) => a.outcome !== 'dodged');
    main = dodged && guarded ? '🛡️ 공격을 막고 피해 살아남았어요!' : dodged ? '💨 공격을 피해 살아남았어요!' : '🛡️ 공격을 막아 살아남았어요!';
  } else if (outgoing.length) {
    // 아무도 나를 노리지 않았고 내 공격은 빗나감: 내 공격이 어떻게 됐는지를 크게 (아래 줄에서는 뺀다)
    tone = 'calm';
    main = null;
  } else {
    tone = 'calm';
    main = '😌 아무도 나를 노리지 않았어요';
  }

  for (const a of outgoing) {
    const t = `${nameOf(a.targetId)}님`;
    const s = q(a.skill);
    const line = {
      hit: `💥 내 ${s} → ${t} 명중!`,
      blocked: `🛡️ 내 ${s}를 ${t}이 막았어요`,
      dodged: `💨 내 ${s}를 ${t}이 피했어요`,
      clash: `⚡ 내 ${s}와 ${t}의 ${s}가 서로 상쇄됐어요`,
      overpowered: `🔥 내 ${s}가 ${t}의 '에'에 밀렸어요`,
      absorbed: `🌕 내 ${s}가 ${t}의 원기옥에 흡수됐어요`,
    }[a.outcome];
    if (!line) continue;
    if (main === null) main = line;
    else details.push(line);
  }
  if (main === null) main = '😌 아무도 나를 노리지 않았어요';
  for (const a of incoming) {
    if (a.skill === ULTIMATE || a.outcome === 'hit' || a.outcome === 'clash') continue; // 위에서 이미 말함
    const f = `${nameOf(a.attackerId)}님`;
    const s = q(a.skill);
    const line = {
      blocked: `🛡️ ${f}의 ${s}를 막았어요`,
      dodged: `💨 ${f}의 ${s}를 피했어요`,
      overpowered: `🔥 ${f}의 ${s}를 내 '에'로 이겨냈어요`,
      absorbed: `🌕 ${f}의 ${s}를 원기옥이 흡수했어요`,
    }[a.outcome];
    if (line) details.push(line);
  }
  if (mine.skill === '아' && !out) details.push('🔆 기를 1개 모았어요');
  return { tone, main, details };
}

function renderMyResult(result, show) {
  const box = $('my-result');
  const info = show && state.room ? myResult(result, state.room.you) : null;
  box.hidden = !info;
  if (!info) return;
  box.className = `my-result is-${info.tone}`;
  $('my-result-main').textContent = info.main;
  $('my-result-details').replaceChildren(...info.details.map((d) => el('li', d)));
}

function renderReveal(room) {
  const result = room.lastResult;
  const phase = state.reveal.phase;
  renderArena(room);

  // 카운트다운 숫자는 무대 위에 크게, 단계 설명은 무대 아래에 글로 (화면 낭독기도 읽도록)
  const stage = $('reveal-stage');
  stage.replaceChildren();
  const counting = Boolean(phase && phase.startsWith('count'));
  $('arena').classList.toggle('is-counting', counting);
  if (counting) stage.appendChild(el('p', phase.slice(-1), 'countdown'));
  // 원기옥: 기술 공개부터 충돌까지 무대 전체를 금빛으로 물들이고 큰 글자를 띄운다.
  const casters = genkiCasters(result);
  const genkiPhase = casters.length > 0 && ['skills', 'attacks', 'impact'].includes(phase);
  $('arena').classList.toggle('is-genki', genkiPhase);
  $('arena').classList.toggle('is-genki-impact', casters.length > 0 && phase === 'impact');
  // 기술 공개 때는 카드의 기술을 읽을 수 있게 비워 두고, 발사 순간에 큰 글자를 띄운다.
  if (genkiPhase && phase === 'attacks') {
    const banner = el('p', undefined, 'genki-banner');
    banner.appendChild(el('span', '元氣玉', 'genki-banner-sub'));
    banner.appendChild(el('span', casters.length > 1 ? '원기옥 대충돌!!' : '원기옥!!', 'genki-banner-main'));
    stage.appendChild(banner);
  }
  let caption = '';
  if (counting) caption = `${phase.slice(-1)}…`;
  else if (phase === 'skills') caption = casters.length ? `기술 공개! ${casters.map(nameOf).join(', ')}의 원기옥이 모인다…!` : '기술 공개!';
  else if (phase === 'attacks') caption = casters.length ? '원기옥 발사!!' : result.attacks.length ? '공격!' : '공격 없음';
  else if (phase === 'impact') caption = impactText(result, casters);
  else if (phase === 'outs' || phase === 'done') caption = outText(result);
  $('reveal-caption').textContent = caption;

  // 연출이 끝나면 결과 화면은 진행자가 다음으로 넘길 때까지 그대로 떠 있다 (시간이 지나도 넘어가지 않는다).
  const settled = phase === 'done';
  // 라운드 요약은 화면에서 빼고 화면 낭독기용으로만 둔다 (F-20).
  $('reveal-summary').hidden = !settled;
  if (settled) renderSummary(result);
  renderMyResult(result, settled);
  $('reveal-title').textContent = `라운드 ${result.round} 결과`;
  $('btn-next').textContent = result.gameOver ? '🏆 최종 결과 보기' : '다음 라운드';
  $('btn-next').disabled = !settled;
  $('btn-next').hidden = !room.isHost || !settled;
  $('next-wait').hidden = room.isHost || !settled;
}

function impactText(result, casters) {
  if (casters.length > 1) return `원기옥끼리 충돌! ${casters.map(nameOf).join(', ')} 모두 휩쓸렸다!`;
  const parts = [];
  if (casters.length) parts.push(`${nameOf(casters[0])}의 원기옥: 전원 명중!`);
  for (const a of result.attacks) {
    if (a.skill !== ULTIMATE) parts.push(`${nameOf(a.attackerId)}의 ${a.skill}: ${OUTCOME_TEXT[a.outcome]}`);
  }
  return parts.join(' / ') || '이번 라운드에는 공격이 없습니다.';
}

function outText(result) {
  if (!result.eliminated.length) return '아무도 아웃되지 않았습니다.';
  return `OUT: ${result.eliminated.map(nameOf).join(', ')}`;
}

// F-20: 누가 누구에게 무엇을 썼고 결과가 어땠는지
function renderSummary(result) {
  const list = $('summary-list');
  list.replaceChildren();
  for (const a of result.actions) {
    let text = `${SKILL_BY_NAME[a.skill].icon} ${actionText(a)}`;
    const atk = result.attacks.find((x) => x.attackerId === a.playerId);
    if (a.skill === ULTIMATE) {
      const n = result.attacks.filter((x) => x.attackerId === a.playerId).length;
      text += ` — 원기옥 발동! ${n}명 명중`;
    } else if (atk) text += ` — ${OUTCOME_TEXT[atk.outcome]}`;
    if (a.skill === '아') text += ' — 기 +1';
    if (result.forced.includes(a.playerId)) text += ` (선택하지 않아 ${a.skill} 처리)`;
    const p = playerById(a.playerId);
    if (p) text += ` · 남은 기 ${p.ki}`;
    list.appendChild(el('li', text));
  }
  $('summary-out').textContent = outText(result);
}

$('btn-next').addEventListener('click', () => emit('round:next'));

// ---------- 게임 종료 (S-07, F-27~F-28) ----------
const MEDALS = { 1: '🥇', 2: '🥈', 3: '🥉' };

function renderEnd(room) {
  const result = room.lastResult;
  const winnerBox = $('end-winner');
  winnerBox.replaceChildren();
  if (result && result.winnerId) {
    const w = playerById(result.winnerId);
    $('end-title').textContent = '승리!';
    const avatarWrap = el('div', undefined, 'winner-avatar');
    avatarWrap.appendChild(el('span', '👑', 'crown')).setAttribute('aria-hidden', 'true');
    if (w) avatarWrap.appendChild(createAvatar(w.avatarId));
    winnerBox.appendChild(avatarWrap);
    winnerBox.appendChild(el('p', `${nameOf(result.winnerId)} 승리!`, 'winner-name'));
    if (w) winnerBox.appendChild(el('p', `캐릭터: ${avatarName(w.avatarId)}`, 'muted'));
  } else {
    $('end-title').textContent = '무승부';
    const group = el('div', undefined, 'draw-avatars');
    for (const r of room.ranking || []) {
      const p = playerById(r.playerId);
      if (p && r.rank === 1) group.appendChild(createAvatar(p.avatarId));
    }
    winnerBox.appendChild(group);
    winnerBox.appendChild(el('p', '모두 동시에 아웃되어 무승부!', 'winner-name'));
  }

  const list = $('ranking-list');
  list.replaceChildren();
  for (const r of room.ranking || []) {
    const li = document.createElement('li');
    if (r.rank === 1) li.classList.add('is-first');
    const p = playerById(r.playerId);
    li.appendChild(el('span', `${MEDALS[r.rank] || ''} ${r.rank}위`.trim(), 'rank'));
    if (p) li.appendChild(chatAnchor(createAvatar(p.avatarId), p.id));
    li.appendChild(el('span', nameOf(r.playerId), 'player-name'));
    li.appendChild(el('span', r.eliminatedRound === null ? '생존' : `${r.eliminatedRound}라운드 아웃`, 'hint'));
    list.appendChild(li);
  }
  $('btn-new-game').disabled = playingCount(room) < MIN_PLAYERS;

  // 승리 연출은 게임마다 한 번만
  const key = result ? `${room.code}:${result.revealedAt}` : null;
  if (key && state.celebratedKey !== key) {
    state.celebratedKey = key;
    Sound.play('win');
    if (!reducedMotion.matches) burstConfetti();
  }
}

function burstConfetti() {
  const box = $('confetti');
  box.replaceChildren();
  const colors = ['var(--accent)', 'var(--primary)', 'var(--sky)', 'var(--skill-e)', 'var(--skill-sun)'];
  for (let i = 0; i < 36; i++) {
    const piece = document.createElement('i');
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDuration = `${1.6 + Math.random() * 1.6}s`;
    piece.style.animationDelay = `${Math.random() * 0.6}s`;
    box.appendChild(piece);
  }
}

$('btn-new-game').addEventListener('click', () => emit('game:start'));
$('btn-to-lobby').addEventListener('click', () => emit('game:lobby'));

// ---------- 채팅 (캐릭터 옆 말풍선) ----------
// 보낸 말은 지금 화면에 보이는 그 사람의 캐릭터(대기실 목록, 상태창, 결과 무대, 순위) 옆에 잠깐 떠오른다.
// 말풍선은 #chat-bubbles 고정 레이어에 두고, 화면이 다시 그려지거나 스크롤돼도 매 프레임 캐릭터 위치를 따라간다.
// 말풍선은 캐릭터마다 하나만 (새 말이 오면 바꿔 끼운다), 화면 전체로는 MAX_BUBBLES개까지.
// 관전자가 많아도 화면이 말풍선으로 덮이거나 폰이 느려지지 않게 한다.
const MAX_BUBBLES = 10;
const bubbles = new Map(); // 자리 키(캐릭터 공개 ID 또는 'float:'+보낸 사람) → { el, until, anchor }
let bubbleFrame = null;

function bubbleDuration(text) {
  if (REACTIONS.includes(text)) return 3000; // 이모지 반응은 짧게
  return Math.min(9000, 4000 + [...text].length * 90);
}

function resetChat() {
  bubbles.clear();
  cancelAnimationFrame(bubbleFrame);
  bubbleFrame = null;
  $('chat-bubbles').replaceChildren();
  applyChatOpen(false); // 방을 떠날 때 숨길 뿐, 사용자가 고른 열림/숨김 설정은 바꾸지 않는다
}

// 캐릭터 이미지에 붙이는 표시. 말풍선이 이 위치를 찾아 붙는다.
function chatAnchor(node, playerId) {
  node.dataset.chatAnchor = playerId;
  return node;
}

function visibleRect(node) {
  if (!node || node.offsetParent === null) return null;
  const r = node.getBoundingClientRect();
  // 옆으로 넘기는 상태창 안에서 가려진 캐릭터는 보이지 않는 것으로 본다.
  const clip = node.closest('.status-list');
  const c = clip ? clip.getBoundingClientRect() : { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  const cx = r.left + r.width / 2;
  if (cx < Math.max(0, c.left) || cx > Math.min(window.innerWidth, c.right)) return null;
  if (r.bottom < 0 || r.top > window.innerHeight) return null;
  return r;
}

// 지금 화면의 캐릭터를 먼저, 없으면 게임 중 상태창의 캐릭터를 찾는다.
function findAnchor(playerId) {
  const selector = `[data-chat-anchor="${CSS.escape(playerId)}"]`;
  for (const scope of [$(state.currentScreen), $('status-panel')]) {
    if (!scope || scope.hidden) continue;
    for (const node of scope.querySelectorAll(selector)) {
      const r = visibleRect(node);
      if (r) return r;
    }
  }
  return null;
}

function layoutBubbles() {
  bubbleFrame = null;
  const now = performance.now();
  const topbar = document.querySelector('.topbar').getBoundingClientRect();
  let floatY = Math.max(8, topbar.bottom + 8);
  for (const [id, b] of bubbles) {
    if (now > b.until) {
      bubbles.delete(id);
      b.el.classList.add('is-leaving');
      setTimeout(() => b.el.remove(), 300);
      continue;
    }
    const r = b.anchor ? findAnchor(b.anchor) : null;
    b.el.classList.toggle('is-floating', !r);
    const w = b.el.offsetWidth;
    const h = b.el.offsetHeight;
    let x;
    let y;
    if (r) {
      const cx = r.left + r.width / 2;
      const below = r.top - h - 12 < 4;
      y = below ? r.bottom + 12 : r.top - h - 12;
      x = Math.min(Math.max(8, cx - w / 2), window.innerWidth - w - 8);
      b.el.classList.toggle('is-below', below);
      b.el.style.setProperty('--tail', `${Math.min(Math.max(14, cx - x), w - 14)}px`);
    } else {
      // 캐릭터가 화면에 없으면(룰 안내 등) 이름을 붙여 위쪽에 띄운다.
      x = (window.innerWidth - w) / 2;
      y = floatY;
      floatY += h + 6;
    }
    b.el.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  if (bubbles.size) bubbleFrame = requestAnimationFrame(layoutBubbles);
}

// 관전자의 말은 같은 사업부 대표 캐릭터에, 아웃된 사람의 말은 자기(쓰러진) 캐릭터에 뜬다 (서버가 anchorId로 알려 준다).
// 같은 사업부 참가자가 없으면 이름을 달고 위쪽에 뜬다.
function showBubble(message) {
  const anchor = message.bot ? null : message.anchorId || null;
  const key = anchor || `float:${message.playerId}`;
  const old = bubbles.get(key);
  if (old) {
    old.el.remove();
    bubbles.delete(key);
  }
  // 너무 많으면 가장 오래된 말풍선부터 지운다 (Map은 넣은 순서를 지킨다).
  while (bubbles.size >= MAX_BUBBLES) {
    const [oldestKey, oldest] = bubbles.entries().next().value;
    oldest.el.remove();
    bubbles.delete(oldestKey);
  }
  const mine = Boolean(state.room) && message.playerId === state.room.you;
  const bubble = el('div', undefined, mine ? 'chat-bubble is-mine' : 'chat-bubble');
  if (message.bot) bubble.classList.add('is-bot');
  if (REACTIONS.includes(message.text)) bubble.classList.add('is-emoji');
  bubble.dataset.player = message.playerId;
  if (anchor) bubble.dataset.anchor = anchor;
  // 캐릭터 위에서는 짧은 이름 ("선강 관전1"), 위쪽에 떠 있을 때도 같은 이름
  bubble.appendChild(el('span', message.bot ? message.nickname : shortName(message.nickname), 'chat-bubble-name'));
  bubble.appendChild(el('span', message.text, 'chat-bubble-text'));
  $('chat-bubbles').appendChild(bubble);
  bubbles.set(key, { el: bubble, until: performance.now() + bubbleDuration(message.text), anchor });
  // 화면 낭독기에는 누가 무슨 말을 했는지 읽어 준다.
  $('chat-live').textContent = `${message.nickname}: ${message.text}`;
  if (!bubbleFrame) layoutBubbles();
}

// 채팅은 관전자와 아웃된 참가자만 할 수 있다 (서버 chat.canChat과 같은 규칙).
// 이번 라운드에 아웃된 사람은 결과 공개 연출이 끝난 뒤부터 (결과를 미리 알리지 않게).
function canChat(room) {
  const self = room && room.players.find((p) => p.id === room.you);
  if (!self || self.left) return false;
  if (self.spectator) return true;
  if (!self.playing || !self.inGame || self.alive) return false;
  if (!['choosing', 'revealing', 'finished'].includes(room.status)) return false;
  const justOut = room.status === 'revealing' && room.lastResult && room.lastResult.eliminated.includes(self.id);
  return !(justOut && state.reveal.phase !== 'done');
}

// 채팅할 수 있는 사람에게만 💬 버튼과 빠른 말 줄을 보여 준다.
// 빠른 말 줄은 화면 아래에 늘 떠 있다. 💬·✕로 숨기면 그 선택을 기억한다 (dbg.chatBar).
function renderChatButton() {
  const allowed = canChat(state.room);
  $('btn-chat').hidden = !allowed;
  // 넓은 화면(노트북을 빔으로 띄운 관전 화면)에서는 빠른 말 줄이 대결창을 가리지 않게 기본으로 닫아 둔다.
  // 💬로 열면 그 선택(dbg.chatBar = on)을 따른다.
  const pref = readStorage('dbg.chatBar');
  const open = allowed && (WIDE_STAGE.matches ? pref === 'on' : pref !== 'off');
  applyChatOpen(open);
  if (allowed) renderQuickChats();
}

function applyChatOpen(open) {
  $('chat-bar').hidden = !open;
  document.body.classList.toggle('chat-open', open);
  $('btn-chat').setAttribute('aria-expanded', String(open));
}

function setChatOpen(open, { focus = true } = {}) {
  writeStorage('dbg.chatBar', open ? 'on' : 'off');
  applyChatOpen(open);
  if (!focus) return;
  if (open) $('chat-reactions').querySelector('button').focus({ preventScroll: true });
  else $('btn-chat').focus({ preventScroll: true });
}

$('btn-chat').addEventListener('click', () => setChatOpen($('chat-bar').hidden));
$('btn-chat-close').addEventListener('click', () => setChatOpen(false));
$('chat-bar').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') setChatOpen(false);
});

socket.on('chat:message', ({ code, message } = {}) => {
  if (code !== state.code || !message) return;
  showBubble(message);
  // 진행봇이 나를 재촉하면 짧게 두 번 진동한다.
  const you = state.room && state.room.you;
  if (message.bot && you && Array.isArray(message.targets) && message.targets.includes(you)) vibrate('nudge');
});

// ---------- 빠른 말 ----------
// 채팅은 직접 입력 없이 빠른 말로만 한다. 누르면 바로 말풍선으로 보내진다.
// 세 목록은 server/chat.js의 같은 이름 목록과 같아야 한다. 서버는 목록에 없는 말을 거부한다.
// 예전에 게임 중 플레이어가 쓰던 빠른 말. 이제 살아 있는 참가자는 채팅하지 않아 화면에는 나오지 않지만, 서버 목록과 맞춰 둔다.
const QUICK_CHATS = [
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
];

// 아웃됐거나 관전 중일 때 보여 주는 빠른 말
const SPECTATOR_CHATS = [
  '🙅 쏘지 마세요!',
  '⏰ 빨리빨리!',
  '🎯 나이스 샷!',
  '😂 ㅋㅋㅋㅋ',
  '😱 헉!',
  '🤝 굿 게임!',
];

// 이모지 하나로 보내는 반응
const REACTIONS = ['👍', '😂', '😱', '😡', '👏'];

function sendQuick(btn, text) {
  btn.disabled = true;
  socket.emit('chat:send', { text }, (res) => {
    btn.disabled = false;
    if (!res || !res.ok) toast((res && res.error) || '메시지를 보내지 못했습니다.');
  });
}

function quickButton(text, className, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.textContent = text;
  if (label) btn.setAttribute('aria-label', label);
  btn.addEventListener('click', () => sendQuick(btn, text));
  return btn;
}

const REACTION_LABELS = { '👍': '좋아요', '😂': '웃겨요', '😱': '놀라워요', '😡': '화나요', '👏': '박수' };
for (const emoji of REACTIONS) {
  $('chat-reactions').insertBefore(quickButton(emoji, 'chat-react-btn', `${REACTION_LABELS[emoji]} 반응 보내기`), $('btn-chat-close'));
}

// 채팅하는 사람은 관전자·아웃된 사람뿐이라 늘 응원·구경 문구를 보여 준다.
function renderQuickChats() {
  const box = $('chat-quick');
  const self = state.room && state.room.players.find((p) => p.id === state.room.you);
  const division = self && self.division;
  const key = `watch:${division || ''}`;
  if (box.dataset.set === key) return;
  box.dataset.set = key;
  box.setAttribute('aria-label', '관전용 빠른 말 (누르면 바로 보내요)');
  // 두 번째 자리에 내 사업부 응원 (server/chat.js의 cheerText와 같은 문구)
  const phrases = [...SPECTATOR_CHATS];
  if (division) phrases.splice(1, 0, `📣 ${division} 화이팅!`);
  box.replaceChildren(...phrases.map((t) => quickButton(t, 'chat-quick-btn')));
  box.scrollLeft = 0;
}

// ---------- 서버 상태 반영 ----------
function render() {
  const room = state.room;
  $('topbar-code').textContent = state.code ? roomLabel(state.code, room ? room.division : state.joinDivision) : '';
  const inGame = Boolean(room) && (room.status === 'choosing' || room.status === 'revealing');
  $('status-panel').hidden = !inGame || state.rulesOpen;
  Sound.setTrack(room ? STATUS_TRACK[room.status] : 'lobby');
  if (!room) {
    renderChatButton();
    return;
  }

  document.querySelectorAll('.host-only').forEach((node) => {
    if (node.id !== 'btn-next') node.hidden = !room.isHost;
  });
  document.querySelectorAll('.guest-only').forEach((node) => {
    if (node.id !== 'next-wait') node.hidden = room.isHost;
  });
  if (room.status !== 'choosing' && $('force-dialog').open) $('force-dialog').close();

  if (room.status === 'revealing') startReveal(room);
  else stopReveal();
  // 연출 단계(state.reveal.phase)가 정해진 뒤에 채팅 권한을 본다.
  // (결과 화면에서 새로고침한 아웃된 참가자도 바로 채팅 줄이 뜨게)
  renderChatButton();

  if (inGame) renderStatusPanel(room);
  if (room.status === 'lobby') renderLobby(room);
  if (room.status === 'choosing') renderRound(room);
  if (room.status === 'revealing') renderReveal(room);
  if (room.status === 'finished') renderEnd(room);

  showScreen(state.rulesOpen ? 'screen-rules' : STATUS_SCREEN[room.status]);
}

socket.on('room:state', (room) => {
  if (room.code !== state.code) return;
  // 게임 단계가 바뀌면 열어 둔 룰 안내를 닫고 새 화면을 보여준다.
  if (state.room && state.room.status !== room.status) state.rulesOpen = false;
  state.room = room;
  render();
});

socket.on('fatal', (message) => goStart(message));

// 같은 플레이어가 다른 탭에서 들어왔다. 이 탭은 자동으로 다시 붙지 않게 연결을 끊는다.
socket.on('session:replaced', () => {
  socket.disconnect();
  stopReveal();
  resetChat();
  state.room = null;
  render();
  showScreen('screen-notice');
});

$('btn-reopen').addEventListener('click', () => location.reload());

// 다시 연결되면(서버 재시작, 네트워크 끊김) 지금 방에 다시 들어간다.
socket.io.on('reconnect', () => {
  if (state.code) enterRoom(state.code);
});

// ---------- 주소에 따라 첫 화면 결정 ----------
function route() {
  const match = location.pathname.match(/^\/room\/([^/]+)\/?$/);
  if (match) {
    enterRoom(decodeURIComponent(match[1]).toUpperCase());
  } else {
    goStart();
  }
}

renderMusicButton();
window.addEventListener('popstate', route);
route();
