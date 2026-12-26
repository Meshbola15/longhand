// Lets a test move the clock.
const R = Date; let skew = +(localStorage.getItem('skew') || 0);
window.Date = class extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + skew); } static now() { return R.now() + skew; } };
window.setSkew = v => { skew = v; localStorage.setItem('skew', v); };
