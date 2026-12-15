# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

A real-time multiplayer mobile web version of the "드래곤볼(아·막·파)" hand game. Friends in the same room each open a link on their phone, and the server reveals and judges everyone's moves at the same time. All user-facing text and docs are in Korean.

- `prd.md` (v0.2) is the source of truth: game rules in §3, requirements F-01 to F-37, screens S-01 to S-07, and decisions in §10.
- `prompts.md` is the staged build plan (1 skeleton, 2 game rules, 3 UI design, 4 Playwright review, and an optional 5 for fixes). Its "공통 전제" section records decisions that override or clarify the PRD.
- Current state:
  - **Stages 1–3 are done.**
  - **Stage 4 (Playwright review) is in progress.** The E2E suite is in `tests/e2e/`, and the report (`review-report.md`) has not been written yet.
  - Every bug found in the review is fixed: the leak of other players' choices, skill-name validation (see "Player identity" and `judge.js` below), and the ones listed under "Fixed after the stage 4 review".
  - **Added after stage 4 (PRD v0.2, branch `v2`):** the '원' (원기옥) ultimate skill with its own reveal effect, and chat shown as speech bubbles next to each sender's character (F-34 to F-37).

**This branch is v3, the practice version (연습 게임).** It is v2 with one change: nobody picks a division (사업부). A player's name is the name of the avatar they pick (`rooms.avatarName()`, read from `public/avatar-data.js`), and **there is no host-only host (진행만 하기)**: `joinRoom()` rejects `role: 'host'` (and the old `hostOnly: true`) with "연습 게임에는 진행만 하기가 없어요.", `room:enter` always sends `canHostOnly: false`, and the join screen has no `#host-only-option`, so its only role is `#role-player`. The host-only code paths (`playing: false`, `#host-only-notice`) stay but are dormant. **Spectators only through the hidden operator mode (운영자 관전 모드):** tapping the start screen's 氣 orb (`#ki-orb`) 5 times within 3 s toggles it (`OBSERVER_TAPS`, stored in `localStorage` as `dbg.observer`; `renderObserverMode()` shows `#observer-badge` and changes `#practice-title` / `#practice-hint`). While it's on, each practice-room button gets "👀 관전하기" (`.practice-watch`) and `enterRoom(code, { observe: true })` skips the join screen and sends `room:join { role: 'spectator' }`. `MAX_SPECTATORS` is 5 per room (server and `app.js`), counted apart from the 8 players; a spectator is named "관전N", has no avatar, never becomes host, isn't counted in `practiceRooms()`, and sees `#watch-notice` instead of the choice area. The join screen still has no `#role-spectator` option. The gesture is not authentication: anyone who sends `role: 'spectator'` can watch, which is acceptable because a spectator gets nothing a player doesn't. Spectators can use the quick-chat bar like in v2. Every player has `division: null`, so the division-based features stay in the code but never trigger: no `#division-grid`, no "📣 <division> 화이팅!" quick chat. The start screen shows a "🥋 연습 게임" badge.

**Division practice rooms (v3):** the start screen has no 방 만들기 button and no room-code form. It lists the 8 `DIVISIONS` as `.practice-btn[data-practice]` buttons in `#practice-grid`, each opening that division's fixed room.
- **Codes:** `rooms.PRACTICE_CODES`, `PRACTA`…`PRACTH` in `DIVISIONS` order, so the address is `/room/PRACTA`.
- **Creation:** `rooms.openRoom(code)` creates a practice room the first time anyone enters it (`room:enter`, `room:join`, then `scheduleCleanup()`). An empty one is cleaned up like any room and comes back on the next visit.
- **Host:** a practice room has `creatorSecret: null`, so the first person to join becomes host (and plays).
- **Status list:** `room.division` is sent in `publicState()` and in the `room:enter` reply, and the top bar and `#join-room-name` show "<division> 연습방". `practice:list` returns `rooms.practiceRooms()` (division, code, non-left player count, status), shown as ⚪ 비어 있음 / 🟢 N명 대기 중 / 🎮 N명 게임 중 / 🔒 가득 참. It refreshes every 5 s while S-01 is showing (`loadPracticeRooms()`, started from `showScreen()`).
- **`room:create`:** still exists on the server so E2E tests get their own rooms (`page.newRoom()` in `helpers.js`; `createRoom()` and `game.lobby()` use it). Only the `@smoke v3 사업부 연습방` test in `lobby.spec.js` touches the practice rooms. v2 keeps its own branch and Render service (dragonball-v2); v3 deploys as a separate service (`render.yaml` name `dragonball-v3`). Where this file still describes divisions below, read it as v2 behaviour that v3 turns off. E2E `NAMES` in `helpers.js` are the avatar names 강철·노을·번개·해솔·다온·바위·하늬·청풍 (lobby player i picks avatar i).

