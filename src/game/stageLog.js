// テスト用：各ステージを何回のプレイでクリアできたかの記録（失敗した回も数える）
//   カスタムモード・チュートリアルは数えない。1つのステージは最初にクリアしたときだけ記録する
//   保存は「crane.」で始まるので、デバッグの「最初の状態に戻す」でも一緒に消える
const KEY = 'crane.stageLog.v1';

function load() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* 読めないときは空から */ }
  return { tries: o.tries || {}, log: o.log || [] };   // tries：クリアまでのプレイ回数（途中） / log：クリアした記録 [{ r, s, n }]
}
function save(o) {
  try { localStorage.setItem(KEY, JSON.stringify(o)); } catch { /* 保存できない環境 */ }
}

// 1回のプレイが終わったとき（round：周回 0〜 / stage：ステージ 0〜 / win：クリアしたか）
export function logPlay(round, stage, win) {
  const o = load();
  const k = `${round}-${stage}`;
  if (o.log.some(e => e.r === round && e.s === stage)) return;   // もう記録済み（クリア済みのステージを遊んだとき）
  o.tries[k] = (o.tries[k] || 0) + 1;
  if (win) { o.log.push({ r: round, s: stage, n: o.tries[k] }); delete o.tries[k]; }
  save(o);
}

// 記録を文字にする（1行に1ステージ。ステージの順）
export function stageLogText() {
  const log = load().log.slice().sort((a, b) => a.r - b.r || a.s - b.s);
  return log.map(e => `${e.r > 0 ? `${e.r + 1}周目 ` : ''}St:${e.s + 1}　${e.n}回`).join('\n');
}

export function resetStageLog() {
  try { localStorage.removeItem(KEY); } catch { /* 保存できない環境 */ }
}
