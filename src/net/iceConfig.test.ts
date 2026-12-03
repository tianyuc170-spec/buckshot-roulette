import { describe, expect, it } from 'vitest';
import { createPeerConfig, ICE_SERVERS } from './iceConfig';

describe('iceConfig', () => {
  it('includes domestic STUNs, excludes Google STUN, and configures Metered TURN', () => {
    const allUrls = ICE_SERVERS.flatMap((entry) =>
      Array.isArray(entry.urls) ? entry.urls : [entry.urls],
    );

    expect(allUrls).toContain('stun:stun.qq.com:3478');
    expect(allUrls).toContain('stun:stun.miwifi.com:3478');
    expect(allUrls).toContain('stun:stun.cloudflare.com:3478');
    expect(allUrls).toContain('stun:stun.relay.metered.ca:80');
    expect(allUrls).toContain('turn:global.relay.metered.ca:80');
    expect(allUrls).toContain('turn:global.relay.metered.ca:80?transport=tcp');
    expect(allUrls).toContain('turn:global.relay.metered.ca:443');
    expect(allUrls).toContain('turns:global.relay.metered.ca:443?transport=tcp');
    expect(allUrls.some((u) => u.includes('google.com'))).toBe(false);
  });

  it('sets iceCandidatePoolSize to 10 and toggles relay policy', () => {
    const normal = createPeerConfig(false);
    expect(normal.iceCandidatePoolSize).toBe(10);
    expect(normal.iceTransportPolicy).toBeUndefined();

    const relay = createPeerConfig(true);
    expect(relay.iceCandidatePoolSize).toBe(10);
    expect(relay.iceTransportPolicy).toBe('relay');
  });
});