**This is not the quiz game.** The parent folder's `CLAUDE.md` is about the quiz game, which is built differently: no server, runs from `file://`, a `QUESTIONS` data file, and quiz-content guidelines. None of that applies here, and neither do the quiz `/quiz-*` commands.

## Commands

```bash
npm install                          # one-time setup
npx playwright install chromium webkit   # once, for E2E
npm start                            # server on :3000 (PORT env overrides); prints localhost and LAN URLs
npm test                             # unit tests (node:test): tests/judge.test.js, tests/game.test.js
node --test --test-name-pattern="§3.4-9"     # unit tests whose name matches
npm run test:e2e                     # all Playwright E2E tests (~8 min)
npx playwright test tests/e2e/round.spec.js  # one file
npx playwright test -g "F-15"        # E2E tests whose name matches
npx playwright test --project=android-chrome # skip the iPhone (WebKit) project
node scripts/generate-avatars.js     # regenerate the 20 avatar SVGs + public/avatar-data.js
```

The page can't be opened from `file://`; it needs the server. Timing env vars, for shortening in tests:
- `DBG_REVEAL_MS`: reveal animation length (default 5200; PRD v0.3 F-19 allows about 5.2 s).
- `DBG_LEAVE_GRACE_MS`: how long a disconnected player has before counting as left (default 30 s).
- `DBG_ROOM_TTL_MS`: how long an empty room lasts before deletion (default 30 min).
- `DBG_ROUND_MS`: fixes the round time limit for every round (tests only). Without it the limit depends on how many players are alive (see "Round time limit").
- `DBG_PING_INTERVAL_MS` / `DBG_PING_TIMEOUT_MS`: Socket.IO heartbeat (default 4 s each), which sets how fast a lost phone shows as disconnected.
- `LAN_IP`: force the LAN address used for share links and the QR code when running on a PC.

## Architecture

Server code has three layers. Keep the first two free of sockets and timers so they stay unit-testable.
- **`server/judge.js`:** pure rules. `judge()` resolves one round, and `validateAction()` checks a single choice.
  - `SKILLS` is a frozen object with no prototype. Always read skill names through `parseSkill()` / `parseAction()`: they require a string, apply NFC normalization and trim, and accept only names `SKILLS` itself defines. This stops names like `__proto__` from passing.
  - Inside `judge()`, an unknown skill falls back to '막' (cost 0).
  - **'원' (원기옥, added after the PRD):** cost 5, no target (`ultimate: true`, `attack: false`). It eliminates every other alive player, whatever they chose. A '파' or '에' aimed at a '원' user gets outcome `absorbed`, so the user survives. Two or more '원' users eliminate each other and everyone else, so the round is a draw. `judge()` adds one `{ skill: '원', outcome: 'hit' }` attack per caster per victim.
  - `safeKi()` treats a corrupt ki value as 0.
- **`server/game.js`:** round flow (start, submit and cancel, reveal or force, next round, back to lobby, ranking). It changes the room object and returns `{ ok }` or `{ error }`. It stores only the normalized action, never the raw request.
- **`server/rooms.js`:** the room registry, joining (division, avatar, 8-player and 50-spectator checks), host transfer, and `publicState()`.
  - **No nickname input (PRD v0.4):** everyone picks one of the 8 `DIVISIONS` (사업부) and the server builds the name in `joinRoom()`: a player is named after the division (one player per division, `takenDivisions()`), the host-only host picks no division and is named `HOST_NAME` (`"진행자"`, PRD v0.5), and a pure spectator is `"<division> 관전N"`. `parseDivision()` takes only a listed name (string, NFC, trimmed). `DIVISIONS` is defined twice, here and in `public/app.js`; a unit test checks they match. `addPlayer()` still takes a free nickname and is what unit tests use directly. During play, character cards (status panel, arena cards and their `→`/`←` lines, target buttons) show the 2-letter `DIVISION_SHORT` name via `shortName()` / `shortEl()` (full name in `title`); the join screen, lobby, my-result and ranking keep full names; chat bubble names are shortened too (`"압연 관전1"`).
  - **Three roles** (`room:join { division, avatarId, role }`, `role` = `player` | `spectator` | `host`; the old `hostOnly: true` still means `host`): up to 8 players (`MAX_PLAYERS`), one host-only host, and up to 50 pure spectators (`MAX_SPECTATORS`, `player.spectator`, `spectatorsFull()`), counted separately. Spectators have `playing: false` and no avatar, never become host, and the room creator can't join as one (they use 진행만 하기).
