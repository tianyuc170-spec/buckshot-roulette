import React from 'react';
import { MAX_PLAYERS, MIN_PLAYERS } from '../game/engine';
import { RoomView } from '../game/types';

interface LobbyScreenProps {
  view: RoomView;
  isHost: boolean;
  roomUsesRelay: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onCopyInvite: () => void;
  onStartGame: () => void;
  onKickPlayer: (targetId: string) => void;
  onLeave: () => void;
}

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  view,
  isHost,
  roomUsesRelay,
  muted,
  onToggleMute,
  onCopyInvite,
  onStartGame,
  onKickPlayer,
  onLeave,
}) => {
  const canStart =
    isHost &&
    view.players.length >= MIN_PLAYERS &&
    view.players.length <= MAX_PLAYERS;

  const emptySeats = Math.max(0, MAX_PLAYERS - view.players.length);

  return (
    <div className="center-screen">
      <div className="top-right-corner">
        <button type="button" className="icon-btn" onClick={onToggleMute}>
          {muted ? '🔇' : '🔊'}
        </button>
        <button type="button" className="icon-btn" onClick={onLeave}>
          {isHost ? '退出' : '退出房间'}
        </button>
      </div>

      <div className="card-panel">
        <div className="lobby-code-bar">
          <div>
            <div className="field-label">
              房间号 · {roomUsesRelay ? '🌐 跨网中继' : '🏠 仅局域网'}
            </div>
            <div className="lobby-code">{view.roomCode}</div>
          </div>
          <button type="button" className="btn-amber btn-sm" onClick={onCopyInvite}>
            🔗 复制邀请链接
          </button>
        </div>

        <div className="seat-list">
          {view.players.map((p) => (
            <div key={p.id} className="seat-item">
              <span>
                <span className={`dot ${p.online ? 'dot-on' : 'dot-off'}`} />
                {p.id === view.hostId ? '👑 ' : ''}
                {p.name}
                {p.id === view.myPlayerId ? '（我）' : ''}
              </span>
              <span className="seat-actions">
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                  {p.online ? '已就绪' : '掉线中'}
                </span>
                {isHost && p.id !== view.hostId && (
                  <button
                    type="button"
                    className="btn-ghost btn-xs"
                    onClick={() => onKickPlayer(p.id)}
                  >
                    移出
                  </button>
                )}
              </span>
            </div>
          ))}

          {Array.from({ length: emptySeats }).map((_, idx) => (
            <div key={`empty-${idx}`} className="seat-item seat-empty">
              <span>等待好友加入...</span>
              <span style={{ fontSize: 12 }}>空位</span>
            </div>
          ))}
        </div>

        {isHost ? (
          <>
            <button
              type="button"
              className="btn-primary"
              disabled={!canStart}
              onClick={onStartGame}
            >
              {canStart
                ? `开始对局（${view.players.length} 人）`
                : `至少需要 ${MIN_PLAYERS} 名玩家`}
            </button>
            <div className="host-note">
              你是房主，开局后请勿刷新或切后台，否则房间会关闭
            </div>
          </>
        ) : (
          <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--muted)' }}>
            已连接房主，等待房主点击“开始对局”...
          </div>
        )}
      </div>
    </div>
  );
};
