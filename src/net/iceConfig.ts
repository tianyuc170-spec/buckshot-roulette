/**
 * 公共 STUN 服务器列表：
 * 客机在非 lan=1 模式下默认使用，用于获取公网反射地址并与房主 TURN 中继建联。
 */
export const PUBLIC_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.qq.com:3478' },
  { urls: 'stun:stun.miwifi.com:3478' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.relay.metered.ca:80' },
];

const HOST_TURN_STORAGE_KEY = 'buckshot_host_turn_ice_servers';
const HOST_CROSS_NETWORK_KEY = 'buckshot_host_cross_network_enabled';

export interface InviteContext {
  initialRoomCode: string;
  forceLanFromUrl: boolean;
}

export type ValidationResult =
  | { ok: true; servers: RTCIceServer[] }
  | { ok: false; error: string };

function isAllowedIceUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  return (
    normalized.startsWith('stun:') ||
    normalized.startsWith('turn:') ||
    normalized.startsWith('turns:')
  );
}

function isTurnUrl(url: string): boolean {
  const normalized = url.trim().toLowerCase();
  return normalized.startsWith('turn:') || normalized.startsWith('turns:');
}

export function hasTurnServers(servers: RTCIceServer[]): boolean {
  return servers.some((entry) => {
    const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
    return urls.some((u) => isTurnUrl(u));
  });
}

export function validateIceServers(raw: unknown): ValidationResult {
  if (!Array.isArray(raw) || raw.length === 0) {
    return { ok: false, error: '配置必须是非空的 iceServers JSON 数组' };
  }

  const normalized: RTCIceServer[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return { ok: false, error: `第 ${i + 1} 项必须是对象` };
    }

    const record = item as Record<string, unknown>;
    let urls: string | string[];
    if (typeof record.urls === 'string') {
      if (!isAllowedIceUrl(record.urls)) {
        return {
          ok: false,
          error: `第 ${i + 1} 项 urls 必须以 stun: / turn: / turns: 开头`,
        };
      }
      urls = record.urls.trim();
    } else if (Array.isArray(record.urls) && record.urls.length > 0) {
      const cleanedUrls: string[] = [];
      for (const u of record.urls) {
        if (typeof u !== 'string' || !isAllowedIceUrl(u)) {
          return {
            ok: false,
            error: `第 ${i + 1} 项 urls 数组存在无效地址`,
          };
        }
        cleanedUrls.push(u.trim());
      }
      urls = cleanedUrls;
    } else {
      return { ok: false, error: `第 ${i + 1} 项缺少有效的 urls 字段` };
    }

    if (record.username !== undefined && typeof record.username !== 'string') {
      return { ok: false, error: `第 ${i + 1} 项 username 必须是字符串` };
    }
    if (
      record.credential !== undefined &&
      typeof record.credential !== 'string'
    ) {
      return { ok: false, error: `第 ${i + 1} 项 credential 必须是字符串` };
    }

    const cleanEntry: RTCIceServer = { urls };
    if (record.username !== undefined) {
      cleanEntry.username = record.username;
    }
    if (record.credential !== undefined) {
      cleanEntry.credential = record.credential;
    }
    normalized.push(cleanEntry);
  }

  if (!hasTurnServers(normalized)) {
    return {
      ok: false,
      error: '请至少包含一条 turn: 或 turns: 中继地址',
    };
  }

  return { ok: true, servers: normalized };
}

export function parseIceServersInput(rawText: string): ValidationResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: false, error: '请粘贴 iceServers JSON 数组' };
  }

  try {
    const parsed: unknown = JSON.parse(trimmed);
    return validateIceServers(parsed);
  } catch {
    return {
      ok: false,
      error: 'JSON 格式有误，请粘贴标准 JSON 数组（例如 [{"urls":"turn:..."}]）',
    };
  }
}

export function getHostSavedTurnServers(): RTCIceServer[] | null {
  try {
    const raw = window.localStorage.getItem(HOST_TURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    const result = validateIceServers(parsed);
    return result.ok ? result.servers : null;
  } catch {
    return null;
  }
}

export function getHostSavedTurnJson(): string {
  const servers = getHostSavedTurnServers();
  return servers ? JSON.stringify(servers, null, 2) : '';
}

export function saveHostTurnServers(servers: RTCIceServer[]): void {
  try {
    window.localStorage.setItem(HOST_TURN_STORAGE_KEY, JSON.stringify(servers));
  } catch {
    // ignore storage errors
  }
}

export function clearHostTurnServers(): void {
  try {
    window.localStorage.removeItem(HOST_TURN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function getHostCrossNetworkPreference(): boolean {
  try {
    return window.localStorage.getItem(HOST_CROSS_NETWORK_KEY) === '1';
  } catch {
    return false;
  }
}

export function setHostCrossNetworkPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(HOST_CROSS_NETWORK_KEY, enabled ? '1' : '0');
  } catch {
    // ignore storage errors
  }
}

export function mergeWithPublicStun(turnServers: RTCIceServer[]): RTCIceServer[] {
  const stunUrls = new Set(
    PUBLIC_STUN_SERVERS.map((s) => String(s.urls).toLowerCase()),
  );
  const filteredExtra = turnServers.filter((entry) => {
    if (typeof entry.urls === 'string') {
      return !stunUrls.has(entry.urls.toLowerCase());
    }
    return true;
  });
  return [...PUBLIC_STUN_SERVERS, ...filteredExtra];
}

export function createPeerConfig(
  iceServers: RTCIceServer[],
  forceRelay = false,
): RTCConfiguration {
  if (iceServers.length === 0) {
    return { iceServers: [] };
  }
  const canForceRelay = forceRelay && hasTurnServers(iceServers);
  return {
    iceServers,
    iceCandidatePoolSize: 10,
    ...(canForceRelay ? { iceTransportPolicy: 'relay' as const } : {}),
  };
}

export function getInviteContextFromUrl(): InviteContext {
  try {
    const search = new URLSearchParams(window.location.search);
    const initialRoomCode = (search.get('room') ?? '').replace(/\D/g, '').slice(0, 4);
    const forceLanFromUrl = search.get('lan') === '1';
    return { initialRoomCode, forceLanFromUrl };
  } catch {
    return { initialRoomCode: '', forceLanFromUrl: false };
  }
}

/**
 * 客机端 ICE 解析策略：
 * - 若 URL 显式指定 lan=1，强制返回 [] 仅局域网直连；
 * - 否则绝不使用 []，至少提供公共 STUN（若本机刚好也保存了 TURN 则一并合并）。
 */
export function resolveGuestIceServers(
  forceLanFromUrl: boolean,
  localTurnServers: RTCIceServer[] | null,
): RTCIceServer[] {
  if (forceLanFromUrl) {
    return [];
  }
  if (localTurnServers && localTurnServers.length > 0) {
    return mergeWithPublicStun(localTurnServers);
  }
  return [...PUBLIC_STUN_SERVERS];
}

export function buildInviteUrl(
  origin: string,
  pathname: string,
  roomCode: string,
  isCrossNetworkRoom: boolean,
): string {
  if (!isCrossNetworkRoom) {
    return `${origin}${pathname}?room=${roomCode}&lan=1`;
  }
  return `${origin}${pathname}?room=${roomCode}`;
}
