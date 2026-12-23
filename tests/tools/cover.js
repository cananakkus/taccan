// Runs inside the page: ten times a second it looks for anything lying over a word still in play or
// over the clue, and for words without clear air at their sides. look.mjs reads window.__cover.
export function watchCover() {
  const found = window.__cover = { looks: 0, hits: {}, air: 99, tight: '' };
  // How many pixels one box reaches into the other. A word's box is cut to its letters: capitals stand
  // on the line and leave an eighth of the box empty above and below.
  const deep = (a, b) => { const cut = b.height * 0.12; return Math.min(Math.min(a.right, b.right) - Math.max(a.left, b.left), Math.min(a.bottom, b.bottom - cut) - Math.max(a.top, b.top + cut)); };
  setInterval(() => {
    const board = document.querySelector('#board'); if (!board?.children.length || board.closest('[hidden]') || board.classList.contains('deal')) return;
    found.looks++;
    const words = [...board.querySelectorAll('.card:not(.shown) .front .w')].map(el => [el.textContent, el.getBoundingClientRect(), el]);
    const clue = document.querySelector('#banner .word'); if (clue) words.push([`clue ${clue.textContent}`, clue.getBoundingClientRect(), clue]);
    for (const el of document.querySelectorAll('.speech:not(.bye), .shot.hit:not(.bye), .flyer, .toast:not([hidden]), .net:not([hidden]), .card:not(.shown) .key svg, .perch .bird, .catch')) {
      if (el.matches('.flyer') && getComputedStyle(el).opacity < 0.5) continue;
      const r = el.getBoundingClientRect(), kind = el.closest('.perch') ? 'perch' : el.closest('.key') ? 'key' : el.classList[0];
      if (kind === 'catch') continue;   // the turned card's own picture on its way out
      for (const [w, b] of words) { const d = deep(r, b); if (d > 1.5) { const own = clueEl => clueEl.closest('.card')?.className.replace(/card|k-\w+/g, '').trim() || '', k = `${kind} over ${w}`, h = found.hits[k] ||= { n: 0, px: 0, at: '' }; h.n++; if (d > h.px) { h.px = Math.round(d); h.at = own(words.find(x => x[1] === b)[2]); } } }
    }
    for (const card of board.children) {
      const c = card.getBoundingClientRect(), w = card.querySelector(card.matches('.shown') ? '.back .w' : '.front .w').getBoundingClientRect();
      if (card.matches('.turning, .lifted')) continue;
      const air = Math.min(w.left - c.left, c.right - w.right); if (air < found.air) { found.air = Math.round(air * 10) / 10; found.tight = card.textContent; }
    }
  }, 100);
}
