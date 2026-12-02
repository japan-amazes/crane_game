// ユーザー名のきまり
//   長さ：半角15文字まで（全角は2文字分と数える）
//   入力しなかったときの名前：「HookKing」＋ランダムな7桁（progress が初回に作って保存する）
//   禁止語：NG_WORDS のどれかを含む名前は使えない（ひらがな・カタカナ・大文字小文字・全角半角の違いは同じとみなす）
export const NAME_MAX = 15;

// 1文字の幅：半角（英数字・記号・半角カナ）は1、それ以外（全角）は2
export function charWidth(ch) {
  const c = ch.codePointAt(0);
  if (c <= 0x7e) return 1;
  if (c >= 0xff61 && c <= 0xff9f) return 1;   // 半角カナ
  return 2;
}
export function nameWidth(s) { let w = 0; for (const ch of s) w += charWidth(ch); return w; }
// 上限を超える分を切り落とす
export function clipName(s) {
  let w = 0, out = '';
  for (const ch of s) { w += charWidth(ch); if (w > NAME_MAX) break; out += ch; }
  return out;
}

export function makeDefaultName() {
  let d = '';
  for (let i = 0; i < 7; i++) d += Math.floor(Math.random() * 10);
  return `HookKing${d}`;
}

// 禁止語（最初は少なめ。あとから足せる）
export const NG_WORDS = [
  'ばか', 'あほ', 'しね', 'ころす', 'きちがい', 'かす', 'くず', 'ちんこ', 'まんこ', 'うんこ', 'せっくす', 'れいぷ',
  'fuck', 'shit', 'bitch', 'sex', 'porn', 'nigger', 'nigga', 'kill', 'rape', 'dick', 'pussy',
  '死ね', '殺す', '馬鹿', '阿呆', '糞', '屑'
];
// 比べるための形：全角英数→半角、大文字→小文字、カタカナ→ひらがな、空白・記号を取る
function normalize(s) {
  return s.normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60))
    .replace(/[\s_\-.・ー]/g, '');
}
export function isNgName(s) {
  const n = normalize(s);
  return NG_WORDS.some(w => n.includes(normalize(w)));
}

// 入力した名前を確かめる：使えるなら { ok: true, name }、使えないなら { ok: false, msg }
export function checkName(raw) {
  const name = clipName(raw.trim());
  if (!name) return { ok: false, msg: '名前を入力してください' };
  if (isNgName(name)) return { ok: false, msg: 'その名前は使えません' };
  return { ok: true, name };
}
