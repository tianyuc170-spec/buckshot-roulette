import React, { useState } from 'react';
import { ConnectionStatus, GuestDiagnostics } from '../net/p2p';

interface HomeScreenProps {
  initialName: string;
  initialRoomCode: string;
  joiningStatus: ConnectionStatus | null;
  statusMessage: string | null;
  diagnostics: GuestDiagnostics | null;
  forceRelay: boolean;
  creating: boolean;
  muted: boolean;
  onToggleMute: () => void;
  onChangeForceRelay: (checked: boolean) => void;
  onCreateRoom: (name: string) => void;
  onJoinRoom: (name: string, roomCode: string) => void;
  onRetryJoin: () => void;
  onCancelJoin: () => void;
}

export const HomeScreen: React.FC<HomeScreenProps> = ({
  initialName,
  initialRoomCode,
  joiningStatus,
  statusMessage,
  diagnostics,
  forceRelay,
  creating,
  muted,
  onToggleMute,
  onChangeForceRelay,
  onCreateRoom,
  onJoinRoom,
  onRetryJoin,
  onCancelJoin,
}) => {
  const [name, setName] = useState(initialName);
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [localError, setLocalError] = useState<string | null>(null);

  const normalizedName = name.trim() || '玩家';

  const handleCreate = () => {
    setLocalError(null);
    onCreateRoom(normalizedName);
  };

  const handleJoin = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = roomCode.replace(/\D/g, '');
    if (cleaned.length !== 4) {
      setLocalError('请输入 4 位数字房间号');
      return;
    }
    setLocalError(null);
    onJoinRoom(normalizedName, cleaned);
  };

  const busy = creating || joiningStatus === 'connecting';

  return (
    <div className="center-screen">
      <div className="top-right-corner">
        <button
          type="button"
          className="icon-btn"
          onClick={onToggleMute}
          aria-label="切换静音"
        >
          {muted ? '🔇 静音' : '🔊 音效'}
        </button>
      </div>

      <div className="card-panel">
        <div className="brand-header">
          <h1 className="brand-title">🔫 恶魔轮盘</h1>
          <p className="brand-sub">纯前端 P2P 联机版 · 2~4 人开黑 · 零服务器</p>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="nickname-input">
            你的昵称
          </label>
          <input
            id="nickname-input"
            className="text-input"
            maxLength={12}
            placeholder="输入昵称（最多 12 字）"
            value={name}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        </div>

        <button
          type="button"
          className="btn-primary"
          onClick={handleCreate}
          disabled={busy}
        >
          {creating ? '正在生成房间号...' : '创建房间（当房主）'}
        </button>

        <div className="divider">或者加入朋友的房间</div>

        <form className="join-row" onSubmit={handleJoin}>
          <input
            className="text-input room-input"
            inputMode="numeric"
            maxLength={4}
            placeholder="4位房号"
            value={roomCode}
            onChange={(e) =>
              setRoomCode(e.target.value.replace(/\D/g, '').slice(0, 4))
            }
            disabled={busy}
          />
          <button
            type="submit"
            className="btn-amber"
            disabled={busy || roomCode.length !== 4}
          >
            {joiningStatus === 'connecting' ? '连接中...' : '加入'}
          </button>
        </form>

        <label className="relay-toggle">
          <input
            type="checkbox"
            checked={forceRelay}
            onChange={(e) => onChangeForceRelay(e.target.checked)}
            disabled={busy}
          />
          <span>网络受限时强制走中继（Relay）</span>
        </label>

        {localError && <div className="error-box">{localError}</div>}

        {(joiningStatus === 'connecting' || joiningStatus === 'reconnecting') && (
          <div className="error-box" style={{ borderColor: 'var(--amber)', background: 'var(--amber-soft)' }}>
            <div>
              {joiningStatus === 'reconnecting'
                ? statusMessage ?? `正在重连房主（${roomCode}），最多等待 15 秒...`
                : `正在连接房主（${roomCode}），最多等待 15 秒...`}
            </div>
            {diagnostics && (
              <div className="diag-block">
                <div className="diag-stage">{diagnostics.stage}</div>
                <div className="diag-line">
                  ICE 状态：{diagnostics.iceState ?? 'waiting'}
                  {forceRelay ? ' · Relay' : ''}
                </div>
              </div>
            )}
            <button type="button" className="btn-ghost btn-sm" onClick={onCancelJoin}>
              取消连接
            </button>
          </div>
        )}

        {joiningStatus === 'failed' && (
          <div className="error-box">
            <div>{statusMessage ?? '连接房主失败，建议切换 Wi-Fi/流量、勾选强制中继或换人建房'}</div>
            {diagnostics && (
              <div className="diag-line">
                阶段：{diagnostics.stage} · ICE：{diagnostics.iceState ?? 'none'}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" className="btn-primary btn-sm" onClick={onRetryJoin}>
                一键重试
              </button>
              <button type="button" className="btn-ghost btn-sm" onClick={onCancelJoin}>
                返回
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
