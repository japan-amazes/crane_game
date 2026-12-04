// =============================================================
// 1曲をブランクなしでループさせる部品（クールの曲で使う）
// ・テスト用のページで、Safari でもアプリでも問題なく動くことを確かめた鳴らし方
// ・ゲームの効果音とは別に、この曲専用の音の仕組み（AudioContext）を使う（トップ画面の曲と同じ考え方）
// ・曲は最初に1回だけ読み込んで覚えておく。ファイル全体をそのままくり返す
// ・止めるときは、曲を止めて切り離し、専用の音の仕組みも止める（ためてある音が残らないように）
// ・別のアプリに切り替えたときは reset() で専用の音の仕組みを閉じる（読み込んだ曲は残す）。次に鳴らすときに作り直す
// =============================================================
export function createLoopPlayer(url) {
  let ctx = null, gain = null, buffer = null, loading = null, src = null;
  let tap = null;     // 録画用：この曲の音を取り出す口（tapStream で作る）
  let want = false;   // 鳴らしたい状態か（止めたら false）
  let vol = 1;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    gain = ctx.createGain();
    gain.gain.value = vol;
    gain.connect(ctx.destination);
    return ctx;
  }

  // 曲を読み込む（1回だけ。読み込み中にもう一度呼ばれたら、同じ読み込みを待つ）
  async function load() {
    if (buffer) return buffer;
    if (!loading) {
      loading = (async () => {
        const r = await fetch(url);
        // アプリ版では、中に入っている音声ファイルを読むと、成功しても番号（status）が 0 で返る。
        //   なので番号では判断せず、エラーの番号（400 以上）のときと、中身が空のときだけ失敗にする
        if (r.status >= 400) throw new Error('取得失敗 ' + r.status);
        const data = await r.arrayBuffer();
        if (!data.byteLength) throw new Error('取得失敗（中身が空） ' + r.status);
        return await new Promise((ok, ng) => ctx.decodeAudioData(data, ok, ng));
      })();
    }
    try { buffer = await loading; } finally { loading = null; }
    return buffer;
  }

  return {
    // 鳴らす（もう鳴っていたら何もしない）
    async play() {
      want = true;
      if (!ensure()) return;
      if (ctx.state !== 'running') ctx.resume().catch(() => { /* 次の操作でやり直す */ });
      try { await load(); } catch (e) { console.warn('曲を読み込めませんでした', url, e); return; }
      if (!want || src) return;   // 読み込んでいる間に止められた／もう鳴っている
      src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.connect(gain);
      src.start(0);
    },
    // 止める
    stop() {
      want = false;
      if (src) {
        try { src.stop(); } catch { /* 止まっている */ }
        try { src.disconnect(); } catch { /* 切り離し済み */ }
        src = null;
      }
      if (ctx && ctx.state === 'running') ctx.suspend();
    },
    // 専用の音の仕組みを閉じる（読み込んだ曲は残す）。次の play() で新しく作り直す
    reset() {
      want = false;
      if (src) {
        try { src.stop(); } catch { /* 止まっている */ }
        try { src.disconnect(); } catch { /* 切り離し済み */ }
        src = null;
      }
      if (ctx) { try { ctx.close(); } catch { /* 閉じ済み */ } }
      ctx = null; gain = null; tap = null;
    },
    // 録画用：この曲の音を取り出す（MediaStream）。鳴らしていなくても作れる
    tapStream() {
      if (!ensure()) return null;
      if (!tap) { tap = ctx.createMediaStreamDestination(); gain.connect(tap); }
      return tap.stream;
    },
    // 音の仕組みが止まっていたら動かす（画面に触れたときに呼ぶ）
    resume() { if (want && ctx && ctx.state !== 'running') ctx.resume().catch(() => {}); },
    setVolume(v) { vol = v; if (gain) gain.gain.value = v; }
  };
}
