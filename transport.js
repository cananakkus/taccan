// Allow normal 60 Hz controls and packets released in a delayed network batch,
// while bounding sustained floods independently of wall-clock second boundaries.
export class TokenBucket {
  constructor(capacity, perSecond, now = () => performance.now()) {
    this.capacity = capacity; this.perSecond = perSecond; this.now = now;
    this.tokens = capacity; this.at = now();
  }
  take() {
    const at = this.now();
    this.tokens = Math.min(this.capacity, this.tokens + Math.max(0, at - this.at) * this.perSecond / 1000);
    this.at = at;
    if (this.tokens < 1) return false;
    this.tokens--; return true;
  }
}
