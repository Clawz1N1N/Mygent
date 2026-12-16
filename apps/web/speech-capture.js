// Raw PCM avoids the browser's container, codec and noise gate. Nothing
// is written to the output bus, so a live monitor cannot feed back.
class SpeechInput extends AudioWorkletProcessor {
  constructor(){
    super()
    this.data=new Float32Array(2048)
    this.offset=0
  }
  process([channels]){
    if(!channels.length)return true
    for(let i=0;i<channels[0].length;i++){
      let value=0
      for(const channel of channels)if(Math.abs(channel[i])>Math.abs(value))value=channel[i]
      this.data[this.offset++]=value
      if(this.offset===this.data.length){
        this.port.postMessage(this.data,[this.data.buffer])
        this.data=new Float32Array(2048)
        this.offset=0
      }
    }
    return true
  }
}
registerProcessor('mygent-speech-input',SpeechInput)