- **`server/chat.js`:** participant chat (speech bubbles). **There is no free-text chat:** `addMessage()` accepts only a phrase from `QUICK_CHATS`, `SPECTATOR_CHATS` or `REACTIONS` (NFC-normalized and trimmed, via `parseQuickChat()`), allows 2 messages per 3 s per player, `SPECTATOR_ROOM_MAX` (6) per 3 s from all spectators together (`room.spectatorChatTimes`) and `ROOM_MAX` (8) per 3 s for the whole room (`room.chatTimes`, load control), and numbers it with `room.chatSeq`.
  - **Who may chat (PRD v0.5, `canChat()`):** only pure spectators and players eliminated in the current game (`inGame && !alive`, during choosing/revealing/finished). Living players, the host-only host, lobby players and late joiners waiting for the next game can't. A player eliminated this round can chat only after the reveal animation (`revealMs`, passed in by `index.js`), so a bubble never spoils the result.
  - **Where the bubble goes (`anchorFor()` → `message.anchorId`):** an eliminated player's own (fallen) character; a spectator's bubble goes on the playing representative of the spectator's division, or `null` (floating) when that division has no player. The three lists are defined twice, here and in `public/app.js`; change both together (a unit test checks they match). Messages are not stored. Per-player send times live in `player.chatTimes`, which `publicState()` never copies.
- **`server/bot.js`:** the nudge bot (진행봇). `nudge(room, now, roundMs)` returns a chat message for the players who haven't chosen yet, or `null`. It nudges at 75% (45 s of 60 s, 15 s of 20 s) and 100% of that round's time limit, then every third of it after, at most `MAX_NUDGES` (5) times per round; `room.nudgeStep` (reset by `game.js` each round) keeps it from repeating. A message has `playerId: 'bot'`, `bot: true` and `targets` (the public IDs being nudged).
- **`server/index.js`:** Socket.IO wiring plus timers (leave grace, room cleanup, the 1-second nudge-bot tick) and the `/qr/:code` SVG endpoint.

How the pieces fit:
- **Player identity: two separate values. Never merge them.**
  - **Secret:** generated in the browser and stored in `localStorage` as `dbg.playerId`. It is sent only as the Socket.IO `auth.playerId` and lives server-side as `socket.data.secret` and `player.secret`. Look it up with `findPlayerBySecret()`. It must never leave the server: `publicState()` copies only allow-listed fields.
  - **Public ID:** `player.id`, a random value generated by the server (`p` + 16 hex characters). This is what `hostId`, targets, results, and the client's `room.you` / `p.id` use. Knowing someone's public ID must not let anyone connect as them, which is how F-15 is protected.
  - **Before the creator joins:** `room.hostId` is `null`, and the creator is recognized by `room.creatorSecret`.
- **Host-only mode (진행만 하기):** the person who will become host can tick "진행만 하기" on the join screen (`hostOnly: true` in `room:join`; `room:enter` sends `canHostOnly` so only they see the option, and the server rejects it from anyone else).
  - That player has `playing: false`, `avatarId: null` and `division: null`, and is not shown in the lobby list or status panel (both list only `playing` players, PRD v0.5).
  - Their join screen hides `#division-fieldset`. They don't count toward the 8-player limit or `MIN_PLAYERS`, `startGame()` never makes them `inGame`, so they can't submit or be targeted, and they're not in the ranking.
  - Count players with `rooms.playingPlayers()` / `isFull()` (server) or `playingCount()` (client), never `room.players.length`.
  - `transferHost()` passes the host only to a `playing` player. The client draws a 🎙️ placeholder for a null avatar in `createAvatar()`.
