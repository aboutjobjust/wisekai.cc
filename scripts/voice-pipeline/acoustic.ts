import { execFileSync } from 'node:child_process';
import { roundSec } from './parsers.ts';

export interface EnergyProfile {
  frameMs: number;
  framesDb: number[];
  noiseFloorDb: number;
  peakSpeechDb: number;
  speechThresholdDb: number;
  durationSec: number;
}

export interface BoundaryRefineOptions {
  /** Max seconds to search backward if start is already inside speech (prevents clipped word starts). */
  searchBeforeStartSec?: number;
  /** Max seconds to search forward if start is inside silence. */
  searchAfterStartSec?: number;
  /** Max seconds to search backward if end is far inside trailing silence. */
  searchBeforeEndSec?: number;
  /** Max seconds to search forward if end is still inside speech (prevents clipped endings). */
  searchAfterEndSec?: number;
  /** Leading safety margin in seconds (default 0.04s). */
  preRollSec?: number;
  /** Trailing safety margin in seconds (default 0.08s). */
  postRollSec?: number;
  /** Minimum clip duration in seconds (default 0.35s). */
  minDurationSec?: number;
}

export interface BoundaryRefineResult {
  startSec: number;
  endSec: number;
  noiseFloorDb: number;
  speechThresholdDb: number;
  adjusted: boolean;
}

const MIN_DB = -90;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return MIN_DB;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx]!;
}

/**
 * Compute short-time RMS dBFS energy frames and adaptively estimate local BGM/noise floor.
 */
export function analyzeEnergyFrames(
  samples: Int16Array,
  sampleRate: number,
  frameMs = 10,
): EnergyProfile {
  const frameSamples = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const frameCount = Math.floor(samples.length / frameSamples);
  const framesDb: number[] = new Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const offset = f * frameSamples;
    let sumSq = 0;
    for (let i = 0; i < frameSamples; i++) {
      const norm = samples[offset + i]! / 32768;
      sumSq += norm * norm;
    }
    const rms = Math.sqrt(sumSq / frameSamples);
    framesDb[f] = rms > 1e-6 ? 20 * Math.log10(rms) : MIN_DB;
  }

  const sorted = [...framesDb].sort((a, b) => a - b);
  const noiseFloorDb = percentile(sorted, 0.2);
  const peakSpeechDb = percentile(sorted, 0.92);
  const snr = Math.max(0, peakSpeechDb - noiseFloorDb);
  // Adaptive threshold resilient to constant stream BGM
  const margin = Math.min(11, Math.max(4.5, snr * 0.28));
  const speechThresholdDb = noiseFloorDb + margin;

  return {
    frameMs,
    framesDb,
    noiseFloorDb: Number(noiseFloorDb.toFixed(1)),
    peakSpeechDb: Number(peakSpeechDb.toFixed(1)),
    speechThresholdDb: Number(speechThresholdDb.toFixed(1)),
    durationSec: (frameCount * frameMs) / 1000,
  };
}

/**
 * Snap coarse/aligned [localStartSec, localEndSec] to speech onset/offset valleys
 * inside an analyzed energy profile.
 */
