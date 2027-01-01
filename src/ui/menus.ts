import type {
  AiDifficulty,
  CameraMode,
  EscLevel,
  GameSettings,
  GraphicsPreset,
  TcLevel,
  TransmissionMode,
} from '../config/assistConfig.ts';
import { TRACK_LOCATION, TRACK_NAME } from '../config/trackData.ts';
import type { DriverProgress, RaceMode } from '../race/rules.ts';
import { formatTime } from './hud.ts';

export interface MenuCallbacks {
  onStartQuickRace: () => void;
  onStartTimeTrial: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onSettingsChanged: (next: GameSettings) => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnToMenu: () => void;
  onOpenPhotoMode?: () => void;
  onOpenReplay?: () => void;
}

export class GameMenus {
  private readonly root: HTMLElement;
  private readonly cb: MenuCallbacks;
  private currentTrackName = TRACK_NAME;

  private readonly titleScreen: HTMLElement;
  private readonly pauseOverlay: HTMLElement;
  private readonly confirmAbandon: HTMLElement;
  private readonly settingsOverlay: HTMLElement;
  private readonly resultsOverlay: HTMLElement;

  constructor(container: HTMLElement, cb: MenuCallbacks) {
    this.root = container;
    this.cb = cb;

    // 1. Title Screen — lets Veyra S6 #27 in the shaded pit bay dominate
    this.titleScreen = document.createElement('div');
    this.titleScreen.className = 'menu-screen';
    this.titleScreen.innerHTML = `
      <div class="menu-brand">
        <div class="menu-kicker">Konkan Coast · GT Circuit</div>
        <div class="menu-title">WESTLINE GT</div>
        <div class="menu-sub">${TRACK_NAME} · Veyra S6 #27</div>
      </div>
      <div class="menu-actions">
        <button class="btn btn-primary" data-action="race">
          <span>Race now</span>
          <span>→</span>
        </button>
        <div class="btn-row">
          <button class="btn" data-action="trial">Time Trial</button>
          <button class="btn" data-action="settings">Settings</button>
        </div>
        <div class="menu-footer">
          <span>Quick Race · 3 Laps · P5 / 6</span>
          <span>${TRACK_LOCATION}</span>
        </div>
      </div>
    `;
    this.titleScreen.querySelector('[data-action="race"]')!.addEventListener('click', () => cb.onStartQuickRace());
    this.titleScreen.querySelector('[data-action="trial"]')!.addEventListener('click', () => cb.onStartTimeTrial());
    this.titleScreen.querySelector('[data-action="settings"]')!.addEventListener('click', () => cb.onOpenSettings());

    // 2. Pause Overlay
    this.pauseOverlay = document.createElement('div');
    this.pauseOverlay.className = 'overlay-backdrop';
    this.pauseOverlay.style.display = 'none';
    this.pauseOverlay.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">Paused</div>
          <div class="panel-tag" data-role="pause-track">${TRACK_NAME}</div>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px">
          <button class="btn btn-primary" data-action="resume"><span>Resume</span><span>Esc</span></button>
          <button class="btn" data-action="photo" style="display:flex;justify-content:space-between"><span>Photo Studio</span><span style="opacity:0.65">O</span></button>
          <button class="btn" data-action="restart">Restart event</button>
          <button class="btn" data-action="settings">Settings</button>
          <button class="btn" data-action="menu">Return to menu</button>
        </div>
      </div>
    `;
    this.pauseOverlay.querySelector('[data-action="resume"]')!.addEventListener('click', () => cb.onResume());
    this.pauseOverlay.querySelector('[data-action="photo"]')!.addEventListener('click', () => {
      this.pauseOverlay.style.display = 'none';
      cb.onOpenPhotoMode?.();
    });
    this.pauseOverlay.querySelector('[data-action="restart"]')!.addEventListener('click', () => cb.onRestart());
    this.pauseOverlay.querySelector('[data-action="settings"]')!.addEventListener('click', () => cb.onOpenSettings());
    this.pauseOverlay.querySelector('[data-action="menu"]')!.addEventListener('click', () => {
      this.pauseOverlay.style.display = 'none';
      this.confirmAbandon.style.display = 'flex';
    });

    // 3. Abandon Run Confirmation Dialog
    this.confirmAbandon = document.createElement('div');
    this.confirmAbandon.className = 'overlay-backdrop';
    this.confirmAbandon.style.display = 'none';
    this.confirmAbandon.innerHTML = `
      <div class="panel">
        <div class="panel-header">
          <div class="panel-title">Abandon live run?</div>
          <div class="panel-tag">Confirm</div>
        </div>
        <p style="font-size:14px;color:var(--ink-dim);line-height:1.5">
          Unsaved progress in the current event will be lost.
        </p>
        <div class="btn-row">
          <button class="btn" data-action="cancel">Keep driving</button>
          <button class="btn btn-primary" data-action="confirm" style="justify-content:center">Return to menu</button>
        </div>
      </div>
    `;
    this.confirmAbandon.querySelector('[data-action="cancel"]')!.addEventListener('click', () => {
      this.confirmAbandon.style.display = 'none';
      this.pauseOverlay.style.display = 'flex';
    });
    this.confirmAbandon.querySelector('[data-action="confirm"]')!.addEventListener('click', () => {
      this.confirmAbandon.style.display = 'none';
      cb.onReturnToMenu();
    });

    // 4. Settings Overlay
    this.settingsOverlay = document.createElement('div');
    this.settingsOverlay.className = 'overlay-backdrop';
    this.settingsOverlay.style.display = 'none';

    // 5. Results Overlay
    this.resultsOverlay = document.createElement('div');
    this.resultsOverlay.className = 'overlay-backdrop';
    this.resultsOverlay.style.display = 'none';

    this.root.appendChild(this.titleScreen);
    this.root.appendChild(this.pauseOverlay);
    this.root.appendChild(this.confirmAbandon);
    this.root.appendChild(this.settingsOverlay);
    this.root.appendChild(this.resultsOverlay);
  }

  public setTrackName(name: string): void {
    this.currentTrackName = name;
    const tag = this.pauseOverlay.querySelector('[data-role="pause-track"]');
    if (tag) tag.textContent = name;
  }

  public showTitle(): void {
    this.titleScreen.style.display = 'flex';
    this.pauseOverlay.style.display = 'none';
    this.confirmAbandon.style.display = 'none';
    this.settingsOverlay.style.display = 'none';
    this.resultsOverlay.style.display = 'none';
  }

  public hideAll(): void {
    this.titleScreen.style.display = 'none';
    this.pauseOverlay.style.display = 'none';
    this.confirmAbandon.style.display = 'none';
    this.settingsOverlay.style.display = 'none';
    this.resultsOverlay.style.display = 'none';
  }

  public showPause(): void {
    const tag = this.pauseOverlay.querySelector('[data-role="pause-track"]');
    if (tag) tag.textContent = this.currentTrackName;
    this.pauseOverlay.style.display = 'flex';
    this.confirmAbandon.style.display = 'none';
    this.settingsOverlay.style.display = 'none';
  }

  public showSettings(settings: GameSettings): void {
    const draft: GameSettings = structuredClone(settings);
    this.titleScreen.style.display = 'none';
    this.pauseOverlay.style.display = 'none';
    this.settingsOverlay.style.display = 'flex';

    this.settingsOverlay.innerHTML = `
      <div class="panel wide">
        <div class="panel-header">
          <div class="panel-title">Settings</div>
          <div class="panel-tag">Saved Locally</div>
        </div>
        <div class="panel-scroll">
        <div class="settings-grid">
          <div class="settings-section-title">Driving & Assists</div>
          <div class="setting-row">
            <label for="s-tx">Transmission</label>
            <select id="s-tx">
              <option value="auto" ${draft.assists.transmission === 'auto' ? 'selected' : ''}>Automatic</option>
              <option value="manual" ${draft.assists.transmission === 'manual' ? 'selected' : ''}>Manual (Q / E)</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="s-abs">ABS</label>
            <input id="s-abs" type="checkbox" ${draft.assists.abs ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-tc">Traction Control</label>
            <select id="s-tc">
              <option value="off" ${draft.assists.tc === 'off' ? 'selected' : ''}>Off</option>
              <option value="low" ${draft.assists.tc === 'low' ? 'selected' : ''}>Low</option>
              <option value="moderate" ${draft.assists.tc === 'moderate' ? 'selected' : ''}>Moderate</option>
              <option value="high" ${draft.assists.tc === 'high' ? 'selected' : ''}>High</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="s-esc">Stability Control</label>
            <select id="s-esc">
              <option value="off" ${draft.assists.esc === 'off' ? 'selected' : ''}>Off</option>
              <option value="mild" ${draft.assists.esc === 'mild' ? 'selected' : ''}>Mild</option>
              <option value="strong" ${draft.assists.esc === 'strong' ? 'selected' : ''}>Strong</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="s-line">Suggested Braking Line</label>
            <input id="s-line" type="checkbox" ${draft.assists.racingLine ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-diff">Opponent Difficulty</label>
            <select id="s-diff">
              <option value="easy" ${draft.difficulty === 'easy' ? 'selected' : ''}>Easy</option>
              <option value="sport" ${draft.difficulty === 'sport' ? 'selected' : ''}>Sport</option>
              <option value="expert" ${draft.difficulty === 'expert' ? 'selected' : ''}>Expert</option>
            </select>
          </div>

          <div class="settings-section-title">Input & Controls</div>
          <div class="setting-row">
            <label for="s-sens">Steering Sensitivity (${draft.input.steerSensitivity.toFixed(2)})</label>
            <input id="s-sens" type="range" min="0.5" max="1.5" step="0.05" value="${draft.input.steerSensitivity}" />
          </div>
          <div class="setting-row">
            <label for="s-dz">Analog Dead Zone (${draft.input.deadzone.toFixed(2)})</label>
            <input id="s-dz" type="range" min="0" max="0.25" step="0.01" value="${draft.input.deadzone}" />
          </div>
          <div class="setting-row">
            <label for="s-gamma">Analog Response Curve (${draft.input.steerGamma.toFixed(2)})</label>
            <input id="s-gamma" type="range" min="1.0" max="2.2" step="0.05" value="${draft.input.steerGamma}" />
          </div>

          <div class="settings-section-title">Camera & Display</div>
          <div class="setting-row">
            <label for="s-cam">Default View</label>
            <select id="s-cam">
              <option value="close" ${draft.camera.mode === 'close' ? 'selected' : ''}>Close Chase</option>
              <option value="far" ${draft.camera.mode === 'far' ? 'selected' : ''}>Far Chase</option>
              <option value="hood" ${draft.camera.mode === 'hood' ? 'selected' : ''}>Hood</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="s-fov">Dynamic Speed FOV</label>
            <input id="s-fov" type="checkbox" ${draft.camera.dynamicFov ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-shake">Camera Shake</label>
            <input id="s-shake" type="checkbox" ${draft.camera.shake ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-red">Reduced Motion</label>
            <input id="s-red" type="checkbox" ${draft.camera.reducedMotion ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-gfx">Graphics Preset</label>
            <select id="s-gfx">
              <option value="performance" ${draft.graphics === 'performance' ? 'selected' : ''}>Performance</option>
              <option value="balanced" ${draft.graphics === 'balanced' ? 'selected' : ''}>Balanced (1080p Target)</option>
              <option value="quality" ${draft.graphics === 'quality' ? 'selected' : ''}>Quality</option>
            </select>
          </div>
          <div class="setting-row">
            <label for="s-minhud">Minimal HUD</label>
            <input id="s-minhud" type="checkbox" ${draft.minimalHud ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-ghost">Show Time Trial Ghost (G)</label>
            <input id="s-ghost" type="checkbox" ${draft.showGhost ? 'checked' : ''} />
          </div>
          <div class="setting-row">
            <label for="s-dev">Development Telemetry Overlay (\`)</label>
            <input id="s-dev" type="checkbox" ${draft.showDevOverlay ? 'checked' : ''} />
          </div>

          <div class="settings-section-title">Audio</div>
          <div class="setting-row">
            <label for="s-amaster">Master Volume</label>
            <input id="s-amaster" type="range" min="0" max="1" step="0.02" value="${draft.audio.master}" />
          </div>
          <div class="setting-row">
            <label for="s-aeng">Engine</label>
            <input id="s-aeng" type="range" min="0" max="1" step="0.02" value="${draft.audio.engine}" />
          </div>
          <div class="setting-row">
            <label for="s-atire">Tires & Surface</label>
            <input id="s-atire" type="range" min="0" max="1" step="0.02" value="${draft.audio.tires}" />
          </div>
          <div class="setting-row">
            <label for="s-aenv">Wind & Environment</label>
            <input id="s-aenv" type="range" min="0" max="1" step="0.02" value="${draft.audio.environment}" />
          </div>
          <div class="setting-row">
            <label for="s-aopp">Opponents</label>
            <input id="s-aopp" type="range" min="0" max="1" step="0.02" value="${draft.audio.opponents}" />
          </div>
        </div>
        </div>
        <div class="btn-row panel-footer">
          <button class="btn btn-primary" data-action="close" style="justify-content:center">Done</button>
        </div>
      </div>
    `;

    const apply = () => this.cb.onSettingsChanged(structuredClone(draft));
    const $ = <T extends HTMLElement>(id: string) => this.settingsOverlay.querySelector<T>(id)!;

    $('#s-tx').addEventListener('change', (e) => { draft.assists.transmission = (e.target as HTMLSelectElement).value as TransmissionMode; apply(); });
    $('#s-abs').addEventListener('change', (e) => { draft.assists.abs = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-tc').addEventListener('change', (e) => { draft.assists.tc = (e.target as HTMLSelectElement).value as TcLevel; apply(); });
    $('#s-esc').addEventListener('change', (e) => { draft.assists.esc = (e.target as HTMLSelectElement).value as EscLevel; apply(); });
    $('#s-line').addEventListener('change', (e) => { draft.assists.racingLine = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-diff').addEventListener('change', (e) => { draft.difficulty = (e.target as HTMLSelectElement).value as AiDifficulty; apply(); });
    $('#s-sens').addEventListener('input', (e) => { draft.input.steerSensitivity = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-dz').addEventListener('input', (e) => { draft.input.deadzone = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-gamma').addEventListener('input', (e) => { draft.input.steerGamma = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-cam').addEventListener('change', (e) => { draft.camera.mode = (e.target as HTMLSelectElement).value as CameraMode; apply(); });
    $('#s-fov').addEventListener('change', (e) => { draft.camera.dynamicFov = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-shake').addEventListener('change', (e) => { draft.camera.shake = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-red').addEventListener('change', (e) => { draft.camera.reducedMotion = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-gfx').addEventListener('change', (e) => { draft.graphics = (e.target as HTMLSelectElement).value as GraphicsPreset; apply(); });
    $('#s-minhud').addEventListener('change', (e) => { draft.minimalHud = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-ghost').addEventListener('change', (e) => { draft.showGhost = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-dev').addEventListener('change', (e) => { draft.showDevOverlay = (e.target as HTMLInputElement).checked; apply(); });
    $('#s-amaster').addEventListener('input', (e) => { draft.audio.master = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-aeng').addEventListener('input', (e) => { draft.audio.engine = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-atire').addEventListener('input', (e) => { draft.audio.tires = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-aenv').addEventListener('input', (e) => { draft.audio.environment = parseFloat((e.target as HTMLInputElement).value); apply(); });
    $('#s-aopp').addEventListener('input', (e) => { draft.audio.opponents = parseFloat((e.target as HTMLInputElement).value); apply(); });

    this.settingsOverlay.querySelector('[data-action="close"]')!.addEventListener('click', () => {
      this.settingsOverlay.style.display = 'none';
      this.cb.onCloseSettings();
    });
  }

  public showResults(
    mode: RaceMode,
    standings: DriverProgress[],
    playerProgress: DriverProgress,
    newRecord: boolean,
  ): void {
    this.resultsOverlay.style.display = 'flex';
    const rank = standings.findIndex((d) => d.isPlayer) + 1;

    const rowsHtml = standings
      .map((d, i) => {
        const timeStr = d.finished ? formatTime(d.finishTime) : 'Running';
        const bestStr = formatTime(d.bestLapTime);
        return `
          <tr class="${d.isPlayer ? 'is-player' : ''}">
            <td class="tabular">P${i + 1}</td>
            <td>#${d.number} ${d.name}</td>
            <td class="tabular">${timeStr}</td>
            <td class="tabular">${bestStr}</td>
          </tr>
        `;
      })
      .join('');

    const sectorsStr = playerProgress.bestSectors
      .map((s, idx) => `S${idx + 1} ${formatTime(s)}`)
      .join(' &nbsp;·&nbsp; ');

    this.resultsOverlay.innerHTML = `
      <div class="panel wide">
        <div class="panel-header">
          <div class="panel-title">${mode === 'time_trial' ? 'Session Summary' : `Finished P${rank} / ${standings.length}`}</div>
          <div class="panel-tag">${newRecord ? 'New Personal Best' : this.currentTrackName}</div>
        </div>
        <table class="results-table">
          <thead>
            <tr><th>Pos</th><th>Driver</th><th>Total</th><th>Best Lap</th></tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div style="font-size:12px;color:var(--ink-dim)" class="tabular">
          Best Sectors: ${sectorsStr}
        </div>
        <div class="btn-row">
          <button class="btn" data-action="menu">Menu</button>
          <button class="btn" data-action="replay">TV Replay</button>
          <button class="btn" data-action="photo">Photo Mode</button>
          <button class="btn btn-primary" data-action="retry" style="justify-content:center">Retry Race</button>
        </div>
      </div>
    `;
    this.resultsOverlay.querySelector('[data-action="menu"]')!.addEventListener('click', () => {
      this.resultsOverlay.style.display = 'none';
      this.cb.onReturnToMenu();
    });
    this.resultsOverlay.querySelector('[data-action="replay"]')!.addEventListener('click', () => {
      this.resultsOverlay.style.display = 'none';
      this.cb.onOpenReplay?.();
    });
    this.resultsOverlay.querySelector('[data-action="photo"]')!.addEventListener('click', () => {
      this.resultsOverlay.style.display = 'none';
      this.cb.onOpenPhotoMode?.();
    });
    this.resultsOverlay.querySelector('[data-action="retry"]')!.addEventListener('click', () => {
      this.resultsOverlay.style.display = 'none';
      this.cb.onRestart();
    });
  }

  public dispose(): void {
    this.titleScreen.remove();
    this.pauseOverlay.remove();
    this.confirmAbandon.remove();
    this.settingsOverlay.remove();
    this.resultsOverlay.remove();
  }
}
