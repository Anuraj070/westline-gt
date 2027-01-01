import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { GhostRecording } from '../race/ghost.ts';

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

let clientSingleton: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_KEY && SUPABASE_URL.startsWith('https://'));
}

export function getSupabase(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!clientSingleton) {
    clientSingleton = createClient(SUPABASE_URL!, SUPABASE_KEY!, {
      auth: { persistSession: false, autoRefreshToken: false },
      realtime: { params: { eventsPerSecond: 30 } },
    });
  }
  return clientSingleton;
}

export interface LeaderboardEntry {
  id: string;
  track_version: string;
  assist_key: string;
  driver_name: string;
  car_name: string;
  lap_time: number;
  sectors: (number | null)[];
  has_ghost?: boolean;
  created_at: string;
}

export async function fetchLeaderboard(trackVersion: string, limit = 25): Promise<LeaderboardEntry[]> {
  const sb = getSupabase();
  if (!sb) throw new Error('Leaderboard unavailable');
  const { data, error } = await sb
    .from('westline_leaderboard')
    .select('id, track_version, assist_key, driver_name, car_name, lap_time, sectors, created_at')
    .eq('track_version', trackVersion)
    .order('lap_time', { ascending: true })
    .limit(limit);
  if (error || !Array.isArray(data)) throw new Error('Could not load leaderboard');
  return data as LeaderboardEntry[];
}

export async function fetchCloudGhost(id: string): Promise<GhostRecording | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('westline_leaderboard').select('ghost').eq('id', id).single();
    if (error || !data || !data.ghost) return null;
    const g = data.ghost as GhostRecording;
    if (!Array.isArray(g.samples) || g.samples.length < 4) return null;
    return g;
  } catch {
    return null;
  }
}

export async function submitLeaderboardEntry(params: {
  trackVersion: string;
  assistKey: string;
  driverName: string;
  carName: string;
  lapTime: number;
  sectors: (number | null)[];
  ghost?: GhostRecording | null;
}): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  if (!Number.isFinite(params.lapTime) || params.lapTime <= 20 || params.lapTime >= 600) return false;
  const cleanName =
    params.driverName
      .trim()
      .replace(/[^\p{L}\p{N} _.-]/gu, '')
      .slice(0, 16) || 'Racer';

  // Thin ghost samples to <= 2 Hz (~180 samples for a 90s lap) so payloads stay tiny (< 16 KB)
  let compactGhost: GhostRecording | null = null;
  if (params.ghost && params.ghost.samples.length >= 4) {
    const src = params.ghost.samples;
    const step = Math.max(1, Math.ceil(src.length / 240));
    const sampled = src.filter((_, i) => i % step === 0 || i === src.length - 1);
    compactGhost = { ...params.ghost, samples: sampled };
  }

  try {
    const { error } = await sb.from('westline_leaderboard').insert({
      track_version: params.trackVersion.slice(0, 80),
      assist_key: params.assistKey.slice(0, 120),
      driver_name: cleanName,
      car_name: params.carName.slice(0, 40),
      lap_time: Number(params.lapTime.toFixed(3)),
      sectors: params.sectors,
      ghost: compactGhost,
    });
    return !error;
  } catch {
    return false;
  }
}

export interface RealtimeRoomPeer {
  id: string;
  name: string;
  owner: boolean;
  track: number;
  laps: number;
  day: boolean;
  night: boolean;
  rain: boolean;
  build: { model: number; paint: number; stripe: number; wheels: number; parts: number };
  joinedAt: number;
}

/**
 * Lightweight Supabase Realtime Broadcast + Presence transport for global online
 * rooms hosted directly in the browser (works on Vercel edge with zero backend servers!).
 */
export class SupabaseRealtimeRoom {
  private channel: RealtimeChannel | null = null;
  private readonly code: string;
  private readonly peerId: string;
  private onPeers: (peers: RealtimeRoomPeer[]) => void;
  private onMessage: (event: string, payload: Record<string, unknown>) => void;

  constructor(
    code: string,
    peerId: string,
    onPeers: (peers: RealtimeRoomPeer[]) => void,
    onMessage: (event: string, payload: Record<string, unknown>) => void,
    private readonly onDisconnect: () => void,
  ) {
    this.code = code;
    this.peerId = peerId;
    this.onPeers = onPeers;
    this.onMessage = onMessage;
  }

  public async join(myMeta: RealtimeRoomPeer): Promise<boolean> {
    const sb = getSupabase();
    if (!sb) return false;
    this.channel = sb.channel(`westline-room-${this.code}`, {
      config: {
        broadcast: { self: false, ack: false },
        presence: { key: this.peerId },
      },
    });

    this.channel.on('presence', { event: 'sync' }, () => {
      if (!this.channel) return;
      const state = this.channel.presenceState<RealtimeRoomPeer>();
      const peers: RealtimeRoomPeer[] = [];
      for (const metas of Object.values(state)) {
        if (metas[0]) peers.push(metas[0]);
      }
      peers.sort((a, b) => a.joinedAt - b.joinedAt);
      this.onPeers(peers);
    });

    for (const ev of ['roster', 'snap', 'ctrl']) {
      this.channel.on('broadcast', { event: ev }, ({ payload }) => {
        if (payload && typeof payload === 'object') {
          this.onMessage(ev, payload as Record<string, unknown>);
        }
      });
    }

    const channel = this.channel;
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (!settled) {
          settled = true;
          resolve(false);
        }
      }, 6000);
      this.channel!.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          if (this.channel !== channel) return;
          const tracked = await channel.track(myMeta).catch(() => 'error');
          if (tracked !== 'ok') {
            if (!settled) {
              settled = true;
              clearTimeout(timer);
              resolve(false);
            }
            return;
          }
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(true);
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          if (settled && this.channel === channel) this.onDisconnect();
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(false);
          }
        }
      });
    });
  }

  public send(event: string, payload: Record<string, unknown>): void {
    if (!this.channel) return;
    void this.channel.send({ type: 'broadcast', event, payload });
  }

  public leave(): void {
    if (!this.channel) return;
    const sb = getSupabase();
    const channel = this.channel;
    this.channel = null;
    if (sb) void sb.removeChannel(channel);
  }
}
