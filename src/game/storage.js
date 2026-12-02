// 記録の保存先
//   アプリ版（iPhone・Android）：アプリ専用の保存場所（Capacitor の Preferences）を正とする。
//     ブラウザの保存領域（localStorage）は、端末の空きが少ないと消されることがあるため。
//   Web 版：今まで通り localStorage だけ。
//
// ゲームのほかのプログラムは、今まで通り localStorage をその場で読み書きする。
// そのために、起動時（initStorage）に次のことをしてから、ゲームを始める。
//   1. Preferences に記録がなく、localStorage にあれば（前の版から更新した最初の起動）、Preferences へコピーする（引っ越し）
//   2. Preferences の記録を localStorage に書き戻す（localStorage が消されていても元に戻る）
//   3. これからの localStorage への書き込み・削除（「crane.」で始まるもの）を、Preferences にも同じように反映する
const PREFIX = 'crane.';
const MIGRATED_KEY = 'crane.storage.migrated';   // Preferences への引っ越しが済んだ印（Preferences 側に置く）

// アプリの中の Capacitor（ネイティブ側が入れる部分だけ）には registerPlugin がないので、
// nativePromise（プラグイン名・メソッド名・引数）で直接呼ぶ
function nativePrefs() {
  const C = window.Capacitor;
  if (!C || typeof C.nativePromise !== 'function') return null;   // Web 版
  try { if (typeof C.isNativePlatform === 'function' && !C.isNativePlatform()) return null; } catch { return null; }
  const call = (method, options = {}) => C.nativePromise('Preferences', method, options);
  return {
    keys: () => call('keys'),
    get: o => call('get', o),
    set: o => call('set', o),
    remove: o => call('remove', o)
  };
}

export let storageMode = 'web';   // 'web' / 'native'（設定の画面などで確認用）

export async function initStorage() {
  const prefs = nativePrefs();
  if (!prefs) return;
  try {
    const { keys } = await prefs.keys();
    const ours = keys.filter(k => k.startsWith(PREFIX));
    // 1. 引っ越し：Preferences にまだ何もない（引っ越しの印もない）ときだけ、localStorage の記録をコピーする
    if (!ours.includes(MIGRATED_KEY)) {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX)) await prefs.set({ key: k, value: localStorage.getItem(k) });
      }
      await prefs.set({ key: MIGRATED_KEY, value: '1' });
    } else {
      // 2. Preferences の記録を localStorage に書き戻す（Preferences が正）
      for (const k of ours) {
        if (k === MIGRATED_KEY) continue;
        const { value } = await prefs.get({ key: k });
        if (value != null) localStorage.setItem(k, value);
      }
      // Preferences にない記録は、localStorage からも消す（削除した記録が戻ってこないように）
      const keep = new Set(ours);
      const drop = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(PREFIX) && !keep.has(k)) drop.push(k);
      }
      for (const k of drop) localStorage.removeItem(k);
    }
  } catch (e) {
    console.warn('保存場所の読み込みに失敗（localStorage だけで続ける）', e);
    return;
  }
  // 3. これからの書き込み・削除を Preferences にも反映する（順番どおりに送る）
  let chain = Promise.resolve();
  const send = fn => { chain = chain.then(fn).catch(e => console.warn('保存に失敗', e)); };
  const proto = Object.getPrototypeOf(localStorage);
  const origSet = proto.setItem, origRemove = proto.removeItem;
  proto.setItem = function (k, v) {
    origSet.call(this, k, v);
    if (this === localStorage && String(k).startsWith(PREFIX)) send(() => prefs.set({ key: String(k), value: String(v) }));
  };
  proto.removeItem = function (k) {
    origRemove.call(this, k);
    if (this === localStorage && String(k).startsWith(PREFIX)) send(() => prefs.remove({ key: String(k) }));
  };
  storageMode = 'native';
}
