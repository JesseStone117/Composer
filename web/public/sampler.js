// Composer · recorded cello, viola section, violin section and harp.
// The Python packer stores a small index followed by one gapless stereo MP3.
const bankURL = new URL('./tones/ensemble.bin', import.meta.url);

function unpack(ctx, recording, [tone, root, cents, at, seconds], delay) {
  const rate = recording.sampleRate;
  const start = Math.round((at + delay) * rate);
  const length = Math.round((seconds - .04) * rate);
  const buffer = ctx.createBuffer(2, length, rate);
  const repeat = Math.round(rate * 1.26);
  const blend = Math.round(rate * .53);

  for (let c = 0; c < 2; c++) {
    const dst = buffer.getChannelData(c);
    dst.set(recording.getChannelData(c).subarray(start, start + length));
    if (tone === 'harp') {
      const fade = Math.round(rate * .31);
      for (let i = 0; i < fade; i++) dst[length - 1 - i] *= i / fade;
    } else {
      // Blend into the bow already in progress, before the loop boundary.
      // Looping back to the noisy initial attack makes held notes pulse.
      for (let i = 0; i < blend; i++) {
        const angle = (i + 1) * Math.PI / (2 * blend);
        const j = length - blend + i;
        dst[j] = Math.cos(angle) * dst[j] + Math.sin(angle) * dst[repeat - blend + i];
      }
    }
  }
  return {root, cents, buffer, loopStart: repeat / rate};
}

// A short, diffuse stereo room response shared across notes on each bus.
function roomResponse(ctx) {
  const ir = ctx.createBuffer(2, Math.round(ctx.sampleRate * .91), ctx.sampleRate);
  let seed = 7123;
  for (let c = 0; c < 2; c++) {
    const data = ir.getChannelData(c);
    let sample = 0, energy = 0;
    for (let i = 0; i < data.length; i++) {
      seed = Math.imul(1664525, seed) + 1013904223 | 0;
      const t = i / ctx.sampleRate - .015;
      sample = .68 * sample + .32 * seed / 2147483648;
      if (t > 0) {
        data[i] = sample * Math.min(1, t * 80) * Math.exp(-7.4 * t);
        energy += data[i] ** 2;
      }
    }
    const gain = .153 / Math.sqrt(energy);
    for (let i = 0; i < data.length; i++) data[i] *= gain;
  }
  return ir;
}

let builtIn;
export function samplerBlob() {
  // Playback and export share the very same compressed recording.
  return builtIn ??= fetch(bankURL).then(response => {
    if (!response.ok) throw new Error('Could not load the instrument recordings.');
    return response.blob();
  }).catch(err => { builtIn = null; throw err; });
}

export function samplerIndex(bytes) {
  const invalid = () => { throw Error('Invalid instrument recordings in this track.'); };
  if (bytes.byteLength < 5) invalid();
  const indexEnd = 4 + new DataView(bytes).getUint32(0, true);
  if (indexEnd >= bytes.byteLength || indexEnd > 65536) invalid();
  const index = JSON.parse(new TextDecoder().decode(bytes.slice(4, indexEnd)));
  if (!Array.isArray(index) || !index.length || index.length > 128) invalid();
  const tones = new Set();
  let end = 0;
  for (const row of index) {
    if (!Array.isArray(row) || row.length !== 5) invalid();
    const [tone, root, cents, at, seconds] = row;
    if (!['strings','harp'].includes(tone) || !Number.isInteger(root) || root < 1 || root > 127 ||
        !Number.isFinite(cents) || Math.abs(cents) > 100 ||
        !Number.isFinite(at) || at < end - .00001 ||
        !Number.isFinite(seconds) || seconds < (tone === 'harp' ? .4 : 1.9) || at + seconds > 300) invalid();
    end = at + seconds;
    tones.add(tone);
  }
  if (tones.size !== 2) invalid();
  return {index, indexEnd};
}

export async function loadSampler(ctx, blob = null) {
  const bytes = await (blob ?? await samplerBlob()).arrayBuffer();
  const {index, indexEnd} = samplerIndex(bytes);
  const recording = await ctx.decodeAudioData(bytes.slice(indexEnd));
  const [, , , last, length] = index[index.length - 1];
  if (recording.numberOfChannels !== 2 || Math.abs(recording.duration - last - length) > .15)
    throw Error('The instrument recording is incomplete.');
  // Some decoders retain the MP3 encoder's priming frames.
  const delay = recording.duration > last + length + .022 ? 1105 / 44100 : 0;
  const instruments = {strings: [], harp: []};
  for (const row of index) instruments[row[0]].push(unpack(ctx, recording, row, delay));
  const responseBuffer = roomResponse(ctx);
  const rooms = new WeakMap();

  // Timing is in seconds on the AudioContext clock. For a seek or loop
  // through a held note, offset is elapsed time and seconds is what remains.
  return function play(dest, tone, midi, when, seconds, gain = 1, offset = 0, dynamics, span = seconds + offset) {
    const choices = instruments[tone] || instruments.strings;
    const {root, cents, buffer, loopStart} = choices.reduce((a, b) =>
      Math.abs(a.root - midi) <= Math.abs(b.root - midi) ? a : b);
    const harp = tone === 'harp';
    const rate = 2 ** ((midi - root - cents / 100) / 12);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = rate;
    source.loop = !harp;
    source.loopStart = loopStart;
    source.loopEnd = buffer.duration;
    let skip = Math.max(0, offset) * rate;
    if (!harp && skip >= buffer.duration) {
      skip = loopStart + (skip - loopStart) % (buffer.duration - loopStart);
    }

    const env = ctx.createGain();
    const amp = env.gain;
    const attack = Math.min(seconds * .34, offset > 0 ? .014 : harp ? .003 : .085);
    const tail = harp ? .22 : Math.min(.142, seconds * (dynamics ? .24 : .42));
    const end = when + seconds;
    amp.setValueAtTime(0, when);
    amp.linearRampToValueAtTime(gain * .71, when + attack * .5);
    amp.linearRampToValueAtTime(gain, when + attack);
    amp.linearRampToValueAtTime(gain * (harp ? .98 : .91), end);
    amp.linearRampToValueAtTime(gain * .48, end + tail * .5);
    amp.linearRampToValueAtTime(0, end + tail);

    if (!rooms.has(dest)) {
      const room = ctx.createConvolver();
      room.normalize = false;
      room.buffer = responseBuffer;
      room.connect(dest);
      rooms.set(dest, room);
    }
    // A bow can swell well after the attack. Keep its place in the swell when seeking.
    let expression;
    if (dynamics && !harp) {
      expression = ctx.createGain();
      const step = span / (dynamics.length - 1);
      const at = Math.max(0, Math.min(dynamics.length - 1, offset / step));
      const i = Math.min(dynamics.length - 2, Math.floor(at));
      expression.gain.setValueAtTime(dynamics[i] + (at - i) * (dynamics[i+1] - dynamics[i]), when);
      for (let j = i + 1; j < dynamics.length; j++) {
        expression.gain.linearRampToValueAtTime(dynamics[j], when + Math.max(0, step * j - offset));
      }
      source.connect(expression);
      expression.connect(env);
    } else {
      source.connect(env);
    }
    env.connect(dest);
    env.connect(rooms.get(dest));
    source.onended = () => { source.disconnect(); expression?.disconnect(); env.disconnect(); };
    source.start(when, Math.min(skip, buffer.duration));
    source.stop(end + tail + .005);
    return source;
  };
}