export function refineBoundaryByEnergy(
  profile: EnergyProfile,
  localStartSec: number,
  localEndSec: number,
  options?: BoundaryRefineOptions,
): BoundaryRefineResult {
  const {
    searchBeforeStartSec = 0.35,
    searchAfterStartSec = 0.35,
    searchBeforeEndSec = 0.3,
    searchAfterEndSec = 0.45,
    preRollSec = 0.04,
    postRollSec = 0.08,
    minDurationSec = 0.35,
  } = options ?? {};

  const { framesDb, frameMs, speechThresholdDb, noiseFloorDb, peakSpeechDb } = profile;
  const totalFrames = framesDb.length;
  if (totalFrames < 5 || peakSpeechDb - noiseFloorDb < 4) {
    return {
      startSec: roundSec(localStartSec, 3),
      endSec: roundSec(Math.max(localStartSec + minDurationSec, localEndSec), 3),
      noiseFloorDb,
      speechThresholdDb,
      adjusted: false,
    };
  }

  const secToFrame = (s: number) =>
    Math.min(totalFrames - 1, Math.max(0, Math.round((s * 1000) / frameMs)));
  const frameToSec = (f: number) => (f * frameMs) / 1000;

  // Slightly softer valley threshold for walking to the true base of onset/offset
  const valleyDb = noiseFloorDb + Math.max(2.5, (speechThresholdDb - noiseFloorDb) * 0.45);
  const isSpeech = (f: number) => (framesDb[f] ?? MIN_DB) >= speechThresholdDb;
  const isValley = (f: number) => (framesDb[f] ?? MIN_DB) <= valleyDb;

  const initStartF = secToFrame(localStartSec);
  const initEndF = Math.max(initStartF + 2, secToFrame(localEndSec));

  // --- Refine START ---
  let refinedStartF = initStartF;
  const minStartF = Math.max(0, secToFrame(localStartSec - searchBeforeStartSec));
  const maxStartF = Math.min(initEndF - 2, secToFrame(localStartSec + searchAfterStartSec));

  if (isSpeech(initStartF)) {
    // Already inside speech: walk backward to find onset valley (avoids clipping head consonant)
    let f = initStartF;
    let foundValley = false;
    while (f > minStartF) {
      f--;
      if (isValley(f)) {
        refinedStartF = f + 1;
        foundValley = true;
        break;
      }
    }
    if (!foundValley) {
      // Pick lowest-energy frame in backward window
      let bestF = initStartF;
      let bestDb = framesDb[initStartF]!;
      for (let i = initStartF - 1; i >= minStartF; i--) {
        if (framesDb[i]! < bestDb) {
          bestDb = framesDb[i]!;
          bestF = i;
        }
      }
      refinedStartF = bestF;
    }
  } else {
    // Currently in silence/BGM: walk forward to first sustained speech onset (2+ frames)
    for (let f = initStartF; f <= maxStartF; f++) {
      if (isSpeech(f) && (f + 1 >= totalFrames || isSpeech(f + 1))) {
        // Walk back a couple frames to catch soft unvoiced consonant onset (e.g. s/k/t/h)
        let onset = f;
        while (onset > initStartF && !isValley(onset - 1)) {
          onset--;
        }
        refinedStartF = onset;
        break;
      }
    }
  }

  // --- Refine END ---
  let refinedEndF = initEndF;
  const minEndF = Math.max(refinedStartF + 3, secToFrame(localEndSec - searchBeforeEndSec));
  const maxEndF = Math.min(totalFrames - 1, secToFrame(localEndSec + searchAfterEndSec));

  if (isSpeech(initEndF)) {
    // Still inside speech: walk forward to find offset valley (avoids clipping trailing syllable)
    let f = initEndF;
    let quietStreak = 0;
    let foundValley = false;
    while (f < maxEndF) {
      f++;
      if (isValley(f)) {
        quietStreak++;
        if (quietStreak >= 3) {
          refinedEndF = f - quietStreak + 1;
          foundValley = true;
          break;
        }
      } else {
        quietStreak = 0;
      }
    }
    if (!foundValley) {
      // Pick quietest dip in forward window
      let bestF = maxEndF;
      let bestDb = framesDb[maxEndF]!;
      for (let i = initEndF + 1; i <= maxEndF; i++) {
        if (framesDb[i]! < bestDb) {
          bestDb = framesDb[i]!;
          bestF = i;
        }
      }
      refinedEndF = bestF;
    }
  } else {
    // Currently in silence: walk backward to last speech frame to trim excess silence
    for (let f = initEndF; f >= minEndF; f--) {
      if (isSpeech(f)) {
        let offset = f;
        while (offset < initEndF && !isValley(offset + 1)) {
          offset++;
        }
        refinedEndF = offset;
        break;
      }
    }
  }

  const startSec = Math.max(0, frameToSec(refinedStartF) - preRollSec);
  const endSec = Math.min(
    profile.durationSec,
    Math.max(startSec + minDurationSec, frameToSec(refinedEndF) + postRollSec),
  );

  return {
    startSec: roundSec(startSec, 3),
    endSec: roundSec(endSec, 3),
    noiseFloorDb,
    speechThresholdDb,
    adjusted: true,
  };
}

/**
 * Estimate recommended integer gain (dB) for a voice clip so quiet whispers match standard loudness
 * without clipping.
 */
