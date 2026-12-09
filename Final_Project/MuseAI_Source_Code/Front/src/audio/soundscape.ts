// One shared music player; no music/network request until the visitor interacts.
let music: HTMLAudioElement | undefined;
let enabled = false;
const narrators = new Set<string>();
let fade = 0;
function updateVolume() {
  cancelAnimationFrame(fade);
  if (!music) return;
  const target = enabled ? (narrators.size ? 0.045 : 0.2) : 0;
  const start = music.volume, at = performance.now();
  const step = () => {
    if (!music) return;
    const amount = Math.min(1, (performance.now() - at) / 450);
    music.volume = start + (target - start) * amount;
    if (amount < 1) fade = requestAnimationFrame(step);
    else if (!enabled) music.pause();
  };
  step();
}
export async function setMusicEnabled(value: boolean) {
  enabled = value;
  if (value) {
    music ??= Object.assign(new Audio("/audio/ancient-rite.mp3"), { loop: true, preload: "none", volume: 0 });
    try { await music.play(); } catch (error) { enabled = false; throw error; }
  }
  updateVolume();
}
export function duckMusic(source: string, speaking: boolean) {
  if (speaking) narrators.add(source); else narrators.delete(source);
  updateVolume();
}
export function stopSoundscape() {
  enabled = false;
  cancelAnimationFrame(fade);
  music?.pause();
  narrators.clear();
}
