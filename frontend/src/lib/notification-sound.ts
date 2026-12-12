export interface CustomToneItem {
  id: string;
  name: string;
  fileUrl: string;
  mimeType: string;
  createdAt: string;
}

export interface BuiltInToneItem {
  key: string;
  name: string;
}

export const DEFAULT_BUILTIN_TONES: BuiltInToneItem[] = [
  { key: 'builtin:chime', name: 'Meadow Chime (Default)' },
  { key: 'builtin:pop', name: 'Crystal Pop' },
  { key: 'builtin:bell', name: 'Soft Bell' },
  { key: 'builtin:ping', name: 'Quick Ping' },
  { key: 'mute', name: 'Silent / Mute' },
];

let sharedAudioCtx: AudioContext | null = null;
let unlocked = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctx();
  }
  return sharedAudioCtx;
}

export function setupAudioUnlock() {
  if (typeof window === 'undefined' || unlocked) return () => undefined;

  const unlock = () => {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined);
    }
    unlocked = true;
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };

  window.addEventListener('pointerdown', unlock, { passive: true });
  window.addEventListener('keydown', unlock, { passive: true });

  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}

function playSynthNotes(
  notes: Array<{ freq: number; delay: number; duration: number; type?: OscillatorType; gain?: number }>,
) {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined);
  }
  const now = ctx.currentTime;
  for (const n of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = n.type ?? 'sine';
    osc.frequency.setValueAtTime(n.freq, now + n.delay);
    const peak = n.gain ?? 0.22;
    gain.gain.setValueAtTime(0.0001, now + n.delay);
    gain.gain.exponentialRampToValueAtTime(peak, now + n.delay + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.delay + n.duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + n.delay);
    osc.stop(now + n.delay + n.duration + 0.02);
  }
}

export function playBuiltInTone(toneKey: string) {
  switch (toneKey) {
    case 'mute':
      return;
    case 'builtin:pop':
      playSynthNotes([
        { freq: 660, delay: 0, duration: 0.09, type: 'triangle', gain: 0.24 },
        { freq: 990, delay: 0.07, duration: 0.14, type: 'sine', gain: 0.2 },
      ]);
      return;
    case 'builtin:bell':
      playSynthNotes([
        { freq: 1046.5, delay: 0, duration: 0.32, type: 'sine', gain: 0.22 },
        { freq: 1567.98, delay: 0.05, duration: 0.38, type: 'sine', gain: 0.12 },
      ]);
      return;
    case 'builtin:ping':
      playSynthNotes([
        { freq: 1318.5, delay: 0, duration: 0.18, type: 'sine', gain: 0.22 },
      ]);
      return;
    case 'builtin:chime':
    default:
      playSynthNotes([
        { freq: 587.33, delay: 0, duration: 0.16, type: 'sine', gain: 0.2 },
        { freq: 880, delay: 0.11, duration: 0.28, type: 'sine', gain: 0.22 },
      ]);
  }
}

export function playNotificationTone(toneKey: string | undefined, customTones: CustomToneItem[]) {
  const key = toneKey || 'builtin:chime';
  if (key === 'mute') return;

  if (key.startsWith('custom:')) {
    const id = key.slice('custom:'.length);
    const found = customTones.find((t) => t.id === id);
    if (found) {
      const audio = new Audio(found.fileUrl);
      audio.volume = 0.85;
      void audio.play().catch(() => {
        playBuiltInTone('builtin:chime');
      });
      return;
    }
  }

  playBuiltInTone(key);
}
