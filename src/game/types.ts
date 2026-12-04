export const SPECIAL_PLAYER_NAME = 'x';

export type Phase = 'LOBBY' | 'LOAD_CHAMBER' | 'PLAYING' | 'SHOT_RESULT' | 'OVER';

export type Shell = 'LIVE' | 'BLANK';

export type ItemType =
  | 'MAGNIFIER'
  | 'BEER'
  | 'SAW'
  | 'CIGARETTE'
  | 'INVERTER'
  | 'HANDCUFFS';

export type SfxType = 'LOAD' | 'ITEM' | 'BLANK' | 'LIVE' | 'WIN';

export interface SfxEvent {
  type: SfxType;
  seq: number;
}

export interface Player {
  id: string;
  name: string;
  alive: boolean;
  online: boolean;
  waiting: boolean;
  hp: number;
  maxHp: number;
  cuffed: boolean;
  items: ItemType[];
}

export interface LastShot {
  shooterId: string;
  targetId: string;
  shell: Shell;
  damage: number;
}

export interface RoundLoadSummary {
  live: number;
  blank: number;
}

export interface GameState {
  roomCode: string;
  hostId: string;
  phase: Phase;
  players: Player[];
  currentTurnIndex: number;
  chamber: Shell[];
  roundLoadSummary: RoundLoadSummary;
  sawedOff: boolean;
  cuffsUsedThisTurn: boolean;
  privatePeek: Record<string, Shell | null>;
  lastShot: LastShot | null;
  winnerId: string | null;
  sfxSeq: number;
  sfx?: SfxEvent;
  lastEventText: string;
  eventLog: string[];
  roundNumber: number;
}

export interface RoomView {
  roomCode: string;
  hostId: string;
  myPlayerId: string;
  phase: Phase;
  players: Player[];
  currentTurnId: string | null;
  chamberRemaining: number;
  roundLoadSummary: RoundLoadSummary;
  sawedOff: boolean;
  cuffsUsedThisTurn: boolean;
  myPeek: Shell | null;
  lastShot: LastShot | null;
  winnerId: string | null;
  sfx?: SfxEvent;
  lastEventText: string;
  eventLog: string[];
  roundNumber: number;
}

export type ClientMsg =
  | { type: 'JOIN'; playerId: string; name: string }
  | { type: 'START' }
  | { type: 'RETURN_TO_LOBBY' }
  | { type: 'KICK'; targetId: string }
  | { type: 'LEAVE'; playerId: string }
  | { type: 'USE_ITEM'; itemIndex: number; targetId?: string }
  | { type: 'SHOOT'; targetId: string };

export type HostMsg =
  | { type: 'VIEW'; view: RoomView }
  | { type: 'ERROR'; message: string; fatal?: boolean };

export interface ItemMeta {
  emoji: string;
  label: string;
  shortDesc: string;
}

export const ALL_ITEMS: readonly ItemType[] = [
  'MAGNIFIER',
  'BEER',
  'SAW',
  'CIGARETTE',
  'INVERTER',
  'HANDCUFFS',
];

export const ITEM_META: Record<ItemType, ItemMeta> = {
  MAGNIFIER: {
    emoji: '🔍',
    label: '放大镜',
    shortDesc: '私密查看枪膛内下一发子弹是实弹还是空包弹。',
  },
  BEER: {
    emoji: '🍺',
    label: '啤酒',
    shortDesc: '直接退掉当前枪膛内这发子弹并公开其真假。',
  },
  SAW: {
    emoji: '🪚',
    label: '手锯',
    shortDesc: '锯短枪管，下一发若为实弹伤害翻倍至 2 点。',
  },
  CIGARETTE: {
    emoji: '🚬',
    label: '香烟',
    shortDesc: '回复 1 点生命值（不超过上限 4 点）。',
  },
  INVERTER: {
    emoji: '🔄',
    label: '逆转器',
    shortDesc: '将枪膛内当前这发子弹的实弹/空包弹属性反转。',
  },
  HANDCUFFS: {
    emoji: '⛓️',
    label: '手铐',
    shortDesc: '拷住一名未戴手铐的对手，跳过其下一个回合。',
  },
};
