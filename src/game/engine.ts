import {
  ALL_ITEMS,
  GameState,
  ItemType,
  Player,
  RoomView,
  SfxType,
  Shell,
} from './types';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
export const INITIAL_HP = 4;
export const MAX_HP = 4;
export const MAX_ITEMS = 6;
export const ITEMS_PER_LOAD = 2;
export const LOAD_CHAMBER_MS = 3000;
export const SHOT_RESULT_MS = 2000;

export type RngFn = () => number;

/**
 * Default cryptographically strong uniform RNG in [0, 1), falling back to Math.random.
 */
export function defaultRng(): number {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buf);
    return buf[0] / 4294967296;
  }
  return Math.random();
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  fatal?: boolean;
}

function sanitizeName(name: string, fallback: string): string {
  const trimmed = name.trim().slice(0, 12);
  return trimmed || fallback;
}

function pushEvent(state: GameState, text: string): void {
  state.lastEventText = text;
  state.eventLog = [...state.eventLog, text].slice(-3);
}

function emitSfx(state: GameState, type: SfxType): void {
  state.sfxSeq += 1;
  state.sfx = { type, seq: state.sfxSeq };
}

function randomInt(min: number, max: number, rng: RngFn): number {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function shuffle<T>(items: T[], rng: RngFn): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function isActiveParticipant(player: Player | undefined): player is Player {
  return Boolean(player && player.alive && !player.waiting);
}

function findNextAliveIndex(players: Player[], fromIndex: number): number {
  const count = players.length;
  for (let offset = 1; offset <= count; offset += 1) {
    const idx = (fromIndex + offset) % count;
    if (isActiveParticipant(players[idx])) {
      return idx;
    }
  }
  return fromIndex;
}

function ensureCurrentTurnAlive(state: GameState): void {
  if (state.players.length === 0) return;
  if (!isActiveParticipant(state.players[state.currentTurnIndex])) {
    state.currentTurnIndex = findNextAliveIndex(state.players, state.currentTurnIndex);
  }
}

export function createInitialState(
  roomCode: string,
  hostId: string,
  hostName: string,
): GameState {
  const cleanName = sanitizeName(hostName, '房主');
  return {
    roomCode,
    hostId,
    phase: 'LOBBY',
    players: [
      {
        id: hostId,
        name: cleanName,
        alive: true,
        online: true,
        waiting: false,
        hp: INITIAL_HP,
        maxHp: MAX_HP,
        cuffed: false,
        items: [],
      },
    ],
    currentTurnIndex: 0,
    chamber: [],
    roundLoadSummary: { live: 0, blank: 0 },
    sawedOff: false,
    cuffsUsedThisTurn: false,
    privatePeek: {},
    lastShot: null,
    winnerId: null,
    sfxSeq: 0,
    lastEventText: `${cleanName} 创建了房间 ${roomCode}`,
    eventLog: [`${cleanName} 创建了房间 ${roomCode}`],
    roundNumber: 0,
  };
}

export function joinPlayer(
  state: GameState,
  playerId: string,
  name: string,
): ActionResult {
  const existing = state.players.find((p) => p.id === playerId);
  if (existing) {
    const wasOffline = !existing.online;
    existing.online = true;
    if (state.phase === 'LOBBY') {
      existing.name = sanitizeName(name, existing.name);
    }
    if (wasOffline && state.phase !== 'LOBBY') {
      pushEvent(
        state,
        existing.waiting
          ? `🔌 ${existing.name} 重新连接回到观战席`
          : `🔌 ${existing.name} 重新连接回到牌桌`,
      );
    }
    return { ok: true };
  }

  if (state.players.length >= MAX_PLAYERS) {
    return { ok: false, error: '房间人数已满（最多 4 人）', fatal: true };
  }

  const isWaiting = state.phase !== 'LOBBY';
  const cleanName = sanitizeName(name, `玩家${state.players.length + 1}`);
  state.players.push({
    id: playerId,
    name: cleanName,
    alive: true,
    online: true,
    waiting: isWaiting,
    hp: INITIAL_HP,
    maxHp: MAX_HP,
    cuffed: false,
    items: [],
  });
  pushEvent(
    state,
    isWaiting ? `👀 ${cleanName} 进入房间观战候场` : `➕ ${cleanName} 加入了房间`,
  );
  return { ok: true };
}

export function kickPlayer(
  state: GameState,
  actorId: string,
  targetId: string,
): ActionResult {
  if (actorId !== state.hostId) {
    return { ok: false, error: '只有房主可以移出玩家' };
  }
  if (state.phase !== 'LOBBY') {
    return { ok: false, error: '仅在大厅阶段可移出玩家' };
  }
  if (targetId === state.hostId) {
    return { ok: false, error: '不能移出房主自己' };
  }
  const idx = state.players.findIndex((p) => p.id === targetId);
  if (idx === -1) {
    return { ok: false, error: '玩家不在房间中' };
  }
  const [removed] = state.players.splice(idx, 1);
  pushEvent(state, `🚫 ${removed.name} 已被房主移出房间`);
  return { ok: true };
}

export function leavePlayer(
  state: GameState,
  actorId: string,
  playerId: string,
): ActionResult {
  if (actorId !== playerId) {
    return { ok: false, error: '无权替其他玩家退出' };
  }
  if (playerId === state.hostId) {
    return { ok: false, error: '房主无法通过此操作退出房间' };
  }
  const idx = state.players.findIndex((p) => p.id === playerId);
  if (idx === -1) {
    return { ok: false, error: '玩家不在房间中' };
  }
  const player = state.players[idx];
  if (state.phase !== 'LOBBY' && !player.waiting) {
    return { ok: false, error: '对局进行中无法直接退出占位' };
  }
  state.players.splice(idx, 1);
  if (idx < state.currentTurnIndex) {
    state.currentTurnIndex = Math.max(0, state.currentTurnIndex - 1);
  }
  pushEvent(state, `👋 ${player.name} 退出了房间`);
  return { ok: true };
}

export function setPlayerOnline(
  state: GameState,
  playerId: string,
  online: boolean,
): boolean {
  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.online === online) return false;
  player.online = online;
  if (!online && state.phase !== 'LOBBY') {
    pushEvent(state, `⚠️ ${player.name} 暂时掉线`);
  }
  return true;
}

