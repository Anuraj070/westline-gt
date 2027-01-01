import type { GhostRecording } from '../race/ghost.ts';
import {
  fetchCloudGhost,
  fetchLeaderboard,
  isSupabaseConfigured,
  type LeaderboardEntry,
} from '../network/supabaseClient.ts';
import { formatTime } from './hud.ts';

export interface LeaderboardTrackOption {
  name: string;
  version: string;
  accent: string;
}

export class LeaderboardModal {
  private readonly root: HTMLElement;
  private readonly onRaceGhost: (
    trackIndex: number,
    ghost: GhostRecording,
    driverName: string,
    isWet: boolean,
  ) => void;
  private readonly tracks: LeaderboardTrackOption[];
  private activeTrack = 0;
  private isWet = false;
  private revision = 0;

  constructor(
    container: HTMLElement,
    tracks: LeaderboardTrackOption[],
    onRaceGhost: (trackIndex: number, ghost: GhostRecording, driverName: string, isWet: boolean) => void,
  ) {
    this.tracks = tracks;
    this.onRaceGhost = onRaceGhost;
    this.root = document.createElement('div');
    this.root.className = 'overlay-backdrop lb-modal';
    this.root.style.display = 'none';
    this.root.style.zIndex = '85';
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Global Leaderboard');
    container.appendChild(this.root);

    this.root.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });
  }

  public get isOpen(): boolean {
    return this.root.style.display !== 'none';
  }

  public open(trackIndex = 0, isWet = false): void {
    this.activeTrack = trackIndex;
    this.isWet = isWet;
    this.root.style.display = 'flex';
    void this.render();
  }

  public close(): void {
    this.revision++;
    this.root.style.display = 'none';
  }

  private async render(): Promise<void> {
    const revision = ++this.revision;
    const t = this.tracks[this.activeTrack];
    const queryVersion = this.isWet ? `${t.version}-rain` : t.version;
    const configured = isSupabaseConfigured();

    this.root.innerHTML = `
      <div class="panel wide">
        <div class="panel-header">
          <div>
            <div class="panel-tag">Supabase Cloud · Time Trial</div>
            <div class="panel-title">Global Leaderboard</div>
          </div>
          <button class="btn" data-lb="close" style="padding:8px 14px">Close ✕</button>
        </div>
        <div class="btn-row" style="gap:6px;flex-wrap:wrap">
          ${this.tracks
            .map(
              (tr, idx) => `
            <button class="btn" data-track="${idx}" style="text-align:center;padding:9px 8px;font-size:12px;border-bottom:2px solid ${
              idx === this.activeTrack ? tr.accent : 'transparent'
            };background:${idx === this.activeTrack ? 'rgba(42,58,82,0.92)' : ''}">${tr.name}</button>
          `,
            )
            .join('')}
          <button class="btn" data-cond="toggle" style="text-align:center;padding:9px 12px;font-size:12px;min-width:92px">${
            this.isWet ? 'Rain' : 'Dry'
          }</button>
        </div>
        <div class="panel-scroll" style="min-height:180px;max-height:54vh">
          <div data-lb="body" style="color:var(--ink-dim);font-size:13px;padding:18px 4px;text-align:center">
            ${configured ? `Loading ${t.name} (${this.isWet ? 'Rain' : 'Dry'}) world records…` : 'Cloud leaderboard unavailable (Supabase not configured).'}
          </div>
        </div>
      </div>
    `;

    this.root.querySelector('[data-lb="close"]')!.addEventListener('click', () => this.close());
    this.root.querySelector('[data-cond="toggle"]')!.addEventListener('click', () => {
      this.isWet = !this.isWet;
      void this.render();
    });
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>('[data-track]')) {
      btn.addEventListener('click', () => {
        this.activeTrack = Number(btn.dataset.track);
        void this.render();
      });
    }

    if (!configured) return;

    const body = this.root.querySelector('[data-lb="body"]')!;
    let entries: LeaderboardEntry[];
    try {
      entries = await fetchLeaderboard(queryVersion, 25);
    } catch {
      if (revision !== this.revision) return;
      body.innerHTML =
        'Could not load lap times. Check your connection. <button class="btn" data-retry>Retry</button>';
      body.querySelector('button')!.onclick = () => void this.render();
      return;
    }
    if (revision !== this.revision) return;

    if (entries.length === 0) {
      body.innerHTML = `No ${this.isWet ? 'rain' : 'dry'} times posted for <strong>${t.name}</strong> yet.<br><span style="opacity:0.75">Complete a clean Time Trial lap to set the first world record!</span>`;
      return;
    }

    body.innerHTML = `
      <table class="results-table" style="text-align:left">
        <thead>
          <tr><th>#</th><th>Driver</th><th>Car</th><th>Lap Time</th><th>Sectors</th><th></th></tr>
        </thead>
        <tbody>
          ${entries
            .map((e, i) => {
              const secStr = Array.isArray(e.sectors)
                ? e.sectors.map((s) => (typeof s === 'number' ? formatTime(s) : '--')).join(' · ')
                : '--';
              return `
                <tr class="${i === 0 ? 'is-player' : ''}">
                  <td class="tabular">${i + 1}</td>
                  <td>${escapeHtml(e.driver_name)}</td>
                  <td style="color:var(--ink-dim);font-size:12px">${escapeHtml(e.car_name)}</td>
                  <td class="tabular" style="font-weight:700">${formatTime(e.lap_time)}</td>
                  <td class="tabular" style="color:var(--ink-dim);font-size:11px">${secStr}</td>
                  <td style="text-align:right">
                    <button class="studio-btn" data-ghost="${escapeHtml(String(e.id))}" data-driver="${escapeHtml(e.driver_name)}" style="font-size:10px;padding:5px 9px">Race Ghost</button>
                  </td>
                </tr>
              `;
            })
            .join('')}
        </tbody>
      </table>
    `;

    for (const btn of body.querySelectorAll<HTMLButtonElement>('[data-ghost]')) {
      btn.addEventListener('click', async () => {
        btn.textContent = 'Loading…';
        btn.disabled = true;
        const g = await fetchCloudGhost(btn.dataset.ghost!);
        if (revision !== this.revision) return;
        if (!g || g.trackVersion !== queryVersion) {
          btn.textContent = 'Ghost unavailable · Retry';
          btn.disabled = false;
          return;
        }
        this.close();
        this.onRaceGhost(this.activeTrack, g, btn.dataset.driver ?? 'World Best', this.isWet);
      });
    }
  }

  public dispose(): void {
    this.close();
    this.root.remove();
  }
}

function escapeHtml(str: string): string {
  return str
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}
