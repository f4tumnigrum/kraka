let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (typeof AudioContext === "undefined") {
    return null;
  }
  context ??= new AudioContext();
  return context;
}

export function wakeChime(): void {
  void audio()?.resume();
}

export function chime(): void {
  const sound = audio();
  if (sound === null) {
    return;
  }
  void sound.resume();
  const at = sound.currentTime + 0.02;
  [880, 1318.51].forEach((frequency, index) => {
    const tone = sound.createOscillator();
    const level = sound.createGain();
    const start = at + index * 0.11;
    tone.type = "sine";
    tone.frequency.value = frequency;
    level.gain.setValueAtTime(0, start);
    level.gain.linearRampToValueAtTime(0.09, start + 0.012);
    level.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
    tone.connect(level).connect(sound.destination);
    tone.start(start);
    tone.stop(start + 0.45);
  });
}
