let sharedAudioCtx: AudioContext | null = null;
let muted = false;

export function setScanSoundsMuted(isMuted: boolean): void {
  muted = isMuted;
}

export function isScanSoundsMuted(): boolean {
  return muted;
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || muted) return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => undefined);
  }
  return sharedAudioCtx;
}

function playTone(
  frequency: number,
  durationMs: number,
  type: OscillatorType,
  gainPeak: number,
  delayMs = 0,
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delayMs / 1000;
    const stop = start + durationMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.001, stop);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(stop);
  } catch {
    // Audio playback can fail silently without blocking workflow
  }
}

export function playScanOk(): void {
  playTone(1480, 90, 'sine', 0.14, 0);
}

export function playScanFail(): void {
  playTone(260, 110, 'sawtooth', 0.12, 0);
  playTone(190, 130, 'sawtooth', 0.12, 115);
}
