import { describe, expect, it } from 'vitest';
import {
  buildRoomView,
  createInitialState,
  defaultRng,
  enterLoadChamber,
  finishLoadChamber,
  finishShotResult,
  joinPlayer,
  kickPlayer,
  leavePlayer,
  MAX_ITEMS,
  returnToLobby,
  setPlayerOnline,
  shoot,
  startGame,
  useItem,
} from './engine';
import { GameState, SPECIAL_PLAYER_NAME } from './types';

function makePlayingTwoPlayerState(chamber: ('LIVE' | 'BLANK')[] = ['LIVE', 'BLANK']): GameState {
  const state = createInitialState('1234', 'p1', '房主');
  joinPlayer(state, 'p2', '玩家二');
  startGame(state, 'p1', () => 0.25);
  finishLoadChamber(state);
  state.chamber = [...chamber];
  state.roundLoadSummary = {
    live: chamber.filter((s) => s === 'LIVE').length,
    blank: chamber.filter((s) => s === 'BLANK').length,
  };
  return state;
}

describe('Buckshot Roulette authoritative engine', () => {
  it('enforces 2-4 player join limits and allows mid-game reconnect by playerId', () => {
    const state = createInitialState('4829', 'h1', '房主');
    expect(startGame(state, 'h1').ok).toBe(false);

    expect(joinPlayer(state, 'p2', '小红').ok).toBe(true);
    expect(joinPlayer(state, 'p3', '小蓝').ok).toBe(true);
    expect(joinPlayer(state, 'p4', '小绿').ok).toBe(true);
    expect(joinPlayer(state, 'p5', '第五人')).toEqual({
      ok: false,
      error: '房间人数已满（最多 4 人）',
      fatal: true,
    });

    expect(startGame(state, 'p2').ok).toBe(false);
    expect(startGame(state, 'h1').ok).toBe(true);
    expect(state.phase).toBe('LOAD_CHAMBER');

    expect(joinPlayer(state, 'stranger', '路人')).toEqual({
      ok: false,
      error: '房间人数已满（最多 4 人）',
      fatal: true,
    });

    setPlayerOnline(state, 'p2', false);
    expect(state.players.find((p) => p.id === 'p2')?.online).toBe(false);
    expect(joinPlayer(state, 'p2', '改名无效').ok).toBe(true);
    const p2 = state.players.find((p) => p.id === 'p2');
    expect(p2?.online).toBe(true);
    expect(p2?.name).toBe('小红');
  });

  it('loads 2-8 shells with full 1..(total-1) live/blank spread and deals 2 items capped at 6', () => {
    const state = createInitialState('1111', 'p1', 'A');
    joinPlayer(state, 'p2', 'B');
    state.players[0].items = [
      'SAW',
      'SAW',
      'SAW',
      'SAW',
      'SAW',
    ];

    let sawTwoShellRound = false;
    let sawExtremeRatio = false;

    for (let seed = 0; seed < 80; seed += 1) {
      let x = (seed + 1) * 9973;
      const rng = () => {
        x = (x * 1664525 + 1013904223) % 4294967296;
        return x / 4294967296;
      };
      enterLoadChamber(state, rng);
      expect(state.chamber.length).toBeGreaterThanOrEqual(2);
      expect(state.chamber.length).toBeLessThanOrEqual(8);
      const live = state.chamber.filter((s) => s === 'LIVE').length;
      const blank = state.chamber.filter((s) => s === 'BLANK').length;
      expect(live).toBeGreaterThanOrEqual(1);
      expect(blank).toBeGreaterThanOrEqual(1);
      expect(state.roundLoadSummary).toEqual({ live, blank });
      expect(state.players[0].items.length).toBeLessThanOrEqual(MAX_ITEMS);
      expect(state.players[1].items.length).toBeLessThanOrEqual(MAX_ITEMS);

      if (state.chamber.length === 2) {
        sawTwoShellRound = true;
      }
      if (state.chamber.length >= 4 && (live === 1 || blank === 1)) {
        sawExtremeRatio = true;
      }
    }

    expect(sawTwoShellRound).toBe(true);
    expect(sawExtremeRatio).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      const val = defaultRng();
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(1);
    }
  });

  it('never leaks chamber order in RoomView and isolates privatePeek', () => {
    const state = makePlayingTwoPlayerState(['LIVE', 'BLANK']);
    state.players[0].items = ['MAGNIFIER'];
    expect(useItem(state, 'p1', 0).ok).toBe(true);

    const view1 = buildRoomView(state, 'p1');
    const view2 = buildRoomView(state, 'p2');

    expect('chamber' in view1).toBe(false);
    expect('chamberRemainingSummary' in view1).toBe(false);
    expect(view1.chamberRemaining).toBe(2);
    expect(view1.myPeek).toBe('LIVE');
    expect(view2.myPeek).toBeNull();
  });

  it('updates chamberRemaining accurately after BEER and SHOOT without exposing live/blank breakdown', () => {
    const state = makePlayingTwoPlayerState(['LIVE', 'BLANK', 'LIVE']);
    state.players[0].items = ['BEER'];

    expect(buildRoomView(state, 'p1').chamberRemaining).toBe(3);

    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(buildRoomView(state, 'p1').chamberRemaining).toBe(2);

    expect(shoot(state, 'p1', 'p1').ok).toBe(true);
    expect(buildRoomView(state, 'p1').chamberRemaining).toBe(1);
  });

  it('handles BEER ejection, clears peek, and reloads with sawedOff reset when empty', () => {
    const state = makePlayingTwoPlayerState(['LIVE']);
    state.players[0].items = ['MAGNIFIER', 'SAW', 'BEER'];

    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.privatePeek['p1']).toBe('LIVE');

    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.sawedOff).toBe(true);

    expect(useItem(state, 'p1', 0, undefined, () => 0.1).ok).toBe(true);
    expect(state.phase).toBe('LOAD_CHAMBER');
    expect(state.sawedOff).toBe(false);
    expect(state.privatePeek['p1']).toBeUndefined();
    expect(state.players[state.currentTurnIndex].id).toBe('p1');
    expect(state.lastEventText).toContain('实弹');
  });

  it('handles SAW 2x damage, duplicate prevention, and reset on BLANK', () => {
    const state = makePlayingTwoPlayerState(['BLANK', 'LIVE']);
    state.players[0].items = ['SAW', 'SAW'];

    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.sawedOff).toBe(true);
    expect(useItem(state, 'p1', 0).ok).toBe(false);

    // Shoot self with BLANK -> resets sawedOff & keeps turn
    expect(shoot(state, 'p1', 'p1').ok).toBe(true);
    expect(state.sawedOff).toBe(false);
    finishShotResult(state);
    expect(state.players[state.currentTurnIndex].id).toBe('p1');

    // Now use second SAW and shoot opponent with LIVE -> 2 damage
    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(shoot(state, 'p1', 'p2').ok).toBe(true);
    expect(state.players[1].hp).toBe(2);
    expect(state.sawedOff).toBe(false);
  });

  it('handles CIGARETTE heal and blocks at full HP', () => {
    const state = makePlayingTwoPlayerState(['LIVE', 'BLANK']);
    state.players[0].items = ['CIGARETTE'];
    expect(useItem(state, 'p1', 0).ok).toBe(false);

    state.players[0].hp = 3;
    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.players[0].hp).toBe(4);
  });

  it('handles INVERTER flipping shell and syncing actor privatePeek', () => {
    const state = makePlayingTwoPlayerState(['BLANK', 'LIVE']);
    state.players[0].items = ['MAGNIFIER', 'INVERTER'];

    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(buildRoomView(state, 'p1').myPeek).toBe('BLANK');

    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.chamber[0]).toBe('LIVE');
    expect(buildRoomView(state, 'p1').myPeek).toBe('LIVE');
  });

  it('handles HANDCUFFS auto-target, max 1 per turn, self-blank retention, and turn skip', () => {
    const state = makePlayingTwoPlayerState(['BLANK', 'LIVE', 'BLANK']);
    state.players[0].items = ['HANDCUFFS', 'HANDCUFFS'];

    // 1 opponent -> auto-targets p2 without targetId
    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.players[1].cuffed).toBe(true);
    expect(useItem(state, 'p1', 0).ok).toBe(false);

    // Self-blank keeps turn and does NOT consume p2's cuffs
    expect(shoot(state, 'p1', 'p1').ok).toBe(true);
    finishShotResult(state);
    expect(state.players[state.currentTurnIndex].id).toBe('p1');
    expect(state.players[1].cuffed).toBe(true);

    // Shoot opponent with LIVE -> turn rotates to p2 -> skipped -> back to p1
    expect(shoot(state, 'p1', 'p2').ok).toBe(true);
    finishShotResult(state);
    expect(state.players[1].cuffed).toBe(false);
    expect(state.players[state.currentTurnIndex].id).toBe('p1');
    expect(state.eventLog.some((e) => e.includes('跳过回合'))).toBe(true);
  });

  it('requires explicit targetId for HANDCUFFS when multiple uncuffed opponents exist', () => {
    const state = createInitialState('2222', 'p1', 'A');
    joinPlayer(state, 'p2', 'B');
    joinPlayer(state, 'p3', 'C');
    startGame(state, 'p1', () => 0.3);
    finishLoadChamber(state);
    state.players[0].items = ['HANDCUFFS'];

    expect(useItem(state, 'p1', 0).ok).toBe(false);
    expect(useItem(state, 'p1', 0, 'p3').ok).toBe(true);
    expect(state.players[2].cuffed).toBe(true);
  });

  it('ends game on elimination and resets cleanly on再来一局', () => {
    const state = makePlayingTwoPlayerState(['LIVE']);
    state.players[1].hp = 1;

    expect(shoot(state, 'p1', 'p2').ok).toBe(true);
    expect(state.phase).toBe('SHOT_RESULT');
    expect(state.players[1].alive).toBe(false);

    finishShotResult(state);
    expect(state.phase).toBe('OVER');
    expect(state.winnerId).toBe('p1');

    expect(startGame(state, 'p1', () => 0.2).ok).toBe(true);
    expect(state.phase).toBe('LOAD_CHAMBER');
    expect(state.winnerId).toBeNull();
    expect(state.players.every((p) => p.alive && p.hp === 4 && !p.cuffed)).toBe(true);
  });

  it('allows mid-game join as waiting spectator, isolates from gameplay & win check, and promotes on restart or returnToLobby', () => {
    const state = makePlayingTwoPlayerState(['LIVE', 'BLANK']);
    state.players[0].items = ['MAGNIFIER', 'HANDCUFFS'];
    state.players[1].hp = 1;

    // 3rd player joins mid-game
    expect(joinPlayer(state, 'p3', '观战者').ok).toBe(true);
    const p3 = state.players.find((p) => p.id === 'p3');
    expect(p3?.waiting).toBe(true);
    expect(p3?.items).toEqual([]);

    // 4th player joins mid-game, 5th rejected
    expect(joinPlayer(state, 'p4', '观战2').ok).toBe(true);
    expect(joinPlayer(state, 'p5', '第五人')).toEqual({
      ok: false,
      error: '房间人数已满（最多 4 人）',
      fatal: true,
    });

    // Spectator cannot act or be targeted, and cannot see privatePeek
    expect(useItem(state, 'p1', 0).ok).toBe(true); // MAGNIFIER
    expect(buildRoomView(state, 'p1').myPeek).toBe('LIVE');
    const spectatorView = buildRoomView(state, 'p3');
    expect(spectatorView.myPeek).toBeNull();
    expect('debugChamber' in spectatorView).toBe(false);
    expect('chamber' in spectatorView).toBe(false);

    // HANDCUFFS auto-targets p2 (only 1 non-waiting opponent), never p3/p4
    expect(useItem(state, 'p1', 0).ok).toBe(true);
    expect(state.players[1].cuffed).toBe(true);
    expect(p3?.cuffed).toBe(false);

    // Cannot shoot spectator
    expect(shoot(state, 'p1', 'p3').ok).toBe(false);

    // Eliminating p2 ends game even though p3/p4 are waiting
    expect(shoot(state, 'p1', 'p2').ok).toBe(true);
    finishShotResult(state);
    expect(state.phase).toBe('OVER');
    expect(state.winnerId).toBe('p1');

    // Restart promotes waiting spectators into active players and deals items
    expect(startGame(state, 'p1', () => 0.25).ok).toBe(true);
    expect(state.phase).toBe('LOAD_CHAMBER');
    expect(state.players.every((p) => !p.waiting && p.alive && p.items.length === 2)).toBe(true);
  });

  it('resets state cleanly on returnToLobby while keeping players and roomCode', () => {
    const state = makePlayingTwoPlayerState(['LIVE', 'BLANK']);
    joinPlayer(state, 'p3', '观战');
    state.players[0].items = ['MAGNIFIER', 'SAW'];
    useItem(state, 'p1', 0);
    useItem(state, 'p1', 0);
    state.players[1].hp = 1;
    state.players[1].cuffed = true;

    expect(returnToLobby(state, 'p2').ok).toBe(false);
    expect(returnToLobby(state, 'p1').ok).toBe(true);

    expect(state.phase).toBe('LOBBY');
    expect(state.roomCode).toBe('1234');
    expect(state.chamber).toEqual([]);
    expect(state.sawedOff).toBe(false);
    expect(state.cuffsUsedThisTurn).toBe(false);
    expect(state.privatePeek).toEqual({});
    expect(state.lastShot).toBeNull();
    expect(state.winnerId).toBeNull();
    expect(state.roundNumber).toBe(0);
    expect(state.players).toHaveLength(3);
    expect(
      state.players.every(
        (p) => p.alive && !p.waiting && p.hp === 4 && !p.cuffed && p.items.length === 0,
      ),
    ).toBe(true);
    expect(buildRoomView(state, 'p1').myPeek).toBeNull();
  });

  it('supports host kick in LOBBY and non-host leave in LOBBY or waiting state', () => {
    expect(SPECIAL_PLAYER_NAME).toBe('x');
    const state = createInitialState('9999', 'h1', 'x');
    joinPlayer(state, 'p2', '乙');
    joinPlayer(state, 'p3', '丙');

    expect(kickPlayer(state, 'p2', 'p3').ok).toBe(false);
    expect(kickPlayer(state, 'h1', 'h1').ok).toBe(false);
    expect(kickPlayer(state, 'h1', 'p3').ok).toBe(true);
    expect(state.players.map((p) => p.id)).toEqual(['h1', 'p2']);

    expect(leavePlayer(state, 'p2', 'h1').ok).toBe(false);
    expect(leavePlayer(state, 'h1', 'h1').ok).toBe(false);
    expect(leavePlayer(state, 'p2', 'p2').ok).toBe(true);
    expect(state.players.map((p) => p.id)).toEqual(['h1']);

    // Re-add p2, start game, add p4 mid-game as spectator, p4 leaves cleanly
    joinPlayer(state, 'p2', '乙');
    startGame(state, 'h1', () => 0.2);
    finishLoadChamber(state);
    joinPlayer(state, 'p4', '观战丁');
    expect(leavePlayer(state, 'p2', 'p2').ok).toBe(false); // active player cannot LEAVE mid-game
    expect(leavePlayer(state, 'p4', 'p4').ok).toBe(true);
    expect(state.players.map((p) => p.id)).toEqual(['h1', 'p2']);
  });
});
