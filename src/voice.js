// Voice chat in a room: a WebRTC mesh between the people in the call, signalled over the
// game socket, with RNNoise noise suppression on the microphone. Relay credentials are
// leased from the server and renewed a minute before they expire.
const STUN = [{ urls: 'stun:stun.l.google.com:19302' }];
const RNNOISE = '@sapphi-red/web-noise-suppressor/rnnoise';

export class Voice {
  // request(type, payload) -> Promise of the server's answer; onChange() repaints.
  constructor({ request, send, base, onChange, onError, me }) {
    Object.assign(this, { request, send, base, onChange, onError, me });
    this.active = false; this.joining = false; this.muted = false; this.peers = new Map(); this.speaking = new Set();
    this.stream = null; this.out = null; this.ctx = null; this.config = { iceServers: STUN }; this.timers = [];
  }
  async join() {
    if (this.active || this.joining) return;
    this.joining = true; this.onChange();
    const generation = this.generation = (this.generation || 0) + 1;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error('mic');
      this.ctx = new AudioContext({ sampleRate: 48000 });
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true }, video: false });
      if (generation !== this.generation) { this.stream.getTracks().forEach(t => t.stop()); return; }
      this.out = await this.suppress(this.stream);
      const reply = await this.request('voice:join');
      if (generation !== this.generation) return;
      this.active = true; this.lease(reply);
      for (const id of reply.peers || []) this.connect(id, true);
      this.watchSpeaking();
    } catch (error) {
      if (generation === this.generation) { this.leave(false); this.onError(error?.code === 'VOICE_UNAVAILABLE' ? 'voiceUnavailable' : 'voiceFailed'); }
    } finally { if (generation === this.generation) { this.joining = false; this.onChange(); } }
  }
  async suppress(stream) {
    const source = this.ctx.createMediaStreamSource(stream), dest = this.ctx.createMediaStreamDestination();
    dest.channelCount = 1;
    try {
      await this.ctx.audioWorklet.addModule(`${this.base}rnnoise-worklet.js`);
      const wasm = await (await fetch(`${this.base}rnnoise.wasm`)).arrayBuffer();
      const node = new AudioWorkletNode(this.ctx, RNNOISE, { channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: { wasmBinary: wasm, maxChannels: 1 } });
      source.connect(node).connect(dest);
      this.worklet = node;
    } catch { source.connect(dest); }
    return dest.stream;
  }
  lease(config) {
    this.timers.forEach(clearTimeout); this.timers = [];
    this.config = { iceServers: config.iceServers || STUN };
    for (const peer of this.peers.values()) { peer.pc.setConfiguration(this.config); if (peer.initiator && config.renewed) peer.pc.restartIce(); }
    const left = config.expiresAt - Date.now();
    this.timers.push(setTimeout(() => this.renew(), Math.max(1000, left - 60000)));
    this.timers.push(setTimeout(() => { if (this.active) { this.leave(); this.onError('voiceUnavailable'); } }, Math.max(1000, left)));
  }
  async renew() {
    try { const c = await this.request('voice:credentials'); if (this.active) this.lease({ ...c, renewed: true }); }
    catch { if (this.active) this.timers.push(setTimeout(() => this.renew(), 10000)); }
  }
  connect(id, initiator) {
    if (this.peers.has(id)) return this.peers.get(id);
    const pc = new RTCPeerConnection(this.config), peer = { pc, initiator, pending: [], audio: null };
    this.peers.set(id, peer);
    for (const track of (this.out || this.stream).getTracks()) pc.addTrack(track, this.out || this.stream);
    pc.onicecandidate = e => { if (e.candidate) this.send('voice:signal', { target: id, kind: 'candidate', candidate: JSON.stringify(e.candidate) }); };
    pc.ontrack = e => {
      const audio = peer.audio || document.createElement('audio');
      audio.autoplay = true; audio.srcObject = e.streams[0] || new MediaStream([e.track]);
      if (!peer.audio) { peer.audio = audio; document.getElementById('voiceAudio')?.append(audio); }
      audio.play().catch(() => {});
      try { const src = this.ctx.createMediaStreamSource(audio.srcObject), an = this.ctx.createAnalyser(); an.fftSize = 256; src.connect(an); peer.analyser = an; } catch {}
    };
    pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') this.close(id); };
    pc.onnegotiationneeded = async () => {
      if (!initiator || pc.signalingState !== 'stable') return;
      try { await pc.setLocalDescription(await pc.createOffer()); this.send('voice:signal', { target: id, kind: 'offer', sdp: pc.localDescription.sdp }); } catch { this.close(id); }
    };
    this.onChange();
    return peer;
  }
  async signal({ from, kind, sdp, candidate }) {
    if (!this.active) return;
    try {
      let peer = this.peers.get(from);
      if (!peer) { if (kind === 'answer') return; peer = this.connect(from, false); }
      if (kind === 'offer') {
        await peer.pc.setRemoteDescription({ type: 'offer', sdp });
        for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c);
        await peer.pc.setLocalDescription(await peer.pc.createAnswer());
        this.send('voice:signal', { target: from, kind: 'answer', sdp: peer.pc.localDescription.sdp });
      } else if (kind === 'answer') {
        await peer.pc.setRemoteDescription({ type: 'answer', sdp });
        for (const c of peer.pending.splice(0)) await peer.pc.addIceCandidate(c);
      } else if (kind === 'candidate') {
        const c = JSON.parse(candidate);
        if (peer.pc.remoteDescription) await peer.pc.addIceCandidate(c); else peer.pending.push(c);
      }
    } catch { this.close(from); }
  }
  peerJoined(id) { if (this.active && id !== this.me()) this.connect(id, false); }
  close(id) {
    const peer = this.peers.get(id); if (!peer) return;
    peer.pc.close(); if (peer.audio) { peer.audio.srcObject = null; peer.audio.remove(); }
    this.peers.delete(id); this.speaking.delete(id); this.onChange();
  }
  toggleMute() {
    if (!this.active) return;
    this.muted = !this.muted;
    for (const t of [...(this.stream?.getAudioTracks() || []), ...(this.out?.getAudioTracks() || [])]) t.enabled = !this.muted;
    this.send('voice:mute', { muted: this.muted }); this.onChange();
  }
  watchSpeaking() {
    let local = null;
    try { const src = this.ctx.createMediaStreamSource(this.stream); local = this.ctx.createAnalyser(); local.fftSize = 256; src.connect(local); } catch {}
    const loud = an => { const d = new Uint8Array(an.frequencyBinCount); an.getByteFrequencyData(d); let s = 0; for (const v of d) s += v; return s / d.length > 15; };
    let last = false, heard = 0;
    this.poll = setInterval(() => {
      if (local && !this.muted && loud(local)) heard = Date.now();
      const now = !this.muted && Date.now() - heard < 300;
      if (now !== last) { last = now; this.send('voice:speaking', { speaking: now }); if (now) this.speaking.add(this.me()); else this.speaking.delete(this.me()); this.onChange(); }
      for (const [id, p] of this.peers) if (p.analyser) { const s = loud(p.analyser); if (s !== this.speaking.has(id)) { if (s) this.speaking.add(id); else this.speaking.delete(id); this.onChange(); } }
    }, 120);
  }
  leave(notify = true) {
    this.generation = (this.generation || 0) + 1;
    clearInterval(this.poll); this.timers.forEach(clearTimeout); this.timers = [];
    for (const id of [...this.peers.keys()]) this.close(id);
    this.stream?.getTracks().forEach(t => t.stop()); this.out?.getTracks().forEach(t => t.stop());
    try { this.worklet?.port.postMessage('destroy'); } catch {}
    this.ctx?.close().catch(() => {});
    Object.assign(this, { stream: null, out: null, ctx: null, worklet: null, active: false, joining: false, muted: false });
    this.speaking.clear();
    if (notify) this.send('voice:leave', {});
    this.onChange();
  }
}