- **Join screen (S-02):** radio buttons `name="join-role"`: `#role-player`, `#input-host-only` (creator only, inside `#host-only-option`) and `#role-spectator` (everyone else, inside `#role-spectator-option`), then the `#division-grid` buttons (`[data-division]`; for players, divisions already taken are disabled with "참가 중"), then the avatar grid (players only). When 8 players are in, `#role-player` is disabled and spectator is picked. The lobby list and status panel show only playing players (no host-only host, no spectators); `#lobby-spectators` shows the spectator count. Spectators see `#watch-notice` ("채팅을 하며 사업부를 응원해 주세요.") and `#team-block` on S-05. E2E: `page.pickJoin()` / `joinForm(name, avatarIndex, { role })` (a name that isn't a division picks the first free one) and `page.watch(code, division)`; `NAMES` in `helpers.js` is the division list.
- **Screen per room status:** the server owns the room `status`, and the client maps it to a screen (`STATUS_SCREEN` in `public/app.js`): lobby → S-04, choosing → S-05, revealing → S-06, finished → S-07. S-01, S-02 and S-03, plus the "opened in another tab" notice, are local to the client. Every change goes out as `room:state` through `broadcast()`, which calls `publicState()` once per viewer.
- **Socket events use ack callbacks** and reply `{ ok, error }`. Host-only events go through `hostAction()`.
  - `room:enter`: a member is reattached (F-06). `room:leave` (sent by `goStart()`) detaches the socket from its room without disconnecting. A non-member joins the `watch:<code>` socket room, where `room:avatars` keeps the join screen's taken-avatar list live.
  - `round:submit` and `round:cancel` carry `round`, so late requests for an earlier round are rejected.
  - **Chat (F-34~F-37):** `chat:send { text }` works only for a socket attached to the room whose player passes `chat.canChat()` (spectators and eliminated players; not people still on the join screen). The server sends `chat:message { code, message }` to the Socket.IO room; there is no history.
    - There is no chat window and no text input. The quick-chat bar (`<aside id="chat-bar">`) is shown at the bottom by default whenever the client's `canChat()` (same rule as the server's) allows the viewer to chat; otherwise it and the 💬 button are hidden. Row 1 is the `REACTIONS` emoji buttons plus ✕ (hide); row 2 is the phrase buttons. The 💬 top-bar button and ✕ toggle it, and the choice is stored in `localStorage` as `dbg.chatBar` (`setChatOpen()`; `applyChatOpen()` only shows or hides, e.g. when leaving a room, without changing the stored choice). While it's open, `body.chat-open` lifts `.sticky-actions` above it.
    - Each message shows as a speech bubble next to the `anchorId` character for 4–9 s (`showBubble()`), labelled with the sender's short name. One bubble per anchor (a new one replaces it) and at most `MAX_BUBBLES` (10) on screen, oldest dropped first. Bubbles live in the fixed, `pointer-events: none` layer `#chat-bubbles` and `layoutBubbles()` repositions them every animation frame while any are showing, so they survive re-renders and scrolling.
    - **Quick chat:** `renderQuickChats()` fills `#chat-quick` with `SPECTATOR_CHATS` (everyone who can chat is watching). `QUICK_CHATS` is no longer shown but still accepted by the server and kept in sync. `SPECTATOR_CHATS` is now 🙅 쏘지 마세요! · ⏰ 빨리빨리! · 🎯 나이스 샷! · 😂 ㅋㅋㅋㅋ · 😱 헉! · 🤝 굿 게임!, and the client inserts "📣 <own division> 화이팅!" second (`chat.cheerText()`; the server accepts a cheer only for the sender's own division). Tapping a button sends it with `chat:send`. The row scrolls sideways inside itself, never the page.
    - **Emoji reactions** (`REACTIONS`) show as a larger, shorter bubble (`.is-emoji`, 3 s).
    - **Nudge bot bubbles** (`.is-bot`) have no anchor, so they float at the top with the name 🤖 진행봇.
    - Bubbles find the character through `data-chat-anchor="<public ID>"`, which `chatAnchor()` adds to avatars in the lobby list, status panel, reveal arena and ranking. Search order: the current screen, then the status panel. If none is visible (rules screen, scrolled out of the status list), the bubble floats at the top with the nickname (`.is-floating`). Add `chatAnchor()` to any new place that shows a player's avatar.
- **Round time limit (added after the PRD; per round since PRD v0.7):** `game.js` sets `room.roundStartedAt` and `room.roundMs = roundLimitMs(alive count)` when a round starts choosing: 5+ alive 60 s, 4 alive 40 s, 3 alive 30 s, 2 alive 20 s. `index.js`'s `roundMsOf()` uses `DBG_ROUND_MS` instead when set. `broadcast()` sends `roundMs`, `roundElapsedMs` and `roundKey` (the round's start time, so a new game's round 1 resets the timer), and the client's `syncRoundTimer()` fixes a `performance.now()` deadline once per round, so every phone shows the same time (keyed by round, code and `roundKey`). **Running out of time never advances the round:** the timer shows "시간 초과", players can still choose, and only the host's 결과 확인 / 강제 진행 moves on. In the last quarter of the limit (at most 10 s; 60 s gets 10 s, 20 s gets 5 s) it changes text and icon too, not just color.
- **Vibration (added after the PRD):** `vibrate()` in `app.js` uses `navigator.vibrate` where it exists (Android; iPhone Safari has none). At the reveal's impact phase, `myImpact()` gives a strong buzz if the viewer was hit and a short one if an attack they fired or that targeted them was blocked, dodged, clashed, overpowered or absorbed. A nudge-bot message whose `targets` include the viewer gives a double buzz.
- **Leaving (F-29):**
  - **Disconnect:** the player is marked `connected: false`, and the leave grace timer starts. After it expires, the player is marked `left`, and the host passes to the earliest-joined connected player.
  - **Removal:** in the lobby, a left player is removed right away. During a game, the seat stays, and the host can use 강제 진행. Left players are dropped at the next new game or return to the lobby.
  - **Reconnect:** a player who comes back, even after being marked `left`, gets the seat back.
  - **Same secret in a second tab:** the newer tab takes the seat, and the older tab gets `session:replaced`.
- **Reveal sync (F-18, F-19):** the reveal timing comes from the server.
  - The server sends `revealMs` and `revealElapsedMs`. The client plays `REVEAL_PHASES` (count3/2/1, skills, attacks, impact, outs; built from `REVEAL_PHASE_MS`, ms at the default 5200: 585 per countdown number, then 900/810/900/835, scaled to the actual `revealMs`) from that offset, keyed by `lastResult.revealedAt`, so a broadcast never replays the reveal and a page reloaded mid-reveal resumes where it was.
  - `round:next` is refused until `revealMs` has passed.
  - During the animation, `displayedPlayers()` shows the ki and alive state from before the reveal, so the status bar can't spoil the result.
  - `renderArena()` is derived from the current phase alone and is rebuilt on every render. The flying effects from `launchProjectiles()` live in a separate `#arena-fx` layer and fire only when a phase is entered live. With `prefers-reduced-motion`, the flying effects are skipped, but every label and the caption still appear.
  - **Timelines:** `runTimeline(timeline, startedAt)` drives `state.reveal.phase`; a timeline is `{ total, phases }`, and `phaseMs()` gives one phase's length (used for the projectile and genki-charge durations).
  - **The result stays until the host moves on (PRD v0.5):** nothing advances on a timer; S-06 stays (caption = OUT line, my-result card, arrows) until the host presses 다음 라운드. The slow replay and the visible round summary box were removed; `#reveal-summary` is kept only as an `.sr-only` text summary for screen readers (F-20).
  - **My result (`myResult()` / `renderMyResult()`):** once the reveal is done, `#my-result` at the top of S-06 says what happened to the viewer (out and by whom, whom they hit, what they blocked, dodged or clashed). Hidden for viewers who weren't in the round. Names get '님' so Korean particles stay correct.
  - **Polygon layout (`layoutArena()` / `arenaLayout()`):** the arena puts the round's players on the vertices of a regular polygon (2 = top and bottom, 3 = triangle, 4 = diamond, 5 = pentagon, …), on an ellipse stretched just enough that no two cards overlap (`minRadiusY()`). A viewer who is playing sits at the bottom (`.is-me`, with a '나' tag) and the rest follow clockwise in join order; for spectators the first player is at the top. If the vertex-at-bottom layout gets too tall (8 players), it turns half a step. Card height is measured once per render and every card always has the same rows (two lines: `→ target`, `← attacker의 skill`, padded with `.arena-line-empty`), so cards don't move between phases. The outcome pill (`.impact-list`) and OUT stamp overlay the avatar. From `ARENA_COMPACT_FROM` (7) players, cards are `.is-compact`: smaller (70px, 40px avatar) with one line (`← attacker` if attacked, else `→ target`). DOM order stays in join order. `tests/e2e/arena-layout.spec.js` checks overlap and position for 2–8 players and writes `screenshots/arena-*`.
  - **Wide screens (projector, added after the PRD):** when the host shows the game on a laptop through a projector, the round and result screens must fit without scrolling. Under `@media (min-width: 1024px) and (min-aspect-ratio: 5/4)` (the same query as `WIDE_STAGE` in `app.js`), `body[data-screen]` (set by `showScreen()`) widens `--content` to 1100px on `screen-round` and `screen-reveal`, so all 8 status cards fit in one row and `.arena-cards` drops its 520px cap. `layoutArena()` then caps the ellipse's `ry` so the arena, the caption and the 다음 라운드 button fit in `innerHeight` (`WIDE_STAGE_BOTTOM` = 150 px reserved below the arena), but never below `minRadiusY()`. Phones are unchanged. In v3 this is used by the operator's spectator view (운영자 관전 모드) on a laptop sent to a projector over HDMI; on a wide screen the quick-chat bar starts closed (`renderChatButton()`: open only if `dbg.chatBar` is `on`), so it doesn't cover the arena. `observer-wide.spec.js` checks 1366×768, 1024×768 and 1920×1080 from a spectator's screen.
  - **Arrows (`drawArrows()`):** from the impact phase on, `#arena-lines` (SVG, behind the cards) draws a slightly curved arrow from the edge of the attacker's card to the edge of its target's card (`cardRect()` / `edgePoint()`), with the outcome icon near its middle (`t = 0.45`, so the head isn't hidden when cards are close; a clash is one straight line with ⚡; '원' gets none). A successful attack (`hit`) is a solid line; every failed one (blocked, dodged, clash, overpowered, absorbed) gets `.arrow-failed` and a dotted line. A '파' eaten by '에' (`overpowered`) stops halfway, with ❌ and no arrowhead. Cards have a dark background so lines never run through their text. The `.impact-from` line names the most important incoming attack (`IMPACT_PRIORITY`) plus `외 N`. Redrawn on every render and on resize. `#arena-fx` and `#reveal-stage` sit above the cards (z-index 2 and 3).
  - **'파' eaten by '에' (`overpowered`):** `launchProjectiles()` stops that '파' where the two shots meet (the midpoint, at the same eased progress via `bezierProgress()` / `eatenKeyframes()`) and fades it out; the '에' flies on to its target.
  - **원기옥 effect:** `chargeGenki()` grows a `.genki-orb` above the caster when the skills phase starts; `launchGenki()` (called from `launchProjectiles()`) drops it onto the arena centre and ends in `genkiBlast()` (flash and shock rings). `renderReveal()` toggles `.is-genki` / `.is-genki-impact` on `#arena` and shows `.genki-banner` during the attacks phase, all derived from the phase. Sounds: `genkiCharge`, `genkiLaunch`, `genkiBoom` in `audio.js`.
- **Shared links and the QR code use `shareOrigin(headers)`** in `index.js`, never `localhost`, so other devices can open them:
  - `PUBLIC_URL` env if set;
  - otherwise the address the request came in on (honoring `X-Forwarded-Host` / `-Proto` from a host or tunnel);
  - otherwise, when opened on `localhost`, `LAN_ORIGIN` (the LAN IP).
  It's computed per socket and sent as `room.shareOrigin`, so LAN and internet users each get a link that works for them.
- **Deploying to the internet:** `render.yaml` (Render Blueprint) runs `npm ci --omit=dev` and `node server/index.js`, with `/healthz` as the health check. Rooms live in memory, so run exactly one instance; a restart drops every room. `MAX_ROOMS` (default 500) caps room creation, and Socket.IO's `maxHttpBufferSize` is 16 KB.
- **Features that need a secure context:** phones reach the server over plain `http://<LAN IP>`, which is not a secure context. Don't use `crypto.randomUUID` or rely on `navigator.clipboard`; use `getRandomValues` and the `execCommand('copy')` fallback, as `app.js` already does.
- **Absolute asset paths:** `public/index.html` loads `/style.css`, `/avatar-data.js`, `/audio.js` and `/app.js` by absolute path, because the same page is also served at `/room/:code`.
- **`SKILLS` is defined twice,** in `server/judge.js` and in `public/app.js`, which uses it for display only. Change both together. Both mark '원' with `ultimate: true`; on the client that makes it a gold button (`.skill-btn-ultimate`, same size as the others, in 순파's old slot) and hides the target picker. Each skill button shows the short `effect` (`.skill-effect`, e.g. '기 +1 모으기', '공격(에·파) 피하기') on one line and, for skills that cost ki, "기 N개 소모" (`.skill-cost`; "🔒 기 N개 필요" when the viewer lacks the ki) on the next; '아' and '막' (cost 0) have no cost line.
- **Avatars:** `scripts/generate-avatars.js` generates `public/avatars/char-XX.svg` and `public/avatar-data.js` (the global `AVATARS`, with names). Don't edit the output; change the script and rerun it. Keep the characters original: no spiky hair and no orange gi.
- **Music (`public/audio.js`, global `Sound`):** all sound is synthesized with the Web Audio API, with no audio files. The `AudioContext` is created on the first `pointerdown` or `keydown` (F-33). `STATUS_TRACK` in `app.js` picks the track for each room status. The on/off setting is stored in `localStorage` as `dbg.music`. Sound effects are in `SFX`; '원' uses `genkiCharge`, `genkiLaunch` and `genkiBoom` instead of the usual attack sounds.
- **Font:** the server serves the Pretendard font from `node_modules/pretendard` at `/fonts/pretendard`, so it works on a Wi-Fi network with no internet. Record any new asset in `CREDITS.md`.
- **Headings:** the page's only `<h1>` is a visually hidden one in the top bar. Every screen title, including the start screen's, is an `<h2>`; `showScreen()` focuses it.

## Rules that are easy to break

- **Fairness (F-15, §7):** before the reveal, never send another player's `action` (skill or target) to any client, in any form. The same goes for any player's secret. All state goes out through `publicState(room, viewerPublicId)`. Only `submitted` is public, and viewers get their own choice back as `myAction`. `lastResult` is sent only while the status is revealing or finished.
- **Judging happens only on the server, and the server trusts no client request.** It rejects:
  - unknown or non-string skill names;
  - skills the player lacks ki for (including '원' below 5 ki);
  - a target sent with a skill that takes none ('아', '막', '순', '원');
  - attacks on yourself or on an eliminated player, and targets that aren't strings;
  - actions from eliminated players or spectators;
  - host-only actions sent by someone who is not the host;
  - actions for a round that has already been revealed;
  - chat from a socket not attached to the room, chat that is not exactly one of the allowed phrases or reactions (free text, HTML, empty, not a string), and more than 2 messages per 3 s.

  Judging must run only once per round, even if "결과 확인" is pressed twice or by two people at once.
- **Rule details that are easy to get wrong** (§3.2–3.3, plus '원'):
  - The +1 ki from '아' is added after judging, so it cannot be spent in the same round.
  - An attack spends its ki even if it is blocked.
  - '파' and '에' cancel each other only when the two players aimed at each other.
  - '에' does not defend against a '파' from anyone other than the player it targets.
  - **There is no '순파' (removed in PRD v0.6).** `SKILLS` is 아·막·파·에·순·원, in that order, and '원' takes 순파's old slot on the skill grid (end of the second row, same size as the others). '순' dodges both '파' and '에'; only '원' gets through it. A '순파' request is rejected as an unknown skill.
  - Attacks are simultaneous: an attacker eliminated in the same round still lands their attack.
  - If everyone left is eliminated in the same round, the game is a draw.
  - '원' cannot be blocked or dodged, absorbs attacks aimed at its user, and two '원' in one round means everyone is out (draw).
  - **'막' at most twice in a row (PRD v0.8):** `player.blockStreak` counts consecutive '막' (forced '막' included) and resets on any other skill and at a new game. `validateAction()` rejects a third '막' (`MAX_BLOCK_STREAK`, defined in `judge.js` and `app.js`). A forced player already at 2 gets '아' instead of '막'. Only the viewer's own count goes out (`publicState().myBlockStreak`); the 막 button shows `.skill-streak` "연속 사용 N/2"; at 2/2 it is disabled with "⏸️ 연속 사용 2/2" and `.is-resting` (solid red border, stripes), which must stay visibly different from the ki lock `.is-lacking` (dashed, grey, 🔒). A pure spectator also gets `teamBlock { playerId, streak }` for the playing player of the spectator's own division (shown in `#team-block` on S-05 as "🛡️ <division> 막기 연속 사용 N/2", plus ⏸️ at 2/2); nobody else's count is ever sent.
- **PRD conflicts already resolved:**
  - F-17 (the host can force progress, and anyone who has not chosen counts as '막') overrides §10 #6.
  - Room codes are at least 6 characters, generated with `crypto`, and avoid look-alike characters such as 0/O and 1/I/L. The PRD's `AB12` is only an example.
- Render user text with `textContent`, never `innerHTML`. This includes chat messages.
- **Copyright (§8, F-31):** do not use the original Dragon Ball images, characters, logo, fonts or music. Avatars are 20 original SVG martial-artist characters, and music is self-made (Web Audio API) or CC0. Record every asset's source and license in `CREDITS.md`.
- **Mobile first:**
  - no horizontal scroll at 360px width;
  - touch targets at least 44×44px;
  - never show a state by color alone;
  - music starts only after the user's first tap, because of autoplay restrictions;
  - at 420px or narrower, the top-bar buttons (music, chat, rules) show only their icons, and the label stays for screen readers. With the 💬 button added, the labels wrap at 360px otherwise.

## Fixed after the stage 4 review

Each of these had a failing E2E test that now passes; keep the behavior:
- **The creator leaves before joining:** when the creator's join-screen socket goes away and the room still has no host, `creatorGone()` in `index.js` calls `ensureHost()`, which gives the host to the earliest-joined connected playing player. On a disconnect it waits `LEAVE_GRACE_MS` (the creator may only be reloading); on an explicit `room:leave` it runs at once.
- **Leaving with the browser's back button:** `goStart()` in `app.js` sends `room:leave` when it leaves a room screen. The server's `detach()` (shared with `disconnect`, and called when a socket moves to another room) marks the player disconnected and starts the leave grace timer. Going forward again re-enters through `room:enter` and gets the seat back.
- **Invisible nicknames:** `normalizeNickname()` in `rooms.js` strips control and format characters (keeping the emoji ZWJ), Hangul fillers and the braille blank, collapses whitespace, and rejects a name with nothing visible left. Duplicate checks use the cleaned name.
- **Slow disconnect detection:** `new Server()` uses `pingInterval` 4 s and `pingTimeout` 4 s (`DBG_PING_INTERVAL_MS` / `DBG_PING_TIMEOUT_MS` override), so a dead phone shows as "연결 끊김" within about 8 s.
- **Choice of LAN address:** `lanAddress()` skips virtual adapters (WSL, Hyper-V, VirtualBox, VMware, Docker, VPN) and prefers 192.168.x, then 10.x, then 172.16–31.x. The `LAN_IP` env var overrides it.
- **Favicon:** `index.html` has an inline SVG icon, so browsers don't request `/favicon.ico` (a 404 that newer Chromium logs as a console error, which fails the E2E fixture).

## Testing

- **Unit tests (`node:test`):**
  - Divisions, roles and the spectator limit in `tests/rooms.test.js`.
  - Rules: every example in §3.4 (including '원' examples 13–15), the full attack × defense table, ki math, the '원' cases, and skill-name and ki hardening (`__proto__`, NaN ki).
  - Round flow in `game.js`, plus the check that secrets never appear in `publicState()`.
  - Chat validation (quick phrases only, server and client lists match) and rate limiting in `chat.js` (in `tests/game.test.js`); who may chat, bubble anchors and the room-wide cap in `tests/rooms.test.js`.
  - The nudge bot's timing, targets and limits in `tests/bot.test.js`.
  - Add a judge test for any rule change.
- **E2E (`tests/e2e/`, Playwright):**
  - **Servers:** `playwright.config.js` starts two:
    - `:3310` "FAST", with reveal 1.2 s, grace 2.5 s and room TTL 3 s;
    - `:3311` "REAL", with default timings, used for F-19 timing and cross-device sync;
    - `:3312` "TIMER" (`TIMER` in `helpers.js`), like FAST but with a 6 s round limit, used only by `timer-vibe.spec.js` so nudge-bot bubbles don't show up in other tests.
  - **Projects:** `android-chrome` (Pixel 7) runs every test. `iphone-safari` (iPhone 13 on WebKit) runs only tests tagged `@smoke`.
  - **`helpers.js`** provides a `game` fixture:
    - `game.player()` creates one browser context per player, each with its own `localStorage` and secret.
    - `game.lobby(n)`, `game.start()`, `game.round()`, `game.next()` and `game.charge()` drive a game.
    - Each page gets helpers: `page.pid` (the public ID), `page.choose()`, `page.emitAck()` for raw socket requests, and `page.frames_`, which records received WebSocket frames from before connect.
    - The fixture fails any test that logs a console or page error. `game.allowErrors` takes regexes, and is meant for noise the tool itself causes (for example, going offline).
  - **Screenshots:** `ui.spec.js` writes them to `screenshots/` at 360, 768 and 1440 px, and runs axe on each.
  - **`reveal-help.spec.js`:** the my-result card for each kind of player, arrows and attribution, that the result screen stays until the host moves on (no replay button, no summary box), and the reveal phase lengths.
  - **`timer-vibe.spec.js`:** the round timer, the nudge bot (and that time-out doesn't advance the round), quick chat (spectators only), emoji reactions, chat after being eliminated, and vibration (it replaces `navigator.vibrate` with a recorder).
  - **`genki-chat.spec.js`:** '원' judging, its reveal effect (also with reduced motion), and the chat bubbles. The bubble test checks that a bubble sits right above or below the sender's `[data-chat-anchor]` avatar.
- **Selector gotcha:** `data-skill` also appears on the rules screen's cards and example chips. Select skill buttons with `.skill-btn[data-skill="파"]`, and target buttons with `[data-target="<public ID>"]`.
- **Waiting on reveal phases:** use `waitForFunction(() => state.reveal.phase === '…', null, { polling: 30 })`. The default `requestAnimationFrame` polling stalls in background pages, and `expect().toHaveText` polling can miss the 0.6-second countdown steps.
  - Read everything you need from one phase in a single `page.evaluate()`. Don't put a screenshot between two phase waits: a full-page screenshot with 8 players takes over a second, longer than the 0.63-second attacks phase, so the next wait never matches and the test hangs until its timeout.
  - To screenshot every phase, freeze that page's clock as `ui.spec.js` does: `page.clock.install()` and `pauseAt()` before revealing, then `advanceToPhase()` (`clock.runFor(50)` steps) per phase, and `clock.resume()` afterwards.
- **Environment limits:**
  - Playwright's Windows build of WebKit has no Web Audio; the audio test detects this and only checks for errors.
  - WebKit is slow here. Its cross-device timing numbers are not reliable, so confirm them on real phones.
  - In the Linux Codespace, WebKit can't launch ("Host system is missing dependencies"), so every `iphone-safari` test fails right away. Install the libraries with `sudo npx playwright install-deps webkit`, or skip the project with `--project=android-chrome`.
  - With the default 4 workers, the timing tests on this small machine (F-18 spread under 300 ms, reveal phase order, the 8-player and screenshot tests) can fail from load alone. Rerun a failure alone with `--workers=1` before treating it as a bug.
- **Leftover servers:** start servers by hand with `node server/index.js`, not `npm start`. Stopping a background task that `npm` or `npx` launched can leave Node holding ports 3000, 3310 or 3311. Check the ports before rerunning.