export function enterLoadChamber(state: GameState, rng: RngFn = defaultRng): void {
  state.roundNumber += 1;

  const total = randomInt(2, 8, rng);
  const liveCount = randomInt(1, total - 1, rng);
  const blankCount = total - liveCount;

  const shells: Shell[] = [
    ...Array<Shell>(liveCount).fill('LIVE'),
    ...Array<Shell>(blankCount).fill('BLANK'),
  ];

  state.chamber = shuffle(shells, rng);
  state.roundLoadSummary = { live: liveCount, blank: blankCount };
  state.sawedOff = false;
  state.privatePeek = {};
  state.lastShot = null;

  for (const player of state.players) {
    if (!isActiveParticipant(player)) continue;
    for (let i = 0; i < ITEMS_PER_LOAD; i += 1) {
      if (player.items.length < MAX_ITEMS) {
        const item = ALL_ITEMS[Math.floor(rng() * ALL_ITEMS.length)] as ItemType;
        player.items.push(item);
      } else {
        // Consume rng consistently even if item overflows cap
        rng();
      }
    }
  }

  ensureCurrentTurnAlive(state);
  state.phase = 'LOAD_CHAMBER';
  emitSfx(state, 'LOAD');
  let moodTag = '';
  if (total === 2) {
    moodTag = '（两发定生死！）';
  } else if (blankCount === 1) {
    moodTag = '（高危满膛！）';
  } else if (liveCount === 1) {
    moodTag = '（极限拆弹！）';
  }
  pushEvent(
    state,
    `🔫 第 ${state.roundNumber} 轮装弹：🔴×${liveCount}  ⚪×${blankCount}${moodTag}`,
  );
}

