// =============================================================
// 音（BGM・効果音）
// 音声ファイルは使わず、ブラウザの音の機能（Web Audio）でファミコン風の音を作って鳴らす
// BGM は楽譜データ（assets/music/bgm.json）を読んで演奏する。形式は assets/music/README.md
// スマホは画面を一度タップするまで音を出せないため、最初の操作で鳴り始める
// （iPhone の Safari では「押した瞬間」では許可が下りず、「指を離したとき／タップ」で下りる。
//   そのため音の準備はタップの完了時に行い、無音を一瞬鳴らして音を出せる状態にする。鳴るまで操作のたびにやり直す）
// =============================================================

const STORE_KEY = 'crane.sound.v1';

// 音名 → 周波数（A4 = 440Hz）。例：C4, F#5, Bb3
const NOTE_INDEX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function noteFreq(name) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(name);
  if (!m) return null;
  let n = NOTE_INDEX[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  const midi = (Number(m[3]) + 1) * 12 + n;
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// 楽譜の1トラック（"C5:2 E5:2 -:4 ..."）を [{ step, len, note }] にする
export function parseTrack(text) {
  const out = [];
  let step = 0;
  for (const tok of String(text).trim().split(/\s+/)) {
    if (!tok || tok === '|') continue;            // | は小節の区切り（読みやすさ用、無視）
    const [note, lenStr] = tok.split(':');
    const len = Number(lenStr || 1);
    if (!(len > 0)) continue;
    if (note !== '-') out.push({ step, len, note });
    step += len;
  }
  return { events: out, total: step };
}

import { createLoopPlayer } from './loopPlayer.js';

export function createSound() {
  let settings = { bgm: true, sfx: true, bgmVol: 1, sfxVol: 1 };   // bgmVol・sfxVol：設定画面の音量（0〜1）
  try { Object.assign(settings, JSON.parse(localStorage.getItem(STORE_KEY) || '{}')); } catch { /* 保存できない環境 */ }

  let ctx = null, master = null, bgmGain = null, sfxGain = null;
  let bgmStreamUrl = null;   // 長い曲（stream）のとき、その URL
  // own：ブランクなしでループさせる曲は、専用の部品（loopPlayer.js）で鳴らす。今その曲を使っていれば、その URL
  let ownUrl = null;
  const loopPlayers = {};   // url → 部品
  let bgmDuck = 1;         // 録画中に BGM を下げる分（1＝そのまま）
  // 全体の音量。ほかのゲームアプリより大きかったので、前の 0.6 の 1/3 にした
  const MASTER_VOL = 0.2;   // 全体の音量（master と同じ）。専用の部品はゲームの音の仕組みを通らないので、ここで掛ける
  let fxOut = null, fxVerb = null, fxComp = null, fxEnd = null;   // fxEnd：カードパックの音の最後の音量   // fxComp：カードパックの音の出口（録画で使う）
  let bgmOut = null;   // BGM の出口（リミッターの後。録画で BGM だけ音量を変えるために使う）
  let capDest = null, capNodes = [];   // 録画用：ゲームの音をまとめて取り出す口と、つないだ部品   // カードパックの音用（左右の広がり・残響・音割れ防止つき）
  const waves = {};
  let noiseBuf = null;
  let song = null;          // { stepSec, totalSteps, swing, swingUnit, tracks: [{ wave, volume, events }] }
  let bgmBuffer = null;     // 音声ファイルの BGM（m4a など）。あるときは楽譜の曲の代わりにこれを流す
  let bgmSrc = null;
  const bgmCache = {};      // 読み込んだ曲（url ごと）
  let bgmWant = null;       // 今流したい曲の url
  const BGM_VOLUME = 0.45;  // BGM 全体の音量
  const SFX_VOLUME = 0.8;   // 効果音 全体の音量
  let songVol = 1;          // 今の曲ごとの音量の倍率
  let playing = false;
  let timer = null;
  let nextStep = 0, nextTime = 0;

  function ensure() {
    if (ctx) return ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = MASTER_VOL; master.connect(ctx.destination);
    // BGM の出口に、大きすぎる音だけを抑える仕組み（リミッター）。曲ごとに音量を上げても割れないように
    const bgmLimit = bgmOut = ctx.createDynamicsCompressor();
    bgmLimit.threshold.value = -3; bgmLimit.knee.value = 3; bgmLimit.ratio.value = 20;
    bgmLimit.attack.value = 0.003; bgmLimit.release.value = 0.15;
    bgmLimit.connect(master);
    bgmGain = ctx.createGain(); bgmGain.gain.value = bgmLevelNow(); bgmGain.connect(bgmLimit);
    sfxGain = ctx.createGain(); sfxGain.gain.value = SFX_VOLUME * settings.sfxVol; sfxGain.connect(master);
    // カードパックの音の出口：音割れを防ぐ圧縮 → 出口。残響（約1.4秒の響き）を少し混ぜる
    fxComp = ctx.createDynamicsCompressor(); fxComp.threshold.value = -14; fxComp.ratio.value = 4;
    fxEnd = ctx.createGain(); fxEnd.gain.value = 1 / 3; fxComp.connect(fxEnd); fxEnd.connect(ctx.destination);   // 全体の音量を下げた分（1/3）
    const fxMaster = ctx.createGain(); fxMaster.gain.value = 0.68; fxMaster.connect(fxComp);
    fxOut = ctx.createGain(); fxOut.gain.value = 0.8; fxOut.connect(fxMaster);
    const irLen = Math.floor(ctx.sampleRate * 1.4), ir = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < irLen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.6); }
    const conv = ctx.createConvolver(); conv.buffer = ir; conv.connect(fxMaster);
    fxVerb = ctx.createGain(); fxVerb.gain.value = 0.35; fxVerb.connect(conv);
    // パルス波（デューティ比 12.5% / 25%）：ファミコンの矩形波の音色
    for (const [name, duty] of [['pulse12', 0.125], ['pulse25', 0.25]]) {
      const N = 32, re = new Float32Array(N), im = new Float32Array(N);
      for (let k = 1; k < N; k++) im[k] = (2 / (k * Math.PI)) * Math.sin(k * Math.PI * duty);
      waves[name] = ctx.createPeriodicWave(re, im);
    }
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // 音を出せる状態になったら BGM を始める
    const c = ctx;
    ctx.addEventListener('statechange', () => { if (ctx === c && c.state === 'running') startBgm(); });
    // 別のアプリに切り替えたとき・戻ったときは、main.js が closeAll()・restore() を呼ぶ
    //   （iPhone では止めて再開させると無音のままになる不具合があるので、止めずに閉じて作り直す）
    return ctx;
  }

  // 1音を鳴らす（音色・周波数・開始時刻・長さ・音量・出力先）
  function tone(wave, freq, t, dur, vol, out, slideTo) {
    const o = ctx.createOscillator();
    if (waves[wave]) o.setPeriodicWave(waves[wave]); else o.type = wave === 'triangle' ? 'triangle' : wave === 'sine' ? 'sine' : 'square';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    const g = ctx.createGain();
    const rel = Math.min(0.04, dur * 0.3);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.005);
    g.gain.setValueAtTime(vol, t + dur - rel);
    g.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(g); g.connect(out);
    o.start(t); o.stop(t + dur + 0.01);
  }

  // 打楽器（K＝バスドラ、S＝スネア、H＝ハイハット）
  function drum(kind, t, vol, out) {
    if (kind === 'K') { tone('sine', 150, t, 0.12, vol, out, 40); return; }
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = kind === 'H' ? 'highpass' : 'bandpass';
    f.frequency.value = kind === 'H' ? 7000 : 1800;
    const g = ctx.createGain();
    const dur = kind === 'H' ? 0.04 : 0.12;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(out);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.01);
  }

  // ---- BGM ----
  function loadSong(json) {
    const stepsPerBeat = json.stepsPerBeat || 4;
    const stepSec = 60 / (json.bpm || 120) / stepsPerBeat;
    let totalSteps = 0;
    const tracks = (json.tracks || []).map(tr => {
      const { events, total } = parseTrack(tr.notes);
      totalSteps = Math.max(totalSteps, total);
      return { wave: tr.wave || 'pulse25', volume: tr.volume ?? 0.3, gate: tr.gate ?? 0.85, events };
    });
    // swing：跳ね具合（0＝跳ねない。0.33で3連符のシャッフル）。swingUnit マスごとの裏拍を遅らせる
    // 読み込んだ曲を返すだけ（今の曲 song には入れない。切り替えの途中で別の曲が鳴らないように）
    return { stepSec, totalSteps, tracks, swing: json.swing || 0, swingUnit: json.swingUnit || 2 };
  }

  function schedule() {
    const ahead = ctx.currentTime + 0.25;
    while (nextTime < ahead) {
      const off = Math.floor(nextStep / song.swingUnit) % 2 === 1 ? song.swing * song.swingUnit * song.stepSec : 0;
      const at = nextTime + off;
      for (const tr of song.tracks) {
        for (const ev of tr.events) {
          if (ev.step !== nextStep) continue;
          const dur = ev.len * song.stepSec;
          if (tr.wave === 'noise') drum(ev.note, at, tr.volume, bgmGain);
          else {
            const f = noteFreq(ev.note);
            if (f) tone(tr.wave, f, at, dur * tr.gate, tr.volume, bgmGain);
          }
        }
      }
      nextTime += song.stepSec;
      nextStep = (nextStep + 1) % song.totalSteps;
    }
  }

  // 長い曲（stream）：全部をメモリに広げず、<audio> で少しずつ読み込みながら鳴らす（iPhone でメモリを使いすぎないように）
  //   音量は Web Audio の bgmGain を通して変える（iPhone では <audio> の音量を変えられないため）
  //   最後まで行ったら、STREAM_GAP 秒空けて頭からくり返す
  const STREAM_GAP = 1.0;
  let bgmStream = null, streamGapTimer = null;   // bgmStream：{ el, url }
  const streamEls = {};   // url → { el }（createMediaElementSource は1つの要素に1回だけなので使い回す）
  function streamFor(url) {
    if (!streamEls[url]) {
      const el = new Audio(url);
      el.preload = 'auto';
      el.addEventListener('ended', () => {
        if (!playing || bgmStream !== streamEls[url]) return;
        clearTimeout(streamGapTimer);
        streamGapTimer = setTimeout(() => {
          if (!playing || bgmStream !== streamEls[url]) return;
          el.currentTime = 0;
          el.play().catch(() => {});
        }, STREAM_GAP * 1000);
      });
      const src = ctx.createMediaElementSource(el);
      src.connect(bgmGain);
      streamEls[url] = { el, url };
    }
    return streamEls[url];
  }

  // 専用の部品の音量（ゲームの BGM と同じ計算）
  function ownVolume() { return BGM_VOLUME * songVol * settings.bgmVol * MASTER_VOL * bgmDuck; }
  // ゲームの BGM の音量（曲ごとの大きさ × 設定の音量 × 録画中に下げる分）
  function bgmLevelNow() { return BGM_VOLUME * songVol * settings.bgmVol * bgmDuck; }
  // 録画中に BGM を下げる（level：1＝そのまま）。マイクがスピーカーの BGM を拾って声が聞こえなくなるのを防ぐ
  function duckBgm(level) {
    bgmDuck = level;
    if (bgmGain) bgmGain.gain.value = bgmLevelNow();
    if (ownUrl && loopPlayers[ownUrl]) loopPlayers[ownUrl].setVolume(ownVolume());
  }

  function startBgm() {
    if (playing || !settings.bgm) return;
    // ブランクなしでループさせる曲：専用の部品で鳴らす
    if (ownUrl) {
      playing = true;
      const lp = loopPlayers[ownUrl];
      lp.setVolume(ownVolume());
      lp.play();
      return;
    }
    if (!ensure() || ctx.state !== 'running') return;
    if (bgmStreamUrl) {
      playing = true;
      bgmStream = streamFor(bgmStreamUrl);
      bgmStream.el.currentTime = 0;
      const st = bgmStream;
      // 鳴らせなかったら「鳴っていない」に戻す（次のタップでもう一度鳴らす）
      st.el.play().catch(e => {
        console.warn('BGMを鳴らせませんでした', e);
        if (bgmStream === st && st.el.paused) { playing = false; bgmStream = null; }
      });
      return;
    }
    // 音声ファイルの BGM：最後まで行ったら、すき間なしで頭に戻ってくり返す
    if (bgmBuffer) {
      playing = true;
      bgmSrc = ctx.createBufferSource();
      bgmSrc.buffer = bgmBuffer;
      bgmSrc.loop = true;
      bgmSrc.connect(bgmGain);
      bgmSrc.start(ctx.currentTime + 0.05);
      return;
    }
    if (!song || !song.totalSteps) return;
    playing = true;
    nextStep = 0;
    nextTime = ctx.currentTime + 0.1;
    schedule();
    timer = setInterval(schedule, 50);
  }
  function stopBgm() {
    playing = false;
    clearTimeout(streamGapTimer);
    // 専用の部品で鳴らしている曲も止める
    for (const k in loopPlayers) loopPlayers[k].stop();
    // 少しずつ読み込みながら鳴らす曲は、今の曲だけでなく全部止める（止めそこねた曲が残らないように）
    for (const k in streamEls) { try { streamEls[k].el.pause(); } catch { /* 止まっている */ } }
    bgmStream = null;
    // 音声ファイルの曲は、止めたうえで出口からも切り離す（止めそこねても音が出ないように）
    if (bgmSrc) {
      try { bgmSrc.stop(); } catch { /* 止まっている */ }
      try { bgmSrc.disconnect(); } catch { /* 切り離し済み */ }
      bgmSrc = null;
    }
    if (timer) clearInterval(timer);
    timer = null;
  }

  // ---- カードパックの音の部品 ----
  // fxTone：1音。unison＝左右に少しずらした2音で厚く、blip＝鳴り始めの約25msだけ1オクターブ上（ファミコン風の「ピロッ」）、
  //         vib＝長い音に揺れ、decay＝だんだん小さく消える、att＝鳴り始めのふくらみ（秒）
  function fxTone(wave, freq, t, dur, vol, o = {}) {
    const pans = o.unison ? [-0.45, 0.45] : [o.pan || 0], cents = o.unison ? [-9, 9] : [0];
    pans.forEach((pan, k) => {
      const osc = ctx.createOscillator();
      if (waves[wave]) osc.setPeriodicWave(waves[wave]); else osc.type = wave;
      osc.detune.value = cents[k] + (o.detune || 0);
      if (o.blip) { osc.frequency.setValueAtTime(freq * 2, t); osc.frequency.setValueAtTime(freq, t + 0.025); }
      else osc.frequency.setValueAtTime(freq, t);
      if (o.slideTo) osc.frequency.exponentialRampToValueAtTime(o.slideTo, t + dur);
      if (o.vib) {
        const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 6;
        lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(25, t + 0.35);
        l.connect(lg); lg.connect(osc.detune); l.start(t); l.stop(t + dur + 0.05);
      }
      const g = ctx.createGain(), pv = vol / pans.length * (o.unison ? 1.4 : 1);
      g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(pv, t + (o.att || 0.004));
      if (o.decay) g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      else { g.gain.setValueAtTime(pv, t + dur * 0.7); g.gain.linearRampToValueAtTime(0, t + dur); }
      const pn = ctx.createStereoPanner(); pn.pan.value = pan;
      osc.connect(g); g.connect(pn); pn.connect(fxOut); pn.connect(fxVerb);
      osc.start(t); osc.stop(t + dur + 0.05);
    });
  }
  // fxNoise：ノイズ（フィルターを動かして「シャー」「シュッ」「バン」）。swell＝だんだん大きく
  function fxNoise(t, dur, vol, f0, f1, type = 'bandpass', q = 1, o = {}) {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    if (o.swell) g.gain.exponentialRampToValueAtTime(vol, t + dur);
    else { g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0008, t + dur); }
    const pn = ctx.createStereoPanner(); pn.pan.value = o.pan || 0;
    src.connect(f); f.connect(g); g.connect(pn); pn.connect(fxOut); pn.connect(fxVerb);
    src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.02);
  }
  // ベル（キラーン）：基音に倍音でない高い音を重ねて金属っぽく
  function fxBell(freq, t, vol, pan = 0, len = 0.6) {
    fxTone('sine', freq, t, len, vol, { pan, decay: true });
    fxTone('sine', freq * 2.76, t, len * 0.5, vol * 0.35, { pan, decay: true });
    fxTone('sine', freq * 5.4, t, len * 0.25, vol * 0.15, { pan, decay: true });
  }
  // 低い「ドン」
  function fxKick(t, vol) { fxTone('sine', 160, t, 0.35, vol, { slideTo: 38, decay: true }); }
  // 光るように揺れる高い音（音量を速く揺らす）。音程を f0→f1 に上げながらだんだん大きく
  function fxShimmer(f0, f1, t, dur, vol, pan) {
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + dur);
    const trem = ctx.createGain(); trem.gain.value = 0.5;
    const l = ctx.createOscillator(); l.frequency.setValueAtTime(10, t); l.frequency.linearRampToValueAtTime(22, t + dur);
    const lg = ctx.createGain(); lg.gain.value = 0.5; l.connect(lg); lg.connect(trem.gain);
    const pn = ctx.createStereoPanner(); pn.pan.value = pan;
    o.connect(g); g.connect(trem); trem.connect(pn); pn.connect(fxOut); pn.connect(fxVerb);
    o.start(t); l.start(t); o.stop(t + dur + 0.02); l.stop(t + dur + 0.02);
  }
  // 細かく駆け上がる音（左から右へ流れる。少し遅れて小さく、音程を少しずらしたこだまを反対側に重ねる）
  function fxArp(notes, t, step, vol) {
    notes.forEach((nm, i) => {
      const pan = -0.6 + 1.2 * i / (notes.length - 1);
      fxTone('pulse25', noteFreq(nm), t + i * step, 0.06, vol, { blip: true, pan });
      fxTone('pulse12', noteFreq(nm), t + i * step + 0.06, 0.06, vol * 0.4, { pan: -pan, detune: 10 });
    });
    return t + notes.length * step;
  }

  // ---- 効果音 ----
  const SFX = {
    tap(t)     { tone('pulse25', 1320, t, 0.05, 0.25, sfxGain); },
    descend(t) { tone('pulse12', 880, t, 0.35, 0.18, sfxGain, 330); },
    ascend(t)  { tone('pulse12', 330, t, 0.35, 0.18, sfxGain, 880); },
    win(t) {
      // 華やかなファンファーレ：駆け上がり → 和音で伸ばす → キラキラ
      ['C5', 'F5', 'A5', 'C6', 'F6'].forEach((n, i) => tone('pulse25', noteFreq(n), t + i * 0.06, 0.06, 0.26, sfxGain));
      const h = t + 0.32;
      [['F5', 'pulse25', 0.24], ['A5', 'pulse12', 0.16], ['C6', 'pulse12', 0.14], ['F3', 'triangle', 0.4]]
        .forEach(([n, w, v]) => tone(w, noteFreq(n), h, 0.7, v, sfxGain));
      ['A6', 'C7', 'F7', 'C7', 'A6', 'C7', 'F7'].forEach((n, i) => tone('pulse12', noteFreq(n), h + 0.7 + i * 0.05, 0.05, 0.12, sfxGain));
      [['F5', 'pulse25', 0.24], ['C6', 'pulse12', 0.14], ['F2', 'triangle', 0.4]]
        .forEach(([n, w, v]) => tone(w, noteFreq(n), h + 1.05, 0.5, v, sfxGain));
    },
    // カテゴリーのコンプリート：駆け上がり → 明るい和音 → きらめき
    complete(t) {
      ['C5', 'E5', 'G5', 'C6', 'E6'].forEach((n, i) => tone('pulse25', noteFreq(n), t + i * 0.07, 0.08, 0.22, sfxGain));
      const h = t + 0.38;
      [['C6', 'pulse25', 0.2], ['E6', 'pulse12', 0.14], ['G6', 'pulse12', 0.12], ['C3', 'triangle', 0.4]]
        .forEach(([n, w, v]) => tone(w, noteFreq(n), h, 0.8, v, sfxGain));
      ['G6', 'C7', 'E7', 'G7', 'C8'].forEach((n, i) => tone('pulse12', noteFreq(n), h + 0.25 + i * 0.07, 0.07, 0.08, sfxGain));
    },
    // 全コンプリート：小太鼓の連打 → 3つの和音で盛り上げて → 長く伸ばしてきらめき
    grand(t) {
      for (let i = 0; i < 14; i++) drum('S', t + i * 0.045, 0.08 + i * 0.012, sfxGain);
      const a = t + 0.66;
      // メロディ（上）と和音・ベース
      [['G5', 0, 0.14], ['C6', 0.15, 0.14], ['E6', 0.3, 0.14], ['G6', 0.45, 0.42], ['E6', 0.9, 0.14], ['G6', 1.05, 0.14], ['A6', 1.2, 0.14], ['B6', 1.35, 0.14]]
        .forEach(([n, d, l]) => tone('pulse25', noteFreq(n), a + d, l, 0.22, sfxGain));
      [[0, ['C5', 'E5', 'G5'], 'C3', 0.85], [0.9, ['F5', 'A5', 'C6'], 'F3', 0.45], [1.35, ['G5', 'B5', 'D6'], 'G3', 0.15]]
        .forEach(([d, ch, b, l]) => {
          ch.forEach(n => tone('pulse12', noteFreq(n), a + d, l, 0.09, sfxGain));
          tone('triangle', noteFreq(b), a + d, l, 0.38, sfxGain);
        });
      const e = a + 1.5;
      drum('K', e, 0.5, sfxGain);
      [['C7', 'pulse25', 0.2], ['E6', 'pulse12', 0.12], ['G6', 'pulse12', 0.12], ['C6', 'pulse12', 0.1], ['C3', 'triangle', 0.4], ['C2', 'triangle', 0.3]]
        .forEach(([n, w, v]) => tone(w, noteFreq(n), e, 1.4, v, sfxGain));
      ['C7', 'E7', 'G7', 'C8', 'G7', 'E7', 'G7', 'C8'].forEach((n, i) => tone('pulse12', noteFreq(n), e + 0.3 + i * 0.08, 0.07, 0.07, sfxGain));
    },
    // カードパックを開ける（約1.9秒）：「キュイーーン」と光りながら上がっていく溜め（0.75秒）
    //   → 「ドン」＋シンバルで弾ける → 「ヒュ〜ン」と下がって開放。画面は弾ける瞬間にパックが弾ける（screens.js の PACK_BUILD）
    packOpen(t) {
      const T = 0.75;
      fxTone('pulse25', noteFreq('G3'), t, T, 0.16, { slideTo: noteFreq('G6'), unison: true, att: 0.5 });
      fxTone('triangle', noteFreq('G2'), t, T, 0.25, { slideTo: noteFreq('G4'), att: 0.4 });
      fxShimmer(noteFreq('G5'), noteFreq('G7'), t, T, 0.18, -0.4);
      fxShimmer(noteFreq('D6'), noteFreq('D8'), t, T, 0.14, 0.4);
      fxNoise(t, T, 0.45, 400, 9000, 'bandpass', 1, { swell: true });
      const h = t + T;
      fxKick(h, 1.0);
      fxNoise(h, 0.25, 0.9, 6000, 300, 'lowpass', 0.7);
      fxNoise(h, 1.2, 0.5, 8000, 4000, 'highpass', 0.5, { pan: -0.3 });
      fxNoise(h + 0.01, 1.2, 0.5, 8000, 4000, 'highpass', 0.5, { pan: 0.3 });
      fxTone('pulse25', noteFreq('G6'), h, 0.45, 0.2, { slideTo: noteFreq('G2'), unison: true, decay: true });
      fxNoise(h + 0.05, 0.4, 0.3, 6000, 500, 'bandpass', 1.5);
    },
    // カードが1枚めくれる（3枚とも同じ音）：「シュッ」→「パチッ」→「ピロン、キラーン」
    cardFlip(t) {
      fxNoise(t, 0.12, 0.35, 900, 6000, 'bandpass', 1.5);
      fxNoise(t + 0.1, 0.03, 0.6, 4000, 3000, 'highpass', 0.7);
      fxTone('triangle', noteFreq('E3'), t + 0.1, 0.08, 0.35, { decay: true });
      fxTone('pulse25', noteFreq('B5'), t + 0.1, 0.07, 0.16, { blip: true });
      fxTone('pulse25', noteFreq('E6'), t + 0.15, 0.2, 0.16, { blip: true, decay: true });
      fxBell(noteFreq('E7'), t + 0.15, 0.22, 0.3); fxBell(noteFreq('B7'), t + 0.2, 0.14, -0.3);
    },
    // 3枚めくり終わり（約1.9秒）：短い溜め → 3オクターブを「タラララララランッ」
    //   → 一瞬手前の和音（ソシレファ）から本命の和音（ドミソ）へ「ジャーン」＋ベルのきらきら
    cardsDone(t) {
      for (let i = 0; i < 6; i++) fxNoise(t + i * 0.03, 0.03, 0.12 + i * 0.05, 2500, 1800, 'bandpass', 1.2);
      const up = ['C5', 'D5', 'E5', 'G5', 'A5', 'C6', 'D6', 'E6', 'G6', 'A6', 'C7', 'D7', 'E7', 'G7'];
      const e = fxArp(up, t + 0.18, 0.028, 0.17);
      fxNoise(t + 0.18, e - t - 0.18, 0.3, 500, 8000, 'bandpass', 1, { swell: true });
      ['G5', 'B5', 'D6', 'F6'].forEach(nm => fxTone('pulse25', noteFreq(nm), e, 0.13, 0.09, { unison: true }));
      fxTone('triangle', noteFreq('G2'), e, 0.13, 0.4);
      const j = e + 0.15;
      fxKick(j, 0.8);
      fxNoise(j, 1.4, 0.4, 9000, 4000, 'highpass', 0.5, { pan: -0.3 });
      fxNoise(j + 0.01, 1.4, 0.4, 9000, 4000, 'highpass', 0.5, { pan: 0.3 });
      ['C6', 'E6', 'G6', 'C7'].forEach(nm => fxTone('pulse25', noteFreq(nm), j, 1.3, 0.1, { unison: true, vib: true, decay: true }));
      fxTone('pulse12', noteFreq('E7'), j, 1.3, 0.07, { unison: true, vib: true, decay: true });
      fxTone('triangle', noteFreq('C3'), j, 1.3, 0.4, { decay: true });
      fxTone('triangle', noteFreq('C2'), j, 1.3, 0.3, { decay: true });
      ['C7', 'G6', 'E6', 'C7', 'G6', 'E7', 'C7', 'G7', 'E7', 'C7', 'G6', 'E7'].forEach((nm, i) =>
        fxBell(noteFreq(nm), j + 0.08 + i * 0.07, 0.12, i % 2 ? 0.5 : -0.5, 0.5));
    },
    lose(t) {
      ['G4', 'E4', 'C4'].forEach((n, i) => tone('pulse25', noteFreq(n), t + i * 0.16, i === 2 ? 0.4 : 0.14, 0.25, sfxGain));
    }
  };
  function sfx(name, arg) {
    if (!settings.sfx || !ctx || ctx.state !== 'running' || !SFX[name]) return;
    SFX[name](ctx.currentTime + 0.01, arg);
  }

  // 最初の操作で音を使えるようにする（スマホの決まり）
  function unlock() {
    if (ownUrl && loopPlayers[ownUrl]) loopPlayers[ownUrl].resume();
    if (!ensure()) return;
    if (ctx.state === 'running') { startBgm(); return; }
    // 無音をごく短く鳴らす（iPhone で音を出せる状態にする定番の方法）
    try {
      const b = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = b; src.connect(ctx.destination); src.start(0);
    } catch { /* 無視 */ }
    const r = ctx.resume();
    if (r && r.then) r.then(() => { if (ctx.state === 'running') startBgm(); }).catch(() => { /* 次の操作でやり直す */ });
  }
  // タップの完了時（指を離したとき）・クリック・キー入力で準備する。押した瞬間（pointerdown）では行わない
  for (const ev of ['touchend', 'pointerup', 'click', 'keydown']) {
    window.addEventListener(ev, unlock, { capture: true, passive: true });
  }

  // 録画用：ゲームの音（BGM・効果音・カードパックの音・クールの曲）をまとめて取り出す（MediaStream）
  //   bgmLevel：動画の中の BGM の大きさ（1＝そのまま。マイクの声を入れるときは小さくする）。プレイ中に聞こえる音量は変えない
  function startCapture({ bgmLevel = 1 } = {}) {
    if (!ensure()) return null;
    stopCapture();
    capDest = ctx.createMediaStreamDestination();
    const mix = ctx.createGain(); mix.gain.value = master.gain.value; mix.connect(capDest);   // 全体の音量（master と同じ）
    const bgm = ctx.createGain(); bgm.gain.value = bgmLevel; bgm.connect(mix);
    sfxGain.connect(mix);
    bgmOut.connect(bgm);
    fxEnd.connect(capDest);
    capNodes.push([sfxGain, mix], [bgmOut, bgm], [fxEnd, capDest], [mix], [bgm]);
    // クールの曲は別の音の仕組みで鳴っているので、その音をこちらに引き込む（全体の音量は掛かっているので、BGM の大きさだけ掛ける）
    if (ownUrl && loopPlayers[ownUrl]) {
      const st = loopPlayers[ownUrl].tapStream();
      if (st) {
        const n = ctx.createMediaStreamSource(st);
        const g = ctx.createGain(); g.gain.value = bgmLevel;
        n.connect(g); g.connect(capDest);
        capNodes.push([n], [g]);
      }
    }
    return capDest.stream;
  }
  function stopCapture() {
    if (!capDest) return;
    // [つないだ元, つないだ先]：元から先へのつなぎだけ外す。[部品]：その部品の出口を全部外す
    for (const [a, b] of capNodes) { try { if (b) a.disconnect(b); else a.disconnect(); } catch { /* 切り離し済み */ } }
    capNodes = [];
    capDest = null;
  }

  // バックグラウンドに入るとき：音の仕組みを全部閉じる（読み込み済みの曲のデータは残す）
  function closeAll() {
    stopCapture();
    stopBgm();
    // 少しずつ読み込みながら鳴らす曲の再生部分は、閉じる音の仕組みにつながっているので捨てる（戻ったら作り直す）
    for (const k in streamEls) {
      const el = streamEls[k].el;
      try { el.pause(); el.removeAttribute('src'); el.load(); } catch { /* 無視 */ }
      delete streamEls[k];
    }
    for (const k in loopPlayers) loopPlayers[k].reset();
    if (ctx) {
      try { ctx.close(); } catch { /* 閉じ済み */ }
      ctx = null; master = null; bgmGain = null; sfxGain = null; fxOut = null; fxVerb = null; fxComp = null; fxEnd = null; bgmOut = null; noiseBuf = null;
    }
  }
  // 戻ったとき：新しい音の仕組みを作り、今のテーマの曲を頭から鳴らす（Web 版で音を出せないときは、画面に触れたときに鳴る）
  function restore() {
    if (!ensure()) return;
    bgmGain.gain.value = bgmLevelNow();
    if (ctx.state === 'running') startBgm();
    else ctx.resume().catch(() => { /* 画面に触れたときにやり直す */ });
    if (ownUrl) startBgm();
  }

  function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch { /* 保存できない環境 */ } }

  return {
    settings,
    sfx,
    // BGM を切り替える：.json は楽譜の曲、それ以外（.m4a など）は音声ファイル
    //   一度読み込んだ曲は覚えておく。vol は曲ごとの音量の倍率（曲によって元の大きさが違うのを合わせる）
    //   stream：長い曲は全部を読み込まず、少しずつ読み込みながら鳴らす（最後まで行ったら1秒空けてくり返す）
    //   own：ブランクなしでループさせる曲。専用の部品（loopPlayer.js）で鳴らす
    async useBgm({ url, vol = 1, stream = false, own = false }) {
      bgmWant = url;
      stopBgm();
      // 前の曲はすぐに消す（読み込み中や失敗したときに、前の曲が鳴り出さないように）
      song = null; bgmBuffer = null; bgmStreamUrl = null; ownUrl = null;
      if (own) {
        if (!loopPlayers[url]) loopPlayers[url] = createLoopPlayer(url);
        ownUrl = url;
        songVol = vol;
        startBgm();
        return;
      }
      try {
        if (stream) {
          if (!ensure()) return;
          bgmStreamUrl = url;
          songVol = vol;
          bgmGain.gain.value = bgmLevelNow();
          if (ctx.state === 'running') startBgm();
          return;
        }
        if (!bgmCache[url]) {
          const r = await fetch(url);
          // アプリ版では、中に入っている音声ファイルを読むと、成功しても番号（status）が 0 で返る。エラーの番号（400 以上）のときだけ失敗にする
          if (r.status >= 400) throw new Error('読み込み失敗 ' + r.status);
          if (url.endsWith('.json')) { bgmCache[url] = { song: loadSong(await r.json()) }; }
          else {
            if (!ensure()) return;
            const data = await r.arrayBuffer();
            if (!data.byteLength) throw new Error('読み込み失敗（中身が空） ' + r.status);
            bgmCache[url] = { buffer: await new Promise((ok, ng) => ctx.decodeAudioData(data, ok, ng)) };
          }
        }
        if (bgmWant !== url) return;   // 読み込んでいる間に別の曲に切り替わった
        stopBgm();
        song = bgmCache[url].song || null;
        bgmBuffer = bgmCache[url].buffer || null;
        if (!ensure()) return;
        songVol = vol;
        bgmGain.gain.value = bgmLevelNow();
        if (ctx.state === 'running') startBgm();
      } catch (e) { console.warn('BGMを読み込めませんでした', e); }
    },
    closeAll,
    restore,
    startCapture,
    stopCapture,
    duckBgm,
    setBgm(on) { settings.bgm = on; save(); if (on) { unlock(); } else stopBgm(); },
    setSfx(on) { settings.sfx = on; save(); },
    // 音量（0〜1）
    setBgmVol(v) {
      settings.bgmVol = v; save();
      if (bgmGain) bgmGain.gain.value = bgmLevelNow();
      if (ownUrl && loopPlayers[ownUrl]) loopPlayers[ownUrl].setVolume(ownVolume());
    },
    setSfxVol(v) { settings.sfxVol = v; save(); if (sfxGain) sfxGain.gain.value = SFX_VOLUME * v; }
  };
}
