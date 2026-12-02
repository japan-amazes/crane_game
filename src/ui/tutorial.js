// チュートリアルの吹き出し
//   画面全体を薄暗くして、説明の吹き出しを出す。画面のどこかをタップすると次へ進む
//   target（要素）を渡すと、その部分だけ明るく抜いて金色の枠で囲む（説明しているボタンを目立たせる）
//   say(text, target) は、タップされたら終わる Promise を返す
export function createTutorialOverlay() {
  const el = document.createElement('div');
  el.id = 'tut';
  el.hidden = true;
  el.innerHTML = '<div class="tut-hole"></div><div class="tut-bubble"><p></p><small>タップで次へ</small></div>';
  document.body.appendChild(el);
  const hole = el.querySelector('.tut-hole'), bubble = el.querySelector('.tut-bubble'), p = bubble.querySelector('p');
  let done = null;
  el.addEventListener('pointerdown', e => {
    e.preventDefault();
    e.stopPropagation();
    if (!done) return;
    const d = done; done = null;
    el.hidden = true;
    d();
  });
  function place(target) {
    if (!target) { hole.hidden = true; el.classList.remove('has-hole'); return null; }
    const r = target.getBoundingClientRect(), pad = 6;
    hole.hidden = false;
    el.classList.add('has-hole');
    Object.assign(hole.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    return r;
  }
  //   dim：false なら画面を暗くしない（赤いラインなど、筐体の中を見せたいとき）
  function say(text, target = null, { dim = true } = {}) {
    p.innerHTML = text.split('\n').map(t => `<span>${t}</span>`).join('<br>');
    el.hidden = false;
    el.classList.toggle('no-dim', !dim);
    const r = place(target);
    // 吹き出しの位置：説明するボタンがあればその上、なければ筐体の画面の下寄り
    bubble.style.top = '';
    bubble.style.bottom = '';
    if (r) bubble.style.bottom = `${innerHeight - r.top + 18}px`;
    else bubble.style.top = '38%';
    return new Promise(ok => { done = ok; });
  }
  return { say, get open() { return !el.hidden; } };
}
