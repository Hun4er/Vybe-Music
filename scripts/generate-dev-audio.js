import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../client/public/audio');

const SAMPLE_RATE = 22050;

const TRACK_SPECS = [
  {
    file: 'midnight-pulse.wav',
    durationSeconds: 14,
    notes: [220.0, 261.63, 329.63, 392.0], // A minor 7th
    tempoHz: 0.5,
  },
  {
    file: 'velvet-horizon.wav',
    durationSeconds: 15,
    notes: [174.61, 220.0, 261.63, 329.63], // F major 7th
    tempoHz: 0.4,
  },
  {
    file: 'warm-static.wav',
    durationSeconds: 12,
    notes: [196.0, 246.94, 293.66, 369.99], // G major 7th
    tempoHz: 0.6,
  },
  {
    file: 'iframe-companion-demo.wav',
    durationSeconds: 16,
    notes: [261.63, 329.63, 392.0, 493.88], // C major 7th
    tempoHz: 0.45,
  },
];

function createWavBuffer({ durationSeconds, notes, tempoHz }) {
  const numSamples = SAMPLE_RATE * durationSeconds;
  const dataSize = numSamples * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28); // Byte rate
  buffer.writeUInt16LE(2, 32); // Block align
  buffer.writeUInt16LE(16, 34); // Bits per sample
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < numSamples; i++) {
    const t = i / SAMPLE_RATE;
    const fadeIn = Math.min(1, t / 0.6);
    const fadeOut = Math.min(1, (durationSeconds - t) / 0.8);
    const envelope = Math.min(fadeIn, fadeOut);
    const pulse = 0.72 + 0.28 * Math.sin(2 * Math.PI * tempoHz * t);

    let sample = 0;
    for (let n = 0; n < notes.length; n++) {
      const freq = notes[n];
      const weight = 1 / (n + 1.5);
      sample += weight * Math.sin(2 * Math.PI * freq * t);
    }

    const normalized = Math.max(
      -1,
      Math.min(1, sample * 0.22 * envelope * pulse),
    );
    buffer.writeInt16LE(Math.round(normalized * 32767), 44 + i * 2);
  }

  return buffer;
}

await fs.mkdir(outDir, { recursive: true });
for (const spec of TRACK_SPECS) {
  const target = path.join(outDir, spec.file);
  await fs.writeFile(target, createWavBuffer(spec));
  console.info(`Generated ${target} (${spec.durationSeconds}s)`);
}