export function estimateRecommendedGain(
  samples: Int16Array,
  sampleRate: number,
  startSec: number,
  endSec: number,
  targetRmsDb = -18,
): { rmsDb: number; peakDb: number; recommendedGainDb: number } {
  const startIdx = Math.max(0, Math.floor(startSec * sampleRate));
  const endIdx = Math.min(samples.length, Math.ceil(endSec * sampleRate));
  if (endIdx <= startIdx) {
    return { rmsDb: MIN_DB, peakDb: MIN_DB, recommendedGainDb: 0 };
  }

  let sumSq = 0;
  let maxAbs = 0;
  for (let i = startIdx; i < endIdx; i++) {
    const v = Math.abs(samples[i]! / 32768);
    sumSq += v * v;
    if (v > maxAbs) maxAbs = v;
  }
  const rms = Math.sqrt(sumSq / (endIdx - startIdx));
  const rmsDb = rms > 1e-6 ? 20 * Math.log10(rms) : MIN_DB;
  const peakDb = maxAbs > 1e-6 ? 20 * Math.log10(maxAbs) : MIN_DB;

  const rawGain = targetRmsDb - rmsDb;
  const headroomMaxGain = -1.5 - peakDb;
  const clamped = Math.max(-4, Math.min(10, Math.min(rawGain, headroomMaxGain)));
  const rounded = Math.abs(clamped) < 2 ? 0 : Math.round(clamped);

  return {
    rmsDb: Number(rmsDb.toFixed(1)),
    peakDb: Number(peakDb.toFixed(1)),
    recommendedGainDb: rounded,
  };
}

/**
 * Decode a short slice of source audio into 16kHz mono s16le PCM via ffmpeg (no temp files).
 */
export function decodeAudioSlicePcm(
  audioPath: string,
  windowStartSec: number,
  windowDurationSec: number,
  options?: { speechBandpass?: boolean; sampleRate?: number },
): Int16Array {
  const sampleRate = options?.sampleRate ?? 16000;
  const filters: string[] = [];
  if (options?.speechBandpass) {
    // Attenuate low-end BGM bass and high-frequency shimmer while keeping vocal formants crisp
    filters.push('highpass=f=180', 'lowpass=f=3800');
  }

  const args = [
    '-v',
    'error',
    '-ss',
    String(Math.max(0, windowStartSec)),
    '-t',
    String(Math.max(0.2, windowDurationSec)),
    '-i',
    audioPath,
    ...(filters.length > 0 ? ['-af', filters.join(',')] : []),
    '-ac',
    '1',
    '-ar',
    String(sampleRate),
    '-f',
    's16le',
    'pipe:1',
  ];

  const buf = execFileSync('ffmpeg', args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  });

  const sampleCount = Math.floor(buf.byteLength / 2);
  const out = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    out[i] = buf.readInt16LE(i * 2);
  }
  return out;
}

export interface AcousticClipRefineResult {
  start: number;
  end: number;
  duration: number;
  noiseFloorDb: number;
  speechRmsDb: number;
  recommendedGainDb: number;
  adjusted: boolean;
}

/**
 * Perform bandpass speech-edge snapping and loudness estimation on a single candidate clip.
 */
export function refineCandidateAcoustically(
  audioPath: string,
  approxStartSec: number,
  approxEndSec: number,
  options?: BoundaryRefineOptions & { contextPaddingSec?: number },
): AcousticClipRefineResult {
  const padSec = options?.contextPaddingSec ?? 2.0;
  const windowStart = Math.max(0, approxStartSec - padSec);
  const windowDuration = Math.max(1.0, approxEndSec - approxStartSec + padSec * 2);

  const bandpassPcm = decodeAudioSlicePcm(audioPath, windowStart, windowDuration, {
    speechBandpass: true,
    sampleRate: 16000,
  });
  const profile = analyzeEnergyFrames(bandpassPcm, 16000, 10);

  const localStart = approxStartSec - windowStart;
  const localEnd = Math.max(localStart + 0.25, approxEndSec - windowStart);
  const refined = refineBoundaryByEnergy(profile, localStart, localEnd, options);

  // Measure gain on full-band signal (without bandpass attenuation)
  const fullPcm = decodeAudioSlicePcm(audioPath, windowStart, windowDuration, {
    speechBandpass: false,
    sampleRate: 16000,
  });
  const loudness = estimateRecommendedGain(fullPcm, 16000, refined.startSec, refined.endSec);

  const absStart = roundSec(windowStart + refined.startSec, 2);
  const absEnd = roundSec(windowStart + refined.endSec, 2);
  const duration = roundSec(Math.max(0.3, absEnd - absStart), 2);

  return {
    start: absStart,
    end: roundSec(absStart + duration, 2),
    duration,
    noiseFloorDb: refined.noiseFloorDb,
    speechRmsDb: loudness.rmsDb,
    recommendedGainDb: loudness.recommendedGainDb,
    adjusted: refined.adjusted,
  };
}
