const PLAYER_ID_KEY = 'buckshot_player_id';
const PLAYER_NAME_KEY = 'buckshot_player_name';

function fallbackUuid(): string {
  const bytes = new Array<string>(16);
  for (let i = 0; i < 16; i += 1) {
    bytes[i] = Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return `${bytes.slice(0, 4).join('')}-${bytes.slice(4, 6).join('')}-${bytes.slice(6, 8).join('')}-${bytes.slice(8, 10).join('')}-${bytes.slice(10, 16).join('')}`;
}

export function getUidOverride(): string | null {
  try {
    const uid = new URLSearchParams(window.location.search).get('uid');
    return uid && uid.trim() ? uid.trim() : null;
  } catch {
    return null;
  }
}

export function getPlayerId(): string {
  const override = getUidOverride();
  if (override) {
    return override;
  }

  try {
    const existing = window.localStorage.getItem(PLAYER_ID_KEY);
    if (existing && existing.trim()) {
      return existing.trim();
    }
    const created =
      typeof window.crypto?.randomUUID === 'function'
        ? window.crypto.randomUUID()
        : fallbackUuid();
    window.localStorage.setItem(PLAYER_ID_KEY, created);
    return created;
  } catch {
    return fallbackUuid();
  }
}

export function getInitialRoomCode(): string {
  try {
    const raw = new URLSearchParams(window.location.search).get('room') ?? '';
    return raw.replace(/\D/g, '').slice(0, 4);
  } catch {
    return '';
  }
}

export function getSavedName(): string {
  const override = getUidOverride();
  try {
    const key = override ? `${PLAYER_NAME_KEY}_${override}` : PLAYER_NAME_KEY;
    const saved = window.localStorage.getItem(key);
    if (saved && saved.trim()) {
      return saved.trim();
    }
    if (override) {
      return override.slice(0, 12);
    }
    return '';
  } catch {
    return override ? override.slice(0, 12) : '';
  }
}

export function saveName(name: string): void {
  const override = getUidOverride();
  const trimmed = name.trim().slice(0, 12);
  try {
    const key = override ? `${PLAYER_NAME_KEY}_${override}` : PLAYER_NAME_KEY;
    window.localStorage.setItem(key, trimmed);
  } catch {
    // ignore storage errors
  }
}

const ACTIVE_ROOM_KEY = 'buckshot_active_guest_room';

export function getActiveGuestRoom(playerId: string): string | null {
  try {
    const val = window.sessionStorage.getItem(`${ACTIVE_ROOM_KEY}_${playerId}`);
    return val && /^\d{4}$/.test(val) ? val : null;
  } catch {
    return null;
  }
}

export function setActiveGuestRoom(playerId: string, roomCode: string | null): void {
  try {
    const key = `${ACTIVE_ROOM_KEY}_${playerId}`;
    if (roomCode) {
      window.sessionStorage.setItem(key, roomCode);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // ignore storage errors
  }
}
