import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { soundEngine } from './audio';
import { GameTable } from './components/GameTable';
import { HomeScreen } from './components/HomeScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { RoomView } from './game/types';
import { useHostGuard } from './hooks/useHostGuard';
import {
  buildInviteUrl,
  clearBoundRelay,
  clearHostTurnServers,
  consumeInitialInviteUrl,
  getBoundRelayRoomId,
  getBoundRelayServersForRoom,
  getHostCrossNetworkPreference,
  getHostSavedTurnJson,
  getHostSavedTurnServers,
  mergeWithDomesticStun,
  saveHostTurnServers,
  setHostCrossNetworkPreference,
} from './net/iceConfig';
import {
  getActiveGuestRoom,
  getPlayerId,
  getSavedName,
  saveName,
  setActiveGuestRoom,
} from './net/identity';
import {
  ConnectionStatus,
  GuestDiagnostics,
  GuestSession,
  HostSession,
} from './net/p2p';

export const App: React.FC = () => {
  const playerId = useMemo(() => getPlayerId(), []);
  const initialName = useMemo(() => getSavedName(), []);
  const inviteContext = useMemo(() => consumeInitialInviteUrl(), []);
  const initialRoomCode = inviteContext.initialRoomCode;

  const [role, setRole] = useState<'none' | 'host' | 'guest'>('none');
  const [creating, setCreating] = useState(false);
  const [view, setView] = useState<RoomView | null>(null);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>('connecting');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<GuestDiagnostics | null>(null);
  const [forceRelay, setForceRelay] = useState(false);
  const [hostHasTurn, setHostHasTurn] = useState<boolean>(
    () => getHostSavedTurnServers() !== null,
  );
  const [hostSavedTurnJson, setHostSavedTurnJson] = useState<string>(() =>
    getHostSavedTurnJson(),
  );
  const [crossNetworkEnabled, setCrossNetworkEnabled] = useState<boolean>(
    () => getHostCrossNetworkPreference() && getHostSavedTurnServers() !== null,
  );
  const [boundRelayRoom, setBoundRelayRoom] = useState<string | null>(() =>
    getBoundRelayRoomId(),
  );
  const [roomUsesRelay, setRoomUsesRelay] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState<boolean>(() => soundEngine.isMuted());
  const [hitFx, setHitFx] = useState(false);

  const hostRef = useRef<HostSession | null>(null);
  const guestRef = useRef<GuestSession | null>(null);
  const hostShareRelayRef = useRef<RTCIceServer[] | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hitFxTimerRef = useRef<number | null>(null);
  const lastSfxSeqRef = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
    }, 2600);
  }, []);

  const triggerHitFx = useCallback(() => {
    setHitFx(false);
    window.requestAnimationFrame(() => {
      setHitFx(true);
    });
    if (hitFxTimerRef.current !== null) {
      window.clearTimeout(hitFxTimerRef.current);
    }
    hitFxTimerRef.current = window.setTimeout(() => {
      setHitFx(false);
    }, 480);
  }, []);

  const handleIncomingView = useCallback(
    (nextView: RoomView) => {
      setView(nextView);
      const sfx = nextView.sfx;
      if (!sfx) return;

      if (lastSfxSeqRef.current === null) {
        // Hydrate baseline without replaying old shots on join/reconnect
        lastSfxSeqRef.current = sfx.seq;
        return;
      }

      if (sfx.seq > lastSfxSeqRef.current) {
        lastSfxSeqRef.current = sfx.seq;
        soundEngine.play(sfx.type);
        if (sfx.type === 'LIVE') {
          triggerHitFx();
        }
      }
    },
    [triggerHitFx],
  );

  // Unlock Web Audio on first user interaction (iOS Safari compatible)
  useEffect(() => {
    const unlock = () => soundEngine.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    return () => window.removeEventListener('pointerdown', unlock);
  }, []);

  const cleanupConnectionsOnly = useCallback(() => {
    hostRef.current?.destroy();
    hostRef.current = null;
    guestRef.current?.destroy();
    guestRef.current = null;
    hostShareRelayRef.current = null;
    setActiveGuestRoom(playerId, null);
    setRole('none');
    setCreating(false);
    setView(null);
    setStatusMessage(null);
    setDiagnostics(null);
    setRoomUsesRelay(false);
    lastSfxSeqRef.current = null;
  }, [playerId]);

  const teardownSession = useCallback(() => {
    clearBoundRelay();
    setBoundRelayRoom(null);
    cleanupConnectionsOnly();
  }, [cleanupConnectionsOnly]);

  useEffect(() => {
    return () => {
      hostRef.current?.destroy();
      guestRef.current?.destroy();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      if (hitFxTimerRef.current !== null) window.clearTimeout(hitFxTimerRef.current);
    };
  }, []);

  const inActiveGame =
    role === 'host' && view !== null && view.phase !== 'LOBBY';
  useHostGuard(inActiveGame);

  const handleToggleCrossNetwork = (enabled: boolean) => {
    setCrossNetworkEnabled(enabled);
    setHostCrossNetworkPreference(enabled);
  };

  const handleSaveHostTurn = (servers: RTCIceServer[]) => {
    saveHostTurnServers(servers);
    setHostHasTurn(true);
    setHostSavedTurnJson(JSON.stringify(servers, null, 2));
    setCrossNetworkEnabled(true);
    setHostCrossNetworkPreference(true);
    showToast('已保存本机跨网中继配置');
  };

  const handleClearHostTurn = () => {
    clearHostTurnServers();
    setHostHasTurn(false);
    setHostSavedTurnJson('');
    setCrossNetworkEnabled(false);
    setHostCrossNetworkPreference(false);
    showToast('已清空本机跨网中继配置');
  };

  const handleRoomCodeChange = (nextCode: string) => {
    if (boundRelayRoom && nextCode !== boundRelayRoom) {
      clearBoundRelay();
      setBoundRelayRoom(null);
    }
  };

  const handleCreateRoom = (name: string) => {
    soundEngine.unlock();
    saveName(name);
    // 严格隔离：点击创建房间立即清除任何临时客机中继，仅读取本机 localStorage
    teardownSession();

    const ownTurnServers = getHostSavedTurnServers();
    const useCrossNetwork =
      crossNetworkEnabled && ownTurnServers !== null && ownTurnServers.length > 0;
    const hostIceServers =
      useCrossNetwork && ownTurnServers
        ? mergeWithDomesticStun(ownTurnServers)
        : [];
    hostShareRelayRef.current =
      useCrossNetwork && ownTurnServers ? ownTurnServers : null;

    setCreating(true);
    setRole('host');
    setRoomUsesRelay(useCrossNetwork);

    hostRef.current = new HostSession(
      playerId,
      name,
      {
        onReady: (_code, initialView) => {
          setCreating(false);
          setConnectionStatus('connected');
          lastSfxSeqRef.current = initialView.sfx?.seq ?? 0;
          setView(initialView);
        },
        onView: handleIncomingView,
        onToast: showToast,
        onFatalError: (msg) => {
          teardownSession();
          showToast(msg);
        },
      },
      hostIceServers,
      false,
    );
  };

  const handleJoinRoom = useCallback(
    (name: string, roomCode: string) => {
      soundEngine.unlock();
      saveName(name);
      // 仅允许加入 boundRoomId 这一个房间时读取，不匹配会自动清空内存配置
      const boundServers = getBoundRelayServersForRoom(
        roomCode,
        inviteContext.forceLanFromUrl,
      );
      cleanupConnectionsOnly();
      setBoundRelayRoom(getBoundRelayRoomId());

      const guestIceServers = boundServers ?? [];
      const useRelay = guestIceServers.length > 0;
      setActiveGuestRoom(playerId, roomCode);
      setRole('guest');
      setConnectionStatus('connecting');
      setStatusMessage(null);
      setRoomUsesRelay(useRelay);
      setDiagnostics({
        stage: useRelay
          ? '正在连接信令服务器...'
          : '局域网模式：正在连接信令服务器...',
        iceState: null,
      });

      guestRef.current = new GuestSession(
        roomCode,
        playerId,
        name,
        {
          onStatusChange: (status, msg) => {
            setConnectionStatus(status);
            setStatusMessage(msg ?? null);
          },
          onDiagnosticsChange: (diag) => {
            setDiagnostics(diag);
          },
          onView: handleIncomingView,
          onToast: showToast,
          onFatalError: (msg) => {
            teardownSession();
            showToast(msg);
          },
        },
        guestIceServers,
        useRelay && forceRelay,
      );
    },
    [
      cleanupConnectionsOnly,
      forceRelay,
      handleIncomingView,
      inviteContext.forceLanFromUrl,
      playerId,
      showToast,
      teardownSession,
    ],
  );

  // Auto-reconnect guest if they refreshed mid-session
  useEffect(() => {
    const savedRoom = getActiveGuestRoom(playerId);
    if (savedRoom) {
      handleJoinRoom(initialName || '玩家', savedRoom);
    }
    // Run only once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleCopyInvite = async () => {
    if (!view) return;
    const shareRelay = role === 'host' ? hostShareRelayRef.current : null;
    const url = buildInviteUrl(
      window.location.origin,
      window.location.pathname,
      view.roomCode,
      shareRelay,
    );
    try {
      await navigator.clipboard.writeText(url);
      showToast(
        shareRelay
          ? `已复制跨网邀请链接（房号 ${view.roomCode}）`
          : `已复制局域网邀请链接（房号 ${view.roomCode}）`,
      );
    } catch {
      showToast(`房号 ${view.roomCode}（请手动分享链接）`);
    }
  };

  const handleToggleMute = () => {
    const next = soundEngine.toggleMute();
    setMuted(next);
  };

  const sendAction = (
    msg:
      | { type: 'START' }
      | { type: 'USE_ITEM'; itemIndex: number; targetId?: string }
      | { type: 'SHOOT'; targetId: string },
  ) => {
    soundEngine.unlock();
    if (role === 'host') {
      hostRef.current?.dispatchLocal(msg);
    } else if (role === 'guest') {
      guestRef.current?.send(msg);
    }
  };

  return (
    <div className={`app-shell ${hitFx ? 'hit-fx' : ''}`}>
      <div className="hit-flash-overlay" />
      {toast && <div className="toast-banner">{toast}</div>}

      {!view ? (
        <HomeScreen
          initialName={initialName}
          initialRoomCode={initialRoomCode}
          joiningStatus={role === 'guest' ? connectionStatus : null}
          statusMessage={statusMessage}
          diagnostics={diagnostics}
          forceRelay={forceRelay}
          hostHasTurn={hostHasTurn}
          hostSavedTurnJson={hostSavedTurnJson}
          crossNetworkEnabled={crossNetworkEnabled}
          boundRelayRoom={boundRelayRoom}
          creating={creating}
          muted={muted}
          onToggleMute={handleToggleMute}
          onChangeForceRelay={setForceRelay}
          onToggleCrossNetwork={handleToggleCrossNetwork}
          onSaveHostTurn={handleSaveHostTurn}
          onClearHostTurn={handleClearHostTurn}
          onRoomCodeChange={handleRoomCodeChange}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onRetryJoin={() => guestRef.current?.retry(forceRelay)}
          onCancelJoin={teardownSession}
        />
      ) : view.phase === 'LOBBY' ? (
        <LobbyScreen
          view={view}
          isHost={role === 'host'}
          roomUsesRelay={roomUsesRelay}
          muted={muted}
          onToggleMute={handleToggleMute}
          onCopyInvite={() => void handleCopyInvite()}
          onStartGame={() => sendAction({ type: 'START' })}
          onLeave={teardownSession}
        />
      ) : (
        <GameTable
          view={view}
          isHost={role === 'host'}
          muted={muted}
          connectionStatus={connectionStatus}
          onToggleMute={handleToggleMute}
          onCopyInvite={() => void handleCopyInvite()}
          onUseItem={(itemIndex, targetId) =>
            sendAction({ type: 'USE_ITEM', itemIndex, targetId })
          }
          onShoot={(targetId) => sendAction({ type: 'SHOOT', targetId })}
          onRestart={() => sendAction({ type: 'START' })}
          onLeave={teardownSession}
        />
      )}
    </div>
  );
};
