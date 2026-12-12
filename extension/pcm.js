class Pcm extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.target = options.processorOptions.rate;
    this.ratio = sampleRate / this.target;
    this.reset();
    this.port.onmessage = e => {
      if (e.data === "flush") {
        if (this.n) this.emit();
        this.port.postMessage({flushed:true});
      }
    };
  }
  reset() {
    this.buf = new Int16Array(Math.round(this.target / 10));
    this.n = 0; this.sum = 0; this.count = 0; this.phase = 0;
  }
  emit() {
    const data = this.buf.slice(0,this.n);
    this.port.postMessage({pcm:data}, [data.buffer]);
    this.n = 0;
  }
  process(inputs) {
    const channels = inputs[0];
    if (!channels.length) return true;
    for (let i=0;i<channels[0].length;i++) {
      let value=0;
      for (const channel of channels) value+=channel[i];
      this.sum+=value/channels.length; this.count++; this.phase++;
      if (this.phase >= this.ratio) {
        const mean=this.sum/this.count;
        this.buf[this.n++]=Math.round(Math.min(1,Math.max(-1,mean))*32767);
        this.phase-=this.ratio; this.sum=0; this.count=0;
        if (this.n === this.buf.length) this.emit();
      }
    }
    return true;
  }
}
registerProcessor("offbound-pcm",Pcm);
