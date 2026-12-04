import React, { useEffect, useState } from 'react';
import { MAX_ITEMS } from '../game/engine';
import { ITEM_META, ItemType, Player, RoomView, Shell } from '../game/types';
import { ConnectionStatus } from '../net/p2p';

interface GameTableProps {
  view: RoomView;
  isHost: boolean;
  muted: boolean;
  connectionStatus: ConnectionStatus;
  canUseSecretPeek: boolean;
  localNextShell: Shell | null;
  onToggleMute: () => void;
  onCopyInvite: () => void;
  onUseItem: (itemIndex: number, targetId?: string) => void;
  onShoot: (targetId: string) => void;
  onRestart: () => void;
  onReturnToLobby: () => void;
  onLeave: () => void;
}

type TargetMode =
  | { kind: 'SHOOT' }
  | { kind: 'HANDCUFFS'; itemIndex: number }
  | null;

function renderHpPips(hp: number, maxHp: number): React.ReactNode {
  return (
    <div className="hp-row" aria-label={`血量 ${hp}/${maxHp}`}>
      {Array.from({ length: maxHp }).map((_, i) => (
        <span key={i} className={`hp-pip ${i < hp ? 'on' : ''}`}>
          {i < hp ? '⚡' : ''}
        </span>
      ))}
      <span style={{ marginLeft: 4, color: 'var(--muted)', fontSize: 11 }}>
        {hp}/{maxHp}
      </span>
    </div>
  );
}

