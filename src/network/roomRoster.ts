import { roomCapacity } from '../race/raceSimulation.ts';
import type { RealtimeRoomPeer } from './supabaseClient.ts';

// A new connection can have a skewed clock. Never evict an already accepted driver.
export function admitDrivers(host: string, accepted: RealtimeRoomPeer[], connected: RealtimeRoomPeer[]) {
  const online = new Map(connected.map((peer) => [peer.id, peer]));
  if (!online.has(host)) return [];
  const seats: RealtimeRoomPeer[] = [];
  for (const id of [host, ...accepted.map((p) => p.id), ...online.keys()]) {
    const peer = online.get(id);
    if (!peer) continue;
    seats.push(peer);
    online.delete(id);
    if (seats.length === roomCapacity) break;
  }
  return seats;
}

// Every client elects from the same ordered race grid, never local presence order.
export function successor(accepted: RealtimeRoomPeer[], connected: RealtimeRoomPeer[]) {
  const online = new Set(connected.map((p) => p.id));
  return accepted.find((p) => online.has(p.id))?.id;
}

export function peerIdentifier() {
  // getRandomValues also works on plain HTTP LAN origins.
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}
