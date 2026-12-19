import { useAppStore } from "../store/useAppStore";

export type Chime = "needs" | "done";

/** Notes in hertz: two calls for attention, or one rising pair. */
const CHIMES: Record<Chime, number[]> = { needs: [880, 1175, 880, 1175], done: [659, 988] };
const NOTE_SECONDS = 0.14;

let context: AudioContext | undefined;

function audio(): AudioContext | undefined {
  if (typeof AudioContext === "undefined") return undefined;
  context ??= new AudioContext();
  return context;
}

function resume(sound: AudioContext): void {
  sound.resume().catch((error: unknown) => useAppStore.getState().setNotice(`Sound could not be played. ${String(error)}`));
}

export function playSound(chime: Chime): void {
  const sound = audio();
  if (!sound) return;
  resume(sound);
  CHIMES[chime].forEach((frequency, index) => {
    const start = sound.currentTime + index * NOTE_SECONDS;
    const tone = sound.createOscillator();
    const volume = sound.createGain();
    tone.frequency.value = frequency;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + NOTE_SECONDS);
    tone.connect(volume).connect(sound.destination);
    tone.start(start);
    tone.stop(start + NOTE_SECONDS);
  });
}

/** A webview stays silent until audio is started from something the user did. */
export function unlockSounds(): void {
  const unlock = (): void => {
    const sound = audio();
    if (sound) resume(sound);
  };
  for (const type of ["pointerdown", "keydown"]) window.addEventListener(type, unlock, { once: true, capture: true });
}
