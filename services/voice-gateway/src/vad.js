import { rms } from './audio.js';

export function createVad({
  energyThreshold = 500, speechStartMs = 60, speechEndMs = 300,
  frameMs = 20, bargeInMs = 180, hangoverMs = 100,
} = {}) {
  let speechMs = 0;
  let silenceMs = 0;
  let hangover = 0;
  let active = false;
  let frames = [];

  return {
    get active() { return active; },
    get speechMs() { return speechMs; },
    push(pcm16) {
      const level = rms(pcm16);
      const voiced = level >= energyThreshold;
      if (voiced) {
        speechMs += frameMs;
        silenceMs = 0;
        hangover = hangoverMs;
        frames.push(pcm16);
        if (!active && speechMs >= speechStartMs) {
          active = true;
          return { type: 'speechStart', level, speechMs };
        }
      } else {
        silenceMs += frameMs;
        if (hangover > 0) {
          hangover -= frameMs;
          frames.push(pcm16);
        }
        if (active && silenceMs >= speechEndMs) {
          active = false;
          const utterance = Buffer.concat(frames);
          frames = [];
          speechMs = 0;
          return {
            type: 'speechEnd', level, utterance, utteranceMs: Math.round(utterance.length / 32),
          };
        }
      }
      return {
        type: 'none', level, voiced, bargedIn: active && speechMs >= bargeInMs,
      };
    },
    takeUtterance() {
      const utterance = Buffer.concat(frames);
      frames = [];
      return utterance;
    },
    reset() {
      speechMs = 0;
      silenceMs = 0;
      hangover = 0;
      active = false;
      frames = [];
    },
  };
}
