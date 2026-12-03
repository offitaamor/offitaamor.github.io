import data from './data.js';

const cues = { spawn: 'SFX002', merge: 'SFX003', pan: 'SFX004', load: 'SFX009_fryer_load', collect: 'SFX010_fryer_collect', order: 'SFX006', reward: 'SFX007' };

export function makeAudio() {
  let unlocked = false;
  let prefs;
  let current;
  let track;
  let effect;
  const clip = (id, volume) => {
    const audio = new Audio('./' + (data.assets[id] ?? 'assets/audio/' + id + '.wav'));
    audio.volume = volume;
    return audio;
  };
  function resume() {
    if (!unlocked || !prefs?.musicEnabled || document.hidden) {
      track?.pause();
      return;
    }
    if (!track) {
      track = clip(current, 0.32);
      track.loop = true;
    }
    if (track.paused) void track.play().catch(() => {});
  }
  document.addEventListener('visibilitychange', resume);
  return {
    activate(event) {
      if (!event.isTrusted || unlocked) return;
      unlocked = true;
      resume();
    },
    update(settings, gallery) {
      prefs = settings;
      const next = gallery ? 'BGM002' : 'BGM001';
      if (current !== next) {
        track?.pause();
        track = null;
        current = next;
      }
      if (!prefs.sfxEnabled) effect?.pause();
      resume();
    },
    play(cue) {
      const id = cues[cue] ?? (cue?.startsWith('SFX') && data.assets[cue] ? cue : null);
      if (!unlocked || !prefs?.sfxEnabled || !id || document.hidden) return;
      effect?.pause();
      effect = clip(id, 0.45);
      void effect.play().catch(() => {});
    }
  };
}