export function startGame(
  state: GameState,
  actorId: string,
  rng: RngFn = defaultRng,
): ActionResult {
  if (actorId !== state.hostId) {
    return { ok: false, error: '只有房主可以开始对局' };
  }
  if (state.phase !== 'LOBBY' && state.phase !== 'OVER') {
    return { ok: false, error: '当前阶段无法开始对局' };
  }
  if (state.players.length < MIN_PLAYERS || state.players.length > MAX_PLAYERS) {
    return { ok: false, error: '需要 2~4 名玩家才能开始对局' };
  }

  for (const player of state.players) {
    player.alive = true;
    player.waiting = false;
    player.hp = INITIAL_HP;
    player.maxHp = MAX_HP;
    player.cuffed = false;
    player.items = [];
  }

  state.currentTurnIndex = 0;
  state.roundNumber = 0;
  state.winnerId = null;
  state.cuffsUsedThisTurn = false;
  state.lastShot = null;
  state.sawedOff = false;
  state.privatePeek = {};

  enterLoadChamber(state, rng);
  return { ok: true };
}

export function returnToLobby(
  state: GameState,
  actorId: string,
): ActionResult {
  if (actorId !== state.hostId) {
    return { ok: false, error: '只有房主可以返回大厅' };
  }
  if (state.phase === 'LOBBY') {
    return { ok: false, error: '当前已在组队大厅' };
  }

  state.phase = 'LOBBY';
  state.currentTurnIndex = 0;
  state.chamber = [];
  state.roundLoadSummary = { live: 0, blank: 0 };
  state.sawedOff = false;
  state.cuffsUsedThisTurn = false;
  state.privatePeek = {};
  state.lastShot = null;
  state.winnerId = null;
  state.roundNumber = 0;
  state.sfx = undefined;

  for (const player of state.players) {
    player.alive = true;
    player.waiting = false;
    player.hp = INITIAL_HP;
    player.maxHp = MAX_HP;
    player.cuffed = false;
    player.items = [];
  }

  const resetMsg = '🔄 房主已将房间重置回组队大厅';
  state.lastEventText = resetMsg;
  state.eventLog = [resetMsg];
  return { ok: true };
}

export function finishLoadChamber(state: GameState): boolean {
  if (state.phase !== 'LOAD_CHAMBER') return false;
  ensureCurrentTurnAlive(state);
  state.phase = 'PLAYING';
  const current = state.players[state.currentTurnIndex];
  if (current) {
    pushEvent(state, `🎯 轮到 ${current.name} 行动`);
  }
  return true;
}

