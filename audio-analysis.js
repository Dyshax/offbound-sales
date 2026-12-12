export class VoiceGate {
  constructor(onFrame,onEnd) {
    this.onFrame=onFrame;this.onEnd=onEnd;this.pre=[];this.active=false;
    this.quiet=0;this.frames=0;this.noise=.001;this.at=0;
  }
  push(pcm,level,at) {
    const speech=level>Math.max(.0035,Math.min(.022,this.noise*2.8));
    if(!this.active || !this.frames) {
      if(!this.active && !speech)this.noise=.97*this.noise+.03*level;
      this.pre.push(pcm);if(this.pre.length>3)this.pre.shift();
      if(!speech){
        if(this.active && ++this.quiet>=5)this.flush();
        return;
      }
      this.active=true;this.at=Math.max(0,at-this.pre.length*100);
      for(const block of this.pre)this.onFrame(block,this.at);
      this.frames=this.pre.length;this.pre=[];
    } else {this.onFrame(pcm,this.at);this.frames++;}
    this.quiet=speech?0:this.quiet+1;
    if(this.quiet>=5)this.flush();
    else if(this.frames>=110){
      // Transcribe long speech in chunks, but keep listening until an actual pause.
      this.onEnd(this.at);
      this.frames=0;
    }
  }
  flush() {
    if(this.frames)this.onEnd(this.at);
    this.active=false;this.frames=0;this.quiet=0;this.pre=[];
  }
}

export async function analyser(media,rate,onFrame,onMeter) {
  const ctx=new AudioContext(), nodes=[],flushers=[];
  try {
    await ctx.resume();
    await ctx.audioWorklet.addModule("/pcm.js");
    const silent=ctx.createGain();silent.gain.value=0;silent.connect(ctx.destination);
    const inputs=media.player?[media.player]:media.streams;
    for(const [ch,stream] of inputs.entries()){
      if(!stream)continue;
      const source=media.player?ctx.createMediaElementSource(stream):ctx.createMediaStreamSource(stream);
      if(media.player)source.connect(ctx.destination);
      const work=new AudioWorkletNode(ctx,"dysales-pcm",{processorOptions:{rate}});
      let flushResolve;
      work.port.onmessage=({data})=>{
        if(data.flushed){flushResolve?.();return;}
        const pcm=data.pcm;let sum=0;for(const sample of pcm)sum+=(sample/32768)**2;
        const rms=Math.sqrt(sum/pcm.length);
        const seconds=media.player?media.player.currentTime:ctx.currentTime;
        onMeter(ch,Math.min(1,rms*8));onFrame(ch,pcm,rms,Math.round(seconds*1000));
      };
      source.connect(work);work.connect(silent);
      nodes.push(source,work);flushers.push(()=>new Promise(resolve=>{source.disconnect();flushResolve=resolve;work.port.postMessage("flush");}));
    }
    return {ctx, async close(){
      await Promise.race([Promise.all(flushers.map(flush=>flush())),new Promise(r=>setTimeout(r,350))]);
      nodes.forEach(n=>n.disconnect());await ctx.close();
    }};
  } catch(e){await ctx.close();throw e;}
}
