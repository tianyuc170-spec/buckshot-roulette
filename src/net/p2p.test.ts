import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HostMsg, RoomView } from '../game/types';

type Handler = (...args: unknown[]) => void;

class FakeDataConnection {
  open = true;
  sent: unknown[] = [];
  closed = false;
  private handlers = new Map<string, Handler[]>();

  on(event: string, fn: Handler): void {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
  }

  emit(event: string, ...args: unknown[]): void {
    for (const fn of this.handlers.get(event) ?? []) {
      fn(...args);
    }
  }

  send(data: unknown): void {
    this.sent.push(data);
  }

  close(): void {
    this.closed = true;
    this.open = false;
  }
}

class FakePeer {
  static latest: FakePeer | null = null;
  destroyed = false;
  private handlers = new Map<string, Handler[]>();

  constructor() {
    FakePeer.latest = this;
  }

  on(event: string, fn: Handler): void {
    const list = this.handlers.get(event) ?? [];
    list.push(fn);
    this.handlers.set(event, list);
  }

  emit(event: string, ...args: unknown[]): void {
    for (const fn of this.handlers.get(event) ?? []) {
      fn(...args);
    }
  }

  reconnect(): void {}
  destroy(): void {
    this.destroyed = true;
  }
}

vi.mock('peerjs', () => ({
  default: FakePeer,
}));

function last<T>(arr: T[]): T | undefined {
  return arr[arr.length - 1];
}

describe('HostSession timer cleanup, kick/leave, and local peek', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', globalThis);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('clears LOAD_CHAMBER and SHOT_RESULT timers on RETURN_TO_LOBBY and stays in LOBBY after 5s', async () => {
    const { HostSession } = await import('./p2p');
    const views: RoomView[] = [];

    const host = new HostSession('h1', 'x', {
      onReady: (_code, view) => views.push(view),
      onView: (view) => views.push(view),
      onToast: () => {},
      onFatalError: () => {},
    });

    FakePeer.latest!.emit('open');
    const guestConn = new FakeDataConnection();
    FakePeer.latest!.emit('connection', guestConn);
    guestConn.emit('data', { type: 'JOIN', playerId: 'p2', name: '玩家2' });

    // Start game -> enters LOAD_CHAMBER with 3000ms timer
    host.dispatchLocal({ type: 'START' });
    expect(last(views)?.phase).toBe('LOAD_CHAMBER');
    expect(host.getLocalNextShell()).not.toBeNull();

    // Return to lobby mid-countdown
    host.dispatchLocal({ type: 'RETURN_TO_LOBBY' });
    expect(last(views)?.phase).toBe('LOBBY');
    expect(host.getLocalNextShell()).toBeNull();

    // Wait 5 seconds and confirm phase remains LOBBY
    vi.advanceTimersByTime(5000);
    expect(last(views)?.phase).toBe('LOBBY');
    expect(guestConn.closed).toBe(false);

    // Start again, wait for PLAYING, shoot to enter SHOT_RESULT (2000ms timer), then return to lobby
    host.dispatchLocal({ type: 'START' });
    vi.advanceTimersByTime(3000);
    expect(last(views)?.phase).toBe('PLAYING');

    host.dispatchLocal({ type: 'SHOOT', targetId: 'p2' });
    expect(last(views)?.phase).toBe('SHOT_RESULT');

    host.dispatchLocal({ type: 'RETURN_TO_LOBBY' });
    expect(last(views)?.phase).toBe('LOBBY');
    vi.advanceTimersByTime(5000);
    expect(last(views)?.phase).toBe('LOBBY');

    // Verify guest views never include debugChamber or chamber
    const guestViews = guestConn.sent
      .filter((m): m is Extract<HostMsg, { type: 'VIEW' }> => (m as HostMsg).type === 'VIEW')
      .map((m) => m.view);
    expect(guestViews.length).toBeGreaterThan(0);
    for (const gv of guestViews) {
      expect('debugChamber' in gv).toBe(false);
      expect('chamber' in gv).toBe(false);
    }

    host.destroy();
  });

  it('handles KICK and LEAVE and frees room slots immediately', async () => {
    const { HostSession } = await import('./p2p');
    const views: RoomView[] = [];

    const host = new HostSession('h1', '房主', {
      onReady: (_code, view) => views.push(view),
      onView: (view) => views.push(view),
      onToast: () => {},
      onFatalError: () => {},
    });

    FakePeer.latest!.emit('open');
    const conn2 = new FakeDataConnection();
    const conn3 = new FakeDataConnection();
    FakePeer.latest!.emit('connection', conn2);
    conn2.emit('data', { type: 'JOIN', playerId: 'p2', name: '二号' });
    FakePeer.latest!.emit('connection', conn3);
    conn3.emit('data', { type: 'JOIN', playerId: 'p3', name: '三号' });

    expect(last(views)?.players.map((p) => p.id)).toEqual(['h1', 'p2', 'p3']);

    // Host kicks p2
    host.dispatchLocal({ type: 'KICK', targetId: 'p2' });
    expect(last(views)?.players.map((p) => p.id)).toEqual(['h1', 'p3']);
    expect(last(conn2.sent)).toEqual({
      type: 'ERROR',
      message: '你已被房主移出房间',
      fatal: true,
    });
    vi.advanceTimersByTime(200);
    expect(conn2.closed).toBe(true);

    // p3 leaves room
    conn3.emit('data', { type: 'LEAVE', playerId: 'p3' });
    expect(last(views)?.players.map((p) => p.id)).toEqual(['h1']);

    host.destroy();
  });
});