export function useItem(
  state: GameState,
  actorId: string,
  itemIndex: number,
  targetId?: string,
  rng: RngFn = defaultRng,
): ActionResult {
  if (state.phase !== 'PLAYING') {
    return { ok: false, error: '当前阶段不能使用道具' };
  }
  const actor = state.players[state.currentTurnIndex];
  if (!isActiveParticipant(actor) || actor.id !== actorId) {
    return { ok: false, error: '当前不是你的回合' };
  }
  if (itemIndex < 0 || itemIndex >= actor.items.length) {
    return { ok: false, error: '道具不存在' };
  }

  const item = actor.items[itemIndex];

  switch (item) {
    case 'MAGNIFIER': {
      if (state.chamber.length === 0) {
        return { ok: false, error: '弹仓已空' };
      }
      actor.items.splice(itemIndex, 1);
      state.privatePeek[actorId] = state.chamber[0];
      emitSfx(state, 'ITEM');
      pushEvent(state, `🔍 ${actor.name} 使用了放大镜，悄悄查看了枪膛`);
      return { ok: true };
    }

    case 'BEER': {
      if (state.chamber.length === 0) {
        return { ok: false, error: '弹仓已空' };
      }
      actor.items.splice(itemIndex, 1);
      const ejected = state.chamber.shift()!;
      state.privatePeek = {};
      const shellLabel = ejected === 'LIVE' ? '🔴 实弹' : '⚪ 空包弹';
      emitSfx(state, 'ITEM');
      pushEvent(state, `🍺 ${actor.name} 喝下啤酒，退掉了 ${shellLabel}`);

      if (state.chamber.length === 0) {
        state.sawedOff = false;
        enterLoadChamber(state, rng);
        pushEvent(
          state,
          `🍺 ${actor.name} 退掉了最后一发（${shellLabel}），重新装弹并继续行动`,
        );
      }
      return { ok: true };
    }

    case 'SAW': {
      if (state.sawedOff) {
        return { ok: false, error: '枪管已锯短，不能重复使用' };
      }
      actor.items.splice(itemIndex, 1);
      state.sawedOff = true;
      emitSfx(state, 'ITEM');
      pushEvent(state, `🪚 ${actor.name} 锯短了枪管！下一发实弹伤害 ×2`);
      return { ok: true };
    }

    case 'CIGARETTE': {
      if (actor.hp >= actor.maxHp) {
        return { ok: false, error: '血量已满，无需使用香烟' };
      }
      actor.items.splice(itemIndex, 1);
      actor.hp = Math.min(actor.maxHp, actor.hp + 1);
      emitSfx(state, 'ITEM');
      pushEvent(state, `🚬 ${actor.name} 抽了根香烟，回复 1 点血量`);
      return { ok: true };
    }

    case 'INVERTER': {
      if (state.chamber.length === 0) {
        return { ok: false, error: '弹仓已空' };
      }
      actor.items.splice(itemIndex, 1);
      const next = state.chamber[0];
      state.chamber[0] = next === 'LIVE' ? 'BLANK' : 'LIVE';
      const actorPeek = state.privatePeek[actorId];
      state.privatePeek = {};
      if (actorPeek) {
        state.privatePeek[actorId] = actorPeek === 'LIVE' ? 'BLANK' : 'LIVE';
      }
      emitSfx(state, 'ITEM');
      pushEvent(state, `🔄 ${actor.name} 启动逆转器，反转了当前子弹`);
      return { ok: true };
    }

    case 'HANDCUFFS': {
      if (state.cuffsUsedThisTurn) {
        return { ok: false, error: '本回合已使用过手铐' };
      }
      const eligible = state.players.filter(
        (p) => isActiveParticipant(p) && p.id !== actorId && !p.cuffed,
      );
      if (eligible.length === 0) {
        return { ok: false, error: '没有可拷住的存活对手' };
      }

      let target: Player | undefined;
      if (!targetId) {
        if (eligible.length === 1) {
          target = eligible[0];
        } else {
          return { ok: false, error: '请选择要拷住的对手' };
        }
      } else {
        target = eligible.find((p) => p.id === targetId);
        if (!target) {
          return { ok: false, error: '手铐目标无效或已被拷住' };
        }
      }

      actor.items.splice(itemIndex, 1);
      target.cuffed = true;
      state.cuffsUsedThisTurn = true;
      emitSfx(state, 'ITEM');
      pushEvent(state, `⛓️ ${actor.name} 给 ${target.name} 戴上了手铐`);
      return { ok: true };
    }
  }
}

