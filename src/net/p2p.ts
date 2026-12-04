import Peer, { DataConnection } from 'peerjs';
import {
  ActionResult,
  buildRoomView,
  createInitialState,
  finishLoadChamber,
  finishShotResult,
  joinPlayer,
  kickPlayer,
  leavePlayer,
  LOAD_CHAMBER_MS,
  returnToLobby,
  setPlayerOnline,
  shoot,
  SHOT_RESULT_MS,
  startGame,
  useItem,
} from '../game/engine';
import { ClientMsg, GameState, HostMsg, RoomView, Shell } from '../game/types';
import { createPeerConfig } from './iceConfig';

export const PEER_ID_PREFIX = 'buckshot-v1-';
export const CONNECT_TIMEOUT_MS = 15000;
const MAX_ROOM_CODE_RETRIES = 8;

function generateRoomCode(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

function isClientMsg(raw: unknown): raw is ClientMsg {
  if (!raw || typeof raw !== 'object') return false;
  const msg = raw as Record<string, unknown>;
  return typeof msg.type === 'string';
}

function isHostMsg(raw: unknown): raw is HostMsg {
  if (!raw || typeof raw !== 'object') return false;
  const msg = raw as Record<string, unknown>;
  return msg.type === 'VIEW' || msg.type === 'ERROR';
}

export type ConnectionStatus =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'failed';

export interface HostCallbacks {
  onReady: (roomCode: string, view: RoomView) => void;
  onView: (view: RoomView) => void;
  onToast: (message: string) => void;
  onFatalError: (message: string) => void;
}

export class HostSession {
  private peer: Peer | null = null;
  private state: GameState | null = null;
  private readonly hostId: string;
  private readonly hostName: string;
  private readonly callbacks: HostCallbacks;
  private connections = new Map<string, DataConnection>();
  private connToPlayer = new Map<DataConnection, string>();
  private phaseTimer: number | null = null;
  private destroyed = false;
  private attempts = 0;
  private readonly iceServers: RTCIceServer[];
  private readonly forceRelay: boolean;

  constructor(
    hostId: string,
    hostName: string,
    callbacks: HostCallbacks,
    iceServers: RTCIceServer[] = [],
    forceRelay = false,
  ) {
    this.hostId = hostId;
    this.hostName = hostName;
    this.callbacks = callbacks;
    this.iceServers = iceServers;
    this.forceRelay = forceRelay;
    this.openPeerWithRetry();
  }

  private openPeerWithRetry(): void {
    if (this.destroyed) return;
    this.attempts += 1;
    const roomCode = generateRoomCode();
    const peerId = `${PEER_ID_PREFIX}${roomCode}`;
    const peer = new Peer(peerId, {
      config: createPeerConfig(this.iceServers, this.forceRelay),
    });
    this.peer = peer;
    let opened = false;

    peer.on('open', () => {
      if (this.destroyed) {
        peer.destroy();
        return;
      }
      opened = true;
      this.state = createInitialState(roomCode, this.hostId, this.hostName);
      const initialView = buildRoomView(this.state, this.hostId);
      this.callbacks.onReady(roomCode, initialView);
    });

    peer.on('connection', (conn) => {
      this.attachConnection(conn);
    });

    peer.on('disconnected', () => {
      if (!this.destroyed && !peer.destroyed) {
        try {
          peer.reconnect();
        } catch {
          // ignore reconnect errors
        }
      }
    });

    peer.on('error', (err) => {
      if (this.destroyed) return;
      const errType = (err as { type?: string }).type ?? '';
      if (!opened && errType === 'unavailable-id' && this.attempts < MAX_ROOM_CODE_RETRIES) {
        peer.destroy();
        this.openPeerWithRetry();
        return;
      }
      if (!opened) {
        this.callbacks.onFatalError('创建房间失败，请检查网络后重试');
      } else {
        this.callbacks.onToast('信令连接波动，正在尝试恢复...');
      }
    });
  }

  private attachConnection(conn: DataConnection): void {
    conn.on('data', (raw) => {
      if (this.destroyed || !this.state || !isClientMsg(raw)) return;

      if (raw.type === 'JOIN') {
        const res = joinPlayer(this.state, raw.playerId, raw.name);
        if (!res.ok) {
          this.sendToConn(conn, {
            type: 'ERROR',
            message: res.error ?? '无法加入房间',
            fatal: res.fatal,
          });
          window.setTimeout(() => {
            try {
              conn.close();
            } catch {
              // ignore
            }
          }, 150);
          return;
        }

        const prevConn = this.connections.get(raw.playerId);
        if (prevConn && prevConn !== conn) {
          this.connToPlayer.delete(prevConn);
          try {
            prevConn.close();
          } catch {
            // ignore
          }
        }
        this.connections.set(raw.playerId, conn);
        this.connToPlayer.set(conn, raw.playerId);
        this.broadcastViews();
        return;
      }

      const playerId = this.connToPlayer.get(conn);
      if (!playerId) {
        this.sendToConn(conn, {
          type: 'ERROR',
          message: '请先加入房间',
        });
        return;
      }

      const res = this.applyAction(playerId, raw);
      if (!res.ok && res.error) {
        this.sendToConn(conn, { type: 'ERROR', message: res.error });
      }
    });

    conn.on('close', () => {
      const playerId = this.connToPlayer.get(conn);
      this.connToPlayer.delete(conn);
      if (!playerId || !this.state) return;
      if (this.connections.get(playerId) === conn) {
        this.connections.delete(playerId);
        if (setPlayerOnline(this.state, playerId, false)) {
          this.broadcastViews();
        }
      }
    });

    conn.on('error', () => {
      // close handler cleans up state
    });
  }

  getLocalNextShell(): Shell | null {
    if (!this.state) return null;
    return this.state.chamber[0] ?? null;
  }

  dispatchLocal(msg: ClientMsg): void {
    if (this.destroyed || !this.state) return;
    const res = this.applyAction(this.hostId, msg);
    if (!res.ok && res.error) {
      this.callbacks.onToast(res.error);
    }
  }

  private closePlayerConnection(playerId: string, fatalMessage?: string): void {
    const conn = this.connections.get(playerId);
    if (!conn) return;
    this.connections.delete(playerId);
    this.connToPlayer.delete(conn);
    if (fatalMessage) {
      this.sendToConn(conn, {
        type: 'ERROR',
        message: fatalMessage,
        fatal: true,
      });
    }
    window.setTimeout(() => {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }, 150);
  }

  private applyAction(actorId: string, msg: ClientMsg): ActionResult {
    if (!this.state) return { ok: false, error: '房间未初始化' };
    const prevPhase = this.state.phase;
    let res: ActionResult;

    switch (msg.type) {
      case 'START':
        res = startGame(this.state, actorId);
        break;
      case 'RETURN_TO_LOBBY':
        res = returnToLobby(this.state, actorId);
        if (res.ok) {
          // Clear pending phase timers immediately before broadcasting LOBBY
          this.clearPhaseTimer();
        }
        break;
      case 'KICK':
        res = kickPlayer(this.state, actorId, msg.targetId);
        if (res.ok) {
          this.closePlayerConnection(msg.targetId, '你已被房主移出房间');
        }
        break;
      case 'LEAVE':
        res = leavePlayer(this.state, actorId, msg.playerId);
        if (res.ok) {
          this.closePlayerConnection(msg.playerId);
        }
        break;
      case 'USE_ITEM':
        res = useItem(this.state, actorId, msg.itemIndex, msg.targetId);
        break;
      case 'SHOOT':
        res = shoot(this.state, actorId, msg.targetId);
        break;
      default:
        res = { ok: false, error: '未知操作' };
    }

    if (res.ok) {
      this.broadcastViews();
      if (this.state.phase !== prevPhase) {
        this.schedulePhaseTransition();
      }
    }
    return res;
  }

  private schedulePhaseTransition(): void {
    this.clearPhaseTimer();
    if (!this.state || this.destroyed) return;

    if (this.state.phase === 'LOAD_CHAMBER') {
      this.phaseTimer = window.setTimeout(() => {
        if (this.destroyed || !this.state) return;
        if (finishLoadChamber(this.state)) {
          this.broadcastViews();
        }
      }, LOAD_CHAMBER_MS);
    } else if (this.state.phase === 'SHOT_RESULT') {
      this.phaseTimer = window.setTimeout(() => {
        if (this.destroyed || !this.state) return;
        if (finishShotResult(this.state)) {
          this.broadcastViews();
          if (this.state.phase === 'LOAD_CHAMBER') {
            this.schedulePhaseTransition();
          }
        }
      }, SHOT_RESULT_MS);
    }
  }

  private clearPhaseTimer(): void {
    if (this.phaseTimer !== null) {
      window.clearTimeout(this.phaseTimer);
      this.phaseTimer = null;
    }
  }

  private sendToConn(conn: DataConnection, msg: HostMsg): void {
    if (!conn.open) return;
    try {
      conn.send(msg);
    } catch {
      // ignore send errors on closing channels
    }
  }

  private broadcastViews(): void {
    if (!this.state || this.destroyed) return;
    this.callbacks.onView(buildRoomView(this.state, this.hostId));
    for (const [playerId, conn] of this.connections.entries()) {
      this.sendToConn(conn, {
        type: 'VIEW',
        view: buildRoomView(this.state, playerId),
      });
    }
  }

  destroy(): void {
    this.destroyed = true;
    this.clearPhaseTimer();
    for (const conn of this.connections.values()) {
      try {
        conn.close();
      } catch {
        // ignore
      }
    }
    this.connections.clear();
    this.connToPlayer.clear();
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }
}

export interface GuestDiagnostics {
  stage: string;
  iceState: RTCIceConnectionState | null;
}

export interface GuestCallbacks {
  onStatusChange: (status: ConnectionStatus, message?: string) => void;
  onDiagnosticsChange?: (diagnostics: GuestDiagnostics) => void;
  onView: (view: RoomView) => void;
  onToast: (message: string) => void;
  onFatalError: (message: string) => void;
}

const FAIL_MESSAGE = '连接房主失败，建议切换 Wi-Fi/流量、勾选强制中继或换人建房';

export class GuestSession {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private readonly roomCode: string;
  private readonly playerId: string;
  private readonly playerName: string;
  private readonly callbacks: GuestCallbacks;
  private readonly iceServers: RTCIceServer[];
  private forceRelay: boolean;
  private connectTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private hasJoinedOnce = false;
  private destroyed = false;
  private fatalStopped = false;
  private status: ConnectionStatus = 'connecting';
  private diagnostics: GuestDiagnostics = {
    stage: '正在连接信令服务器...',
    iceState: null,
  };
  private detachIceListener: (() => void) | null = null;

  constructor(
    roomCode: string,
    playerId: string,
    playerName: string,
    callbacks: GuestCallbacks,
    iceServers: RTCIceServer[] = [],
    forceRelay = false,
  ) {
    this.roomCode = roomCode;
    this.playerId = playerId;
    this.playerName = playerName;
    this.callbacks = callbacks;
    this.iceServers = iceServers;
    this.forceRelay = forceRelay;

    document.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.connect();
  }

  private setStatus(status: ConnectionStatus, message?: string): void {
    this.status = status;
    this.callbacks.onStatusChange(status, message);
  }

  private updateDiagnostics(
    stage: string,
    iceState: RTCIceConnectionState | null = this.diagnostics.iceState,
  ): void {
    this.diagnostics = { stage, iceState };
    this.callbacks.onDiagnosticsChange?.(this.diagnostics);
  }

  private attachIceMonitor(conn: DataConnection): void {
    const pc = conn.peerConnection;
    if (!pc) return;

    this.detachIceListener?.();
    const onIceChange = () => {
      if (this.destroyed || this.fatalStopped || this.conn !== conn) return;
      this.updateDiagnostics(this.diagnostics.stage, pc.iceConnectionState);
    };

    const prevHandler = pc.oniceconnectionstatechange;
    pc.oniceconnectionstatechange = (ev) => {
      prevHandler?.call(pc, ev);
      onIceChange();
    };
    this.detachIceListener = () => {
      if (pc.oniceconnectionstatechange) {
        pc.oniceconnectionstatechange = prevHandler;
      }
    };
    this.updateDiagnostics(this.diagnostics.stage, pc.iceConnectionState);
  }

  private handleVisibilityChange = (): void => {
    if (this.destroyed || this.fatalStopped) return;
    if (document.visibilityState !== 'visible') return;

    const connOpen = Boolean(this.conn && this.conn.open);
    if (!connOpen || this.status !== 'connected') {
      this.retry();
    }
  };

  retry(forceRelay?: boolean): void {
    if (this.destroyed || this.fatalStopped) return;
    if (forceRelay !== undefined) {
      this.forceRelay = forceRelay;
    }
    this.cleanupConnectionOnly();
    this.setStatus(this.hasJoinedOnce ? 'reconnecting' : 'connecting');
    this.connect();
  }

  private connect(): void {
    if (this.destroyed || this.fatalStopped) return;
    this.clearTimers();

    const peer = new Peer({
      config: createPeerConfig(this.iceServers, this.forceRelay),
    });
    this.peer = peer;
    this.updateDiagnostics('正在连接信令服务器...', null);

    this.connectTimer = window.setTimeout(() => {
      if (this.destroyed || this.fatalStopped) return;
      if (this.status !== 'connected') {
        this.cleanupConnectionOnly();
        this.setStatus('failed', FAIL_MESSAGE);
      }
    }, CONNECT_TIMEOUT_MS);

    peer.on('open', () => {
      if (this.destroyed || this.fatalStopped) {
        peer.destroy();
        return;
      }
      this.updateDiagnostics('信令已就绪 -> 正在打洞/协商中继...', null);
      const conn = peer.connect(`${PEER_ID_PREFIX}${this.roomCode}`, {
        reliable: true,
      });
      this.conn = conn;
      this.attachIceMonitor(conn);

      conn.on('iceStateChanged', (state) => {
        if (this.destroyed || this.fatalStopped || this.conn !== conn) return;
        this.updateDiagnostics(this.diagnostics.stage, state);
      });

      conn.on('open', () => {
        if (this.destroyed || this.fatalStopped) return;
        if (!this.detachIceListener) {
          this.attachIceMonitor(conn);
        }
        this.updateDiagnostics(
          '信令已就绪 -> 正在打洞/协商中继 -> 数据通道已打开',
          conn.peerConnection?.iceConnectionState ?? this.diagnostics.iceState,
        );
        const joinMsg: ClientMsg = {
          type: 'JOIN',
          playerId: this.playerId,
          name: this.playerName,
        };
        try {
          conn.send(joinMsg);
        } catch {
          // ignore
        }
      });

      conn.on('data', (raw) => {
        if (this.destroyed || !isHostMsg(raw)) return;
        if (raw.type === 'VIEW') {
          this.clearConnectTimer();
          this.hasJoinedOnce = true;
          this.setStatus('connected');
          this.callbacks.onView(raw.view);
        } else if (raw.type === 'ERROR') {
          if (raw.fatal) {
            this.fatalStopped = true;
            this.clearTimers();
            this.cleanupConnectionOnly();
            this.callbacks.onFatalError(raw.message);
          } else {
            this.callbacks.onToast(raw.message);
          }
        }
      });

      conn.on('close', () => {
        if (this.destroyed || this.fatalStopped) return;
        if (this.conn !== conn) return;
        if (this.hasJoinedOnce) {
          this.setStatus('reconnecting', '与房主断开连接，正在自动重连...');
          this.scheduleAutoReconnect();
        } else {
          this.clearConnectTimer();
          this.setStatus('failed', FAIL_MESSAGE);
        }
      });

      conn.on('error', () => {
        if (this.destroyed || this.fatalStopped) return;
        if (!this.hasJoinedOnce) {
          this.clearConnectTimer();
          this.cleanupConnectionOnly();
          this.setStatus('failed', FAIL_MESSAGE);
        }
      });
    });

    peer.on('error', () => {
      if (this.destroyed || this.fatalStopped) return;
      if (this.hasJoinedOnce) {
        this.setStatus('reconnecting', '网络波动，正在重新连接房主...');
        this.scheduleAutoReconnect();
      } else {
        this.clearConnectTimer();
        this.cleanupConnectionOnly();
        this.setStatus('failed', FAIL_MESSAGE);
      }
    });
  }

  private scheduleAutoReconnect(): void {
    if (this.destroyed || this.fatalStopped || this.reconnectTimer !== null) {
      return;
    }
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.destroyed && !this.fatalStopped) {
        this.retry();
      }
    }, 1500);
  }

  send(msg: ClientMsg): void {
    if (this.destroyed || !this.conn || !this.conn.open) {
      this.callbacks.onToast('连接尚未就绪，正在重连...');
      return;
    }
    try {
      this.conn.send(msg);
    } catch {
      this.callbacks.onToast('发送操作失败，请重试');
    }
  }

  sendAndDestroy(msg: ClientMsg): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.fatalStopped = true;
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.clearTimers();
    this.detachIceListener?.();
    this.detachIceListener = null;

    if (this.conn && this.conn.open) {
      try {
        this.conn.send(msg);
      } catch {
        // ignore send errors during teardown
      }
      window.setTimeout(() => {
        this.cleanupConnectionOnly();
      }, 150);
    } else {
      this.cleanupConnectionOnly();
    }
  }

  private clearConnectTimer(): void {
    if (this.connectTimer !== null) {
      window.clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearConnectTimer();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private cleanupConnectionOnly(): void {
    this.clearTimers();
    this.detachIceListener?.();
    this.detachIceListener = null;
    if (this.conn) {
      try {
        this.conn.close();
      } catch {
        // ignore
      }
      this.conn = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // ignore
      }
      this.peer = null;
    }
  }

  destroy(): void {
    this.destroyed = true;
    document.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.cleanupConnectionOnly();
  }
}
