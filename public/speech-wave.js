const headerSize = 44;
export const speechSampleRate = 16000;
export const maxSpeechSeconds = 120;
export const maxSpeechWaveBytes = headerSize + speechSampleRate * maxSpeechSeconds * 2;

export function trimSpeechSilence(wave, sampleRate, pause) {
  const quiet = .0004;
  const trimLimit = Math.min(Math.round(sampleRate * .6), Math.floor(wave.length / 3));
  const margin = Math.round(sampleRate * .02);
  let start = 0;
  let end = wave.length;
  while (start < trimLimit && Math.abs(wave[start]) < quiet) start++;
  while (end > wave.length - trimLimit && Math.abs(wave[end - 1]) < quiet) end--;
  start = Math.max(0, start - margin);
  end = Math.min(wave.length, end + margin);
  const longestGap = Math.round(sampleRate * .26);
  const keepOnEachSide = Math.round(sampleRate * .055);
  const cuts = [];
  let removed = 0;
  let quietStart = start;
  for (let index = start; index < end; index++) {
    if (Math.abs(wave[index]) <= .0008) continue;
    if (quietStart > start && index - quietStart > longestGap) {
      const from = quietStart + keepOnEachSide;
      const to = index - keepOnEachSide;
      cuts.push({ from, to });
      removed += to - from;
    }
    quietStart = index + 1;
  }
  const samples = new Float32Array(end - start - removed + Math.round(sampleRate * pause));
  let offset = 0;
  for (const { from, to } of cuts) {
    samples.set(wave.subarray(start, from), offset);
    offset += from - start;
    start = to;
  }
  samples.set(wave.subarray(start, end), offset);
  return samples;
}

export function encodeSpeechWave(samples, sampleRate = speechSampleRate) {
  const view = new DataView(new ArrayBuffer(headerSize + samples.length * 2));
  const tag = (offset, value) => {
    for (let index = 0; index < value.length; index++) view.setUint8(offset + index, value.charCodeAt(index));
  };
  tag(0, "RIFF");
  view.setUint32(4, view.byteLength - 8, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, "data");
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    const sample = Math.max(-1, Math.min(1, samples[index]));
    view.setInt16(headerSize + index * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return view.buffer;
}

export function encodeMicrophoneWave(audio) {
  const frames = Math.min(audio.length, maxSpeechSeconds * speechSampleRate);
  if (frames < speechSampleRate * .35) return null;
  const channelCount = audio.numberOfChannels;
  const firstChannel = audio.getChannelData(0).subarray(0, frames);
  if (channelCount === 1) return encodeSpeechWave(firstChannel);

  const mono = new Float32Array(frames);
  let strongestChannel = firstChannel;
  let strongestEnergy = 0;
  let totalEnergy = 0;
  for (let channel = 0; channel < channelCount; channel++) {
    const samples = audio.getChannelData(channel).subarray(0, frames);
    let energy = 0;
    for (let frame = 0; frame < frames; frame++) {
      const sample = samples[frame];
      mono[frame] += sample / channelCount;
      energy += sample * sample;
    }
    totalEnergy += energy;
    if (energy > strongestEnergy) {
      strongestEnergy = energy;
      strongestChannel = samples;
    }
  }

  let mixedEnergy = 0;
  for (const sample of mono) mixedEnergy += sample * sample;
  // Opposite channel polarity can cancel speech in a mono mix. Keep one channel
  // when the mix loses over 6 dB compared with averaging uncorrelated channels.
  const expectedMixedEnergy = totalEnergy / (channelCount * channelCount);
  const cancelsSpeech = mixedEnergy < expectedMixedEnergy / 4;
  return encodeSpeechWave(cancelsSpeech ? strongestChannel : mono);
}

// The upload endpoint only accepts the bounded mono PCM format produced by the browser.
export function isSpeechWave(bytes) {
  if (bytes.byteLength <= headerSize || bytes.byteLength > maxSpeechWaveBytes || bytes.byteLength % 2) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(0) === 0x52494646 && // RIFF
    view.getUint32(4, true) === bytes.byteLength - 8 &&
    view.getUint32(8) === 0x57415645 && // WAVE
    view.getUint32(12) === 0x666d7420 && // fmt
    view.getUint32(16, true) === 16 &&
    view.getUint16(20, true) === 1 &&
    view.getUint16(22, true) === 1 &&
    view.getUint32(24, true) === speechSampleRate &&
    view.getUint32(28, true) === speechSampleRate * 2 &&
    view.getUint16(32, true) === 2 &&
    view.getUint16(34, true) === 16 &&
    view.getUint32(36) === 0x64617461 && // data
    view.getUint32(40, true) === bytes.byteLength - headerSize;
}