export function shoot(
  state: GameState,
  actorId: string,
  targetId: string,
): ActionResult {
  if (state.phase !== 'PLAYING') {
    return { ok: false, error: '当前阶段无法开枪' };
  }
  const shooter = state.players[state.currentTurnIndex];
  if (!isActiveParticipant(shooter) || shooter.id !== actorId) {
    return { ok: false, error: '当前不是你的回合' };
  }
  if (state.chamber.length === 0) {
    return { ok: false, error: '弹仓已空' };
  }
  const target = state.players.find((p) => p.id === targetId && isActiveParticipant(p));
  if (!target) {
    return { ok: false, error: '开枪目标无效或已淘汰' };
  }

  const shell = state.chamber.shift()!;
  const damage = shell === 'LIVE' ? (state.sawedOff ? 2 : 1) : 0;
  state.sawedOff = false;
  state.privatePeek = {};
  state.lastShot = {
    shooterId: shooter.id,
    targetId: target.id,
    shell,
    damage,
  };
  state.phase = 'SHOT_RESULT';

  const targetDesc = target.id === shooter.id ? '自己' : target.name;

  if (shell === 'LIVE') {
    target.hp = Math.max(0, target.hp - damage);
    if (target.hp === 0) {
      target.alive = false;
      target.cuffed = false;
    }
    emitSfx(state, 'LIVE');
    const elimNote = target.alive ? '' : `，${target.name} 已淘汰！`;
    pushEvent(
      state,
      `💥 砰！${shooter.name} 朝 ${targetDesc} 开出实弹，造成 ${damage} 点伤害${elimNote}`,
    );
  } else {
    emitSfx(state, 'BLANK');
    const keepNote =
      target.id === shooter.id ? '（继续行动！）' : '（轮换回合）';
    pushEvent(
      state,
      `💨 咔哒！${shooter.name} 朝 ${targetDesc} 开出空包弹${keepNote}`,
    );
  }

  return { ok: true };
}

export function finishShotResult(
  state: GameState,
  rng: RngFn = defaultRng,
): boolean {
  if (state.phase !== 'SHOT_RESULT') return false;

  const alivePlayers = state.players.filter((p) => isActiveParticipant(p));
  if (alivePlayers.length <= 1) {
    const winner = alivePlayers[0] ?? null;
    state.winnerId = winner ? winner.id : null;
    state.phase = 'OVER';
    emitSfx(state, 'WIN');
    pushEvent(
      state,
      winner ? `🏆 ${winner.name} 成为最后赢家！` : '💀 无人生还！',
    );
    return true;
  }

  const lastShot = state.lastShot;
  const selfBlank =
    lastShot !== null &&
    lastShot.shell === 'BLANK' &&
    lastShot.shooterId === lastShot.targetId;

  if (!selfBlank) {
    let nextIdx = findNextAliveIndex(state.players, state.currentTurnIndex);
    // Advance past any cuffed players (capped by players.length to avoid infinite loops)
    for (let guard = 0; guard < state.players.length; guard += 1) {
      const candidate = state.players[nextIdx];
      if (!isActiveParticipant(candidate)) {
        nextIdx = findNextAliveIndex(state.players, nextIdx);
        continue;
      }
      if (candidate.cuffed) {
        candidate.cuffed = false;
        pushEvent(state, `⛓️ ${candidate.name} 被手铐跳过回合`);
        nextIdx = findNextAliveIndex(state.players, nextIdx);
        continue;
      }
      break;
    }
    state.currentTurnIndex = nextIdx;
  }

  state.cuffsUsedThisTurn = false;

  if (state.chamber.length === 0) {
    enterLoadChamber(state, rng);
  } else {
    state.phase = 'PLAYING';
  }
  return true;
}

export function buildRoomView(state: GameState, viewerId: string): RoomView {
  const current = state.players[state.currentTurnIndex] ?? null;
  const viewer = state.players.find((p) => p.id === viewerId);
  return {
    roomCode: state.roomCode,
    hostId: state.hostId,
    myPlayerId: viewerId,
    phase: state.phase,
    players: state.players.map((p) => ({
      ...p,
      items: [...p.items],
    })),
    currentTurnId: current ? current.id : null,
    chamberRemaining: state.chamber.length,
    roundLoadSummary: { ...state.roundLoadSummary },
    sawedOff: state.sawedOff,
    cuffsUsedThisTurn: state.cuffsUsedThisTurn,
    myPeek: viewer?.waiting ? null : (state.privatePeek[viewerId] ?? null),
    lastShot: state.lastShot ? { ...state.lastShot } : null,
    winnerId: state.winnerId,
    sfx: state.sfx ? { ...state.sfx } : undefined,
    lastEventText: state.lastEventText,
    eventLog: state.eventLog.slice(-3),
    roundNumber: state.roundNumber,
  };
}
