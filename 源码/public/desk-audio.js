// One device context serves the open desks; each playing desk has its own mix bus.
let device;
export function deskAudio() {
  let output, splitter, analysers = [], master = 1;
  const sources = new Map(), samples = new Float32Array(2048);

  function enable() {
    device ??= new AudioContext();
    if (!output) {
      output = device.createGain();
      output.gain.value = master;
      output.connect(device.destination);
      splitter = device.createChannelSplitter(2);
      output.connect(splitter);
      analysers = [0,1].map(channel => {
        const analyser = device.createAnalyser();
        analyser.fftSize = samples.length;
        splitter.connect(analyser, channel);
        return analyser;
      });
    }
    if (device.state !== 'running') return device.resume();
  }
  function setMaster(value) {
    master = value;
    if (output) output.gain.setTargetAtTime(value, device.currentTime, .008);
  }
  function level(el, value) {
    if (!output) return;
    let audio = sources.get(el);
    if (!audio) {
      const input = device.createMediaElementSource(el), gain = device.createGain();
      gain.gain.value = value;
      input.connect(gain); gain.connect(output);
      audio = {input, gain, value}; sources.set(el, audio);
    } else if (audio.value !== value) {
      audio.gain.gain.setTargetAtTime(value, device.currentTime, .006);
      audio.value = value;
    }
  }
  function release(el) {
    const audio = sources.get(el);
    if (!audio) return;
    audio.input.disconnect(); audio.gain.disconnect(); sources.delete(el);
  }
  function peak() {
    let max = 0;
    for (const analyser of analysers) {
      analyser.getFloatTimeDomainData(samples);
      for (const sample of samples) max = Math.max(max, Math.abs(sample));
    }
    return max;
  }
  function unload() {
    for (const el of sources.keys()) release(el);
    output?.disconnect(); splitter?.disconnect();
    output = splitter = null; analysers = [];
  }
  return {enable, setMaster, level, release, peak, unload};
}
