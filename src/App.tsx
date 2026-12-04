import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { soundEngine } from './audio';
import { GameTable } from './components/GameTable';
import { HomeScreen } from './components/HomeScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { ClientMsg, RoomView, Shell, SPECIAL_PLAYER_NAME } from './game/types';
import { useHostGuard } from './hooks/useHostGuard';
import {
  buildInviteUrl,
  clearHostTurnServers,
  getHostCrossNetworkPreference,
  getHostSavedTurnJson,
  getHostSavedTurnServers,
  getInviteContextFromUrl,
  mergeWithPublicStun,
  resolveGuestIceServers,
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
  const inviteContext = useMemo(() => getInviteContextFromUrl(), []);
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
  const [roomUsesRelay, setRoomUsesRelay] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [muted, setMuted] = useState<boolean>(() => soundEngine.isMuted());
  const [hitFx, setHitFx] = useState(false);
  const [localNextShell, setLocalNextShell] = useState<Shell | null>(null);

  const hostRef = useRef<HostSession | null>(null);
  const guestRef = useRef<GuestSession | null>(null);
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
      setLocalNextShell(hostRef.current ? hostRef.current.getLocalNextShell() : null);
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

  const teardownSession = useCallback(() => {
    hostRef.current?.destroy();
    hostRef.current = null;
    guestRef.current?.destroy();
    guestRef.current = null;
    setActiveGuestRoom(playerId, null);
    setRole('none');
    setCreating(false);
    setView(null);
    setStatusMessage(null);
    setDiagnostics(null);
    setRoomUsesRelay(false);
    setLocalNextShell(null);
    lastSfxSeqRef.current = null;
  }, [playerId]);

  const handleExplicitLeave = useCallback(() => {
    if (role === 'guest' && guestRef.current) {
      guestRef.current.sendAndDestroy({ type: 'LEAVE', playerId });
      guestRef.current = null;
      setActiveGuestRoom(playerId, null);
      setRole('none');
      setCreating(false);
      setView(null);
      setStatusMessage(null);
      setDiagnostics(null);
      setRoomUsesRelay(false);
      setLocalNextShell(null);
      lastSfxSeqRef.current = null;
      return;
    }
    teardownSession();
  }, [playerId, role, teardownSession]);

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
    setForceRelay(false);
    showToast('已清空本机跨网中继配置');
  };

  const handleCreateRoom = (name: string) => {
    soundEngine.unlock();
    saveName(name);
    teardownSession();

    const ownTurnServers = getHostSavedTurnServers();
    const useCrossNetwork =
      crossNetworkEnabled && ownTurnServers !== null && ownTurnServers.length > 0;
    const hostIceServers =
      useCrossNetwork && ownTurnServers
        ? mergeWithPublicStun(ownTurnServers)
        : [];
    const hostForceRelay = useCrossNetwork && forceRelay;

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
          setLocalNextShell(hostRef.current?.getLocalNextShell() ?? null);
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
      hostForceRelay,
    );
  };

  const handleJoinRoom = useCallback(
    (name: string, roomCode: string) => {
      soundEngine.unlock();
      saveName(name);
      teardownSession();

      const ownTurnServers = getHostSavedTurnServers();
      const guestIceServers = resolveGuestIceServers(
        inviteContext.forceLanFromUrl,
        ownTurnServers,
      );
      const canGuestForceRelay =
        !inviteContext.forceLanFromUrl &&
        ownTurnServers !== null &&
        ownTurnServers.length > 0;
      const guestForceRelay = canGuestForceRelay && forceRelay;
      const useCrossNetwork = !inviteContext.forceLanFromUrl;

      setActiveGuestRoom(playerId, roomCode);
      setRole('guest');
      setConnectionStatus('connecting');
      setStatusMessage(null);
      setRoomUsesRelay(useCrossNetwork);
      setDiagnostics({
        stage: useCrossNetwork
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
        guestForceRelay,
      );
    },
    [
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
    const url = buildInviteUrl(
      window.location.origin,
      window.location.pathname,
      view.roomCode,
      roomUsesRelay,
    );
    try {
      await navigator.clipboard.writeText(url);
      showToast(
        roomUsesRelay
          ? `已复制邀请链接（房号 ${view.roomCode}）`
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
      | { type: 'RETURN_TO_LOBBY' }
      | { type: 'KICK'; targetId: string }
      | { type: 'USE_ITEM'; itemIndex: number; targetId?: string }
      | { type: 'SHOOT'; targetId: string },
  ) => {
    soundEngine.unlock();
    if (role === 'host') {
      hostRef.current?.dispatchLocal(msg as ClientMsg);
    } else if (role === 'guest') {
      guestRef.current?.send(msg);
    }
  };

  const hostPlayer =
    role === 'host' && view
      ? view.players.find((p) => p.id === view.hostId)
      : undefined;
  const canUseSecretPeek =
    role === 'host' &&
    view !== null &&
    view.phase !== 'LOBBY' &&
    hostPlayer?.name === SPECIAL_PLAYER_NAME;
  const meInView = view
    ? view.players.find((p) => p.id === view.myPlayerId)
    : undefined;

  return (
    <div className={`app-shell ${hitFx ? 'hit-fx' : ''}`}>
      <div className="hit-flash-overlay" />
      {toast && <div className="toast-banner">{toast}</div>}

      {!view ? (
        <HomeScreen
          initialName={initialName}
          initialRoomCode={initialRoomCode}
          forceLanFromUrl={inviteContext.forceLanFromUrl}
          joiningStatus={role === 'guest' ? connectionStatus : null}
          statusMessage={statusMessage}
          diagnostics={diagnostics}
          forceRelay={forceRelay}
          hostHasTurn={hostHasTurn}
          hostSavedTurnJson={hostSavedTurnJson}
          crossNetworkEnabled={crossNetworkEnabled}
          creating={creating}
          muted={muted}
          onToggleMute={handleToggleMute}
          onChangeForceRelay={setForceRelay}
          onToggleCrossNetwork={handleToggleCrossNetwork}
          onSaveHostTurn={handleSaveHostTurn}
          onClearHostTurn={handleClearHostTurn}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onRetryJoin={() =>
            guestRef.current?.retry(
              !inviteContext.forceLanFromUrl && hostHasTurn && forceRelay,
            )
          }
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
          onKickPlayer={(targetId) => sendAction({ type: 'KICK', targetId })}
          onLeave={role === 'host' ? teardownSession : handleExplicitLeave}
        />
      ) : (
        <GameTable
          view={view}
          isHost={role === 'host'}
          muted={muted}
          connectionStatus={connectionStatus}
          canUseSecretPeek={canUseSecretPeek}
          localNextShell={canUseSecretPeek ? localNextShell : null}
          onToggleMute={handleToggleMute}
          onCopyInvite={() => void handleCopyInvite()}
          onUseItem={(itemIndex, targetId) =>
            sendAction({ type: 'USE_ITEM', itemIndex, targetId })
          }
          onShoot={(targetId) => sendAction({ type: 'SHOOT', targetId })}
          onRestart={() => sendAction({ type: 'START' })}
          onReturnToLobby={() => sendAction({ type: 'RETURN_TO_LOBBY' })}
          onLeave={
            role !== 'host' && meInView?.waiting
              ? handleExplicitLeave
              : teardownSession
          }
        />
      )}
    </div>
  );
};
