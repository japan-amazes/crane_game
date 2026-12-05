// テスト用：CMを見た回数を数える（一番初めからラウンド1コンプリートまでに何回CMを見るかを調べるため）
//   保存は「crane.」で始まるので、デバッグの「最初の状態に戻す」でも一緒に0に戻る
const KEY = 'crane.adCount.v1';
// 数える種類：広告を見て＋クレジット / CMを見て次のステージへ / ステージ画面からCMを見て移る
export const AD_KINDS = { credit: '＋クレジット', skip: '次のステージへ', move: 'ステージ移動' };

export function adCounts() {
  let o = {};
  try { o = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* 読めないときは0から */ }
  const c = {};
  for (const k of Object.keys(AD_KINDS)) c[k] = Number(o[k]) || 0;
  return c;
}
export function adTotal() {
  const c = adCounts();
  return Object.values(c).reduce((a, b) => a + b, 0);
}
export function addAdCount(kind) {
  const c = adCounts();
  c[kind] = (c[kind] || 0) + 1;
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* 保存できない環境 */ }
}
export function resetAdCount() {
  try { localStorage.removeItem(KEY); } catch { /* 保存できない環境 */ }
}