export const GameTable: React.FC<GameTableProps> = ({
  view,
  isHost,
  muted,
  connectionStatus,
  canUseSecretPeek,
  localNextShell,
  onToggleMute,
  onCopyInvite,
  onUseItem,
  onShoot,
  onRestart,
  onReturnToLobby,
  onLeave,
}) => {
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [targetMode, setTargetMode] = useState<TargetMode>(null);
  const [confirmReturnOpen, setConfirmReturnOpen] = useState(false);
  const [secretPeekOn, setSecretPeekOn] = useState(false);

  const me = view.players.find((p) => p.id === view.myPlayerId);
  const isWaiting = Boolean(me?.waiting);
  const waitingPlayers = view.players.filter((p) => p.waiting);
  const opponents = view.players.filter(
    (p) => !p.waiting && p.id !== view.myPlayerId,
  );
  const aliveOpponents = opponents.filter((p) => p.alive);
  const uncuffedOpponents = aliveOpponents.filter((p) => !p.cuffed);

  const isMyTurn =
    view.phase === 'PLAYING' &&
    view.currentTurnId === view.myPlayerId &&
    Boolean(me?.alive) &&
    !isWaiting;

  const turnPlayer = view.players.find((p) => p.id === view.currentTurnId);
  const winner = view.players.find((p) => p.id === view.winnerId);

  useEffect(() => {
    if (!isMyTurn) {
      setSelectedSlot(null);
      setTargetMode(null);
    }
  }, [isMyTurn, view.phase, view.chamberRemaining]);

  useEffect(() => {
    if (view.phase === 'OVER' || view.phase === 'LOBBY') {
      setConfirmReturnOpen(false);
    }
  }, [view.phase]);

  useEffect(() => {
    if (!canUseSecretPeek) {
      setSecretPeekOn(false);
    }
  }, [canUseSecretPeek]);

  const canUseItemType = (item: ItemType): { ok: boolean; reason?: string } => {
    if (!isMyTurn || !me) return { ok: false, reason: '非你的回合' };
    switch (item) {
      case 'SAW':
        return view.sawedOff
          ? { ok: false, reason: '枪管已锯短' }
          : { ok: true };
      case 'CIGARETTE':
        return me.hp >= me.maxHp
          ? { ok: false, reason: '血量已满' }
          : { ok: true };
      case 'HANDCUFFS':
        if (view.cuffsUsedThisTurn) {
          return { ok: false, reason: '本回合已使用手铐' };
        }
        return uncuffedOpponents.length === 0
          ? { ok: false, reason: '暂无可拷对手' }
          : { ok: true };
      case 'MAGNIFIER':
      case 'BEER':
      case 'INVERTER':
        return view.chamberRemaining > 0
          ? { ok: true }
          : { ok: false, reason: '弹仓为空' };
    }
  };

  const handleConfirmSelectedItem = () => {
    if (selectedSlot === null || !me) return;
    const item = me.items[selectedSlot];
    if (!item) return;

    if (item === 'HANDCUFFS') {
      if (uncuffedOpponents.length === 1) {
        onUseItem(selectedSlot, uncuffedOpponents[0].id);
        setSelectedSlot(null);
        setTargetMode(null);
      } else if (uncuffedOpponents.length > 1) {
        setTargetMode({ kind: 'HANDCUFFS', itemIndex: selectedSlot });
        setSelectedSlot(null);
      }
      return;
    }

    onUseItem(selectedSlot);
    setSelectedSlot(null);
  };

  const handleShootOpponentClick = () => {
    if (!isMyTurn || aliveOpponents.length === 0) return;
    setSelectedSlot(null);
    if (aliveOpponents.length === 1) {
      onShoot(aliveOpponents[0].id);
      setTargetMode(null);
    } else {
      setTargetMode({ kind: 'SHOOT' });
    }
  };

  const handleOpponentCardClick = (opp: Player) => {
    if (!isMyTurn || !targetMode || !opp.alive) return;
    if (targetMode.kind === 'SHOOT') {
      onShoot(opp.id);
      setTargetMode(null);
    } else if (targetMode.kind === 'HANDCUFFS' && !opp.cuffed) {
      onUseItem(targetMode.itemIndex, opp.id);
      setTargetMode(null);
    }
  };

  const isOppTargetable = (opp: Player): boolean => {
    if (!isMyTurn || !targetMode || !opp.alive) return false;
    if (targetMode.kind === 'SHOOT') return true;
    return targetMode.kind === 'HANDCUFFS' && !opp.cuffed;
  };

  const selectedItemType =
    selectedSlot !== null && me ? me.items[selectedSlot] : undefined;
  const selectedItemCheck = selectedItemType
    ? canUseItemType(selectedItemType)
    : null;

  const lastShotShooter = view.lastShot
    ? view.players.find((p) => p.id === view.lastShot?.shooterId)
    : null;
  const lastShotTarget = view.lastShot
    ? view.players.find((p) => p.id === view.lastShot?.targetId)
    : null;

  return (
    <div className="table-layout">
      {/* Top utility bar */}
      <div className="utility-bar">
        <div className="utility-left">
          <span className="pill">房号 {view.roomCode}</span>
          <button type="button" className="pill" onClick={onCopyInvite}>
            🔗 邀请
          </button>
          {isHost && (
            <span className="pill pill-host">
              你是房主，对局中请勿刷新或切后台
            </span>
          )}
          {!isHost && connectionStatus === 'reconnecting' && (
            <span className="pill pill-warn">正在重连房主...</span>
          )}
          {waitingPlayers.length > 0 && (
            <span className="pill pill-waiting">
              👀 候场: {waitingPlayers.map((p) => p.name).join('、')}
            </span>
          )}
        </div>
        <div className="utility-right">
          {canUseSecretPeek && (
            <button
              type="button"
              className={`secret-dot-btn ${secretPeekOn ? 'on' : ''}`}
              onClick={() => setSecretPeekOn((prev) => !prev)}
              aria-label="状态辅助开关"
            >
              <span className="secret-dot" />
            </button>
          )}
          <button
            type="button"
            className="pill"
            onClick={onToggleMute}
            aria-label="切换静音"
          >
            {muted ? '🔇' : '🔊'}
          </button>
          {isHost && view.phase !== 'OVER' && (
            <button
              type="button"
              className="pill pill-subtle"
              onClick={() => setConfirmReturnOpen(true)}
            >
              返回大厅
            </button>
          )}
          <button type="button" className="pill" onClick={onLeave}>
            {!isHost && isWaiting ? '退出房间' : '退出'}
          </button>
        </div>
      </div>

      {/* Top opponents area */}
      <div className="opponents-row">
        {opponents.map((opp) => {
          const active = view.currentTurnId === opp.id && view.phase === 'PLAYING';
          const targetable = isOppTargetable(opp);
          return (
            <button
              key={opp.id}
              type="button"
              disabled={!targetable}
              onClick={() => handleOpponentCardClick(opp)}
              className={`opp-card ${active ? 'active-turn' : ''} ${
                targetable ? 'targetable' : ''
              } ${!opp.alive ? 'dead' : ''}`}
              style={{ opacity: opp.alive ? 1 : 0.42, cursor: targetable ? 'pointer' : 'default' }}
            >
              <div className="opp-head">
                <span className="opp-name">
                  <span className={`dot ${opp.online ? 'dot-on' : 'dot-off'}`} />
                  {opp.name}
                </span>
                <span>
                  {opp.cuffed ? '⛓️ ' : ''}
                  {!opp.alive ? '💀' : active ? '🎯' : ''}
                </span>
              </div>
              {renderHpPips(opp.hp, opp.maxHp)}
              <div className="opp-items">
                {opp.items.length === 0 ? (
                  <span style={{ color: 'var(--muted)', fontSize: 11 }}>无道具</span>
                ) : (
                  opp.items.map((it, idx) => (
                    <span key={idx} title={ITEM_META[it].label}>
                      {ITEM_META[it].emoji}
                    </span>
                  ))
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Center table area */}
      <div className="center-table">
        <div className="table-status-row">
          <div className="shells-badge">
            <span>第 {view.roundNumber} 轮</span>
            <span>|</span>
            <span>🔴×{view.roundLoadSummary.live}</span>
            <span>⚪×{view.roundLoadSummary.blank}</span>
            <span>|</span>
            <span>余 {view.chamberRemaining} 发</span>
          </div>

          {view.sawedOff && (
            <div className="saw-badge">🔥 下发伤害×2</div>
          )}
        </div>

        {view.myPeek && (
          <div className="peek-banner">
            🔍 放大镜私密情报：下一发是{' '}
            {view.myPeek === 'LIVE' ? '🔴 实弹' : '⚪ 空包弹'}
          </div>
        )}

        <div className="stage-spotlight">
          {view.phase === 'LOAD_CHAMBER' && (
            <div className="load-banner">
              <div style={{ fontSize: 12, color: '#fcd34d', marginBottom: 4 }}>
                正在随机装填子弹并派发 2 件道具（顺序未知）
              </div>
              <div className="load-counts">
                🔴×{view.roundLoadSummary.live} &nbsp;&nbsp; ⚪×
                {view.roundLoadSummary.blank}
              </div>
            </div>
          )}

          {view.phase === 'SHOT_RESULT' && view.lastShot && (
            <div
              className={`shot-banner ${
                view.lastShot.shell === 'LIVE' ? 'live' : 'blank'
              }`}
            >
              {view.lastShot.shell === 'LIVE'
                ? `💥 实弹命中！${lastShotShooter?.name ?? ''} → ${
                    lastShotTarget?.id === lastShotShooter?.id
                      ? '自己'
                      : (lastShotTarget?.name ?? '')
                  } (-${view.lastShot.damage} HP)`
                : `💨 咔哒，空包弹！${lastShotShooter?.name ?? ''} → ${
                    lastShotTarget?.id === lastShotShooter?.id
                      ? '自己（再行动一回合）'
                      : (lastShotTarget?.name ?? '')
                  }`}
            </div>
          )}

          {view.phase === 'PLAYING' && (
            <div className="headline-event">{view.lastEventText}</div>
          )}
        </div>

        <div className="event-history">
          {view.eventLog.map((line, i) => (
            <div key={i} className="event-line">
              {line}
            </div>
          ))}
        </div>

        {canUseSecretPeek && secretPeekOn && localNextShell && (
          <span className="secret-shell-corner" aria-hidden="true">
            {localNextShell === 'LIVE' ? '🔴' : '⚪'}
          </span>
        )}
      </div>

      {/* Bottom self area */}
      {isWaiting ? (
        <div className="self-panel">
          <div className="self-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <strong style={{ fontSize: 14 }}>{me?.name ?? '我'}</strong>
            </div>
            <span className="turn-tag">👀 观战席</span>
          </div>
          <div className="waiting-notice-bar">
            <span>观战候场中 · 下一局或房主返回大厅后自动加入</span>
            {!isHost && (
              <button type="button" className="btn-ghost btn-sm" onClick={onLeave}>
                退出房间
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className={`self-panel ${isMyTurn ? 'my-turn' : ''}`}>
        <div className="self-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <strong style={{ fontSize: 14 }}>
              {me?.name ?? '我'}
              {me?.cuffed ? ' ⛓️' : ''}
              {me && !me.alive ? ' 💀' : ''}
            </strong>
            {me && renderHpPips(me.hp, me.maxHp)}
          </div>
          <span className={`turn-tag ${isMyTurn ? 'active' : ''}`}>
            {view.phase === 'LOAD_CHAMBER'
              ? '装弹中...'
              : view.phase === 'SHOT_RESULT'
                ? '开火结算中...'
                : isMyTurn
                  ? '⚡ 你的回合'
                  : `等待 ${turnPlayer?.name ?? '...'} 行动`}
          </span>
        </div>

        {targetMode && isMyTurn && (
          <div className="confirm-strip">
            <span className="confirm-desc">
              {targetMode.kind === 'SHOOT'
                ? '🎯 请点击上方要开枪的对手卡片'
                : '⛓️ 请点击上方要拷住的对手卡片'}
            </span>
            <button
              type="button"
              className="btn-ghost btn-sm"
              onClick={() => setTargetMode(null)}
            >
              取消
            </button>
          </div>
        )}

        {!targetMode && selectedItemType && selectedSlot !== null && (
          <div className="confirm-strip">
            <span className="confirm-desc">
              <strong>
                {ITEM_META[selectedItemType].emoji}{' '}
                {ITEM_META[selectedItemType].label}
              </strong>
              ：{ITEM_META[selectedItemType].shortDesc}
            </span>
            <div className="confirm-actions">
              <button
                type="button"
                className="btn-amber btn-sm"
                disabled={!selectedItemCheck?.ok}
                onClick={handleConfirmSelectedItem}
              >
                {selectedItemCheck?.ok
                  ? '确认使用'
                  : (selectedItemCheck?.reason ?? '不可用')}
              </button>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() => setSelectedSlot(null)}
              >
                取消
              </button>
            </div>
          </div>
        )}

        <div className="items-grid">
          {Array.from({ length: MAX_ITEMS }).map((_, idx) => {
            const item = me?.items[idx];
            if (!item) {
              return (
                <div key={idx} className="item-slot empty">
                  <span>—</span>
                </div>
              );
            }
            const meta = ITEM_META[item];
            const check = canUseItemType(item);
            const selected = selectedSlot === idx;
            return (
              <button
                key={idx}
                type="button"
                className={`item-slot ${selected ? 'selected' : ''}`}
                disabled={!isMyTurn}
                style={{ opacity: isMyTurn && !check.ok ? 0.48 : undefined }}
                onClick={() => {
                  setTargetMode(null);
                  setSelectedSlot(selected ? null : idx);
                }}
              >
                <span className="item-emoji">{meta.emoji}</span>
                <span className="item-name">{meta.label}</span>
              </button>
            );
          })}
        </div>

        <div className="shoot-row">
          <button
            type="button"
            className="shoot-btn shoot-self"
            disabled={!isMyTurn || !me || view.chamberRemaining === 0}
            onClick={() => {
              if (!me) return;
              setSelectedSlot(null);
              setTargetMode(null);
              onShoot(me.id);
            }}
          >
            🔫 朝自己开枪
          </button>
          <button
            type="button"
            className="shoot-btn shoot-opp"
            disabled={
              !isMyTurn || aliveOpponents.length === 0 || view.chamberRemaining === 0
            }
            onClick={handleShootOpponentClick}
          >
            🎯 朝对手开枪
          </button>
        </div>
      </div>
      )}

      {/* Confirm return to lobby modal */}
      {confirmReturnOpen && isHost && view.phase !== 'OVER' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <h3 style={{ margin: 0, fontSize: 18 }}>确认返回组队大厅？</h3>
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              将清空当前对局进度并保持房间号与 P2P 连接不断开，所有玩家同步返回大厅。
            </div>
            <div className="modal-actions-row">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setConfirmReturnOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="btn-amber"
                onClick={() => {
                  setConfirmReturnOpen(false);
                  onReturnToLobby();
                }}
              >
                确认返回
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OVER modal */}
      {view.phase === 'OVER' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div style={{ fontSize: 38 }}>🏆</div>
            <h2 style={{ margin: 0, fontSize: 22 }}>
              {winner
                ? winner.id === view.myPlayerId
                  ? '你活到了最后！'
                  : `${winner.name} 获胜！`
                : '对局结束'}
            </h2>
            <div style={{ fontSize: 13, color: 'var(--muted)' }}>
              {view.lastEventText}
            </div>
            {isHost ? (
              <div className="modal-actions-row">
                <button type="button" className="btn-primary" onClick={onRestart}>
                  🔄 再来一局
                </button>
                <button type="button" className="btn-ghost" onClick={onReturnToLobby}>
                  返回大厅
                </button>
              </div>
            ) : (
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>
                等待房主点击“再来一局”...
              </div>
            )}
            <button type="button" className="btn-ghost" onClick={onLeave}>
              {!isHost && isWaiting ? '退出房间' : '离开房间'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
