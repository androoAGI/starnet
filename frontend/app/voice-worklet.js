/* frontend/app/voice-worklet.js — off-main-thread mono PCM capture for Voice and Local Live.
   Emits 2048-sample Float32Array chunks to match the ScriptProcessorNode cadence identically. */
'use strict';

class StarNetPcmCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this._size = 2048;
    this._buf = new Float32Array(this._size);
    this._at = 0;
  }

  process(inputs) {
    const input = inputs && inputs[0] && inputs[0][0];
    if (!input || !input.length) return true;
    let offset = 0;
    while (offset < input.length) {
      const take = Math.min(this._size - this._at, input.length - offset);
      this._buf.set(input.subarray(offset, offset + take), this._at);
      this._at += take;
      offset += take;
      if (this._at >= this._size) {
        const out = this._buf;
        this._buf = new Float32Array(this._size);
        this._at = 0;
        this.port.postMessage(out, [out.buffer]);
      }
    }
    return true;
  }
}

registerProcessor('starnet-pcm-capture', StarNetPcmCapture);
