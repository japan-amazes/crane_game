// =============================================================
// ゲームの画面：マイボックス（景品・アイテム）・アイテム交換所・カードパック・ステージ一覧・広告（仮）・ラウンドを選ぶ画面
// どれも画面全体にかぶせる表示（モーダル）
// =============================================================
import { NAME_MAX, nameWidth, clipName, checkName } from '../game/playerName.js';
import { MISSIONS, findMission } from '../game/missions.js';
import { CATEGORIES, ROUND, ROUNDS, ROUND_SOON, paintPrize, DUP_POINTS } from '../game/prizes.js';
import { ITEMS, PACK_CARDS, CARD_IMG, iconTag } from '../game/items.js';
import { addAdCount } from '../game/adCount.js';   // テスト用：CMを見た回数

// canUseReady()：①を押す前か（プレイ中に使えないアイテムの判定）
// onUseItem(id, arg)：アイテムを使う（ゲーム側で処理）。戻り値 { ok, msg, alert }（alert は小さな画面で出すお知らせ）
// sfx(name, arg)：効果音を鳴らす
export function createScreens({ progress, onPickStage, onPickRound, canUseReady, onUseItem, sfx = () => {} }) {
  const root = document.getElementById('modal');

  function open(html) {
    root.innerHTML = `<div class="m-card">${html}</div>`;
    root.hidden = false;
    root.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', close));
  }
  function close() { root.hidden = true; root.innerHTML = ''; }
  // 今の画面の上に小さなお知らせを重ねる（OK で閉じて、元の画面に戻る）
  function showAlert(text) {
    const el = document.createElement('div');
    el.className = 'm-alert';
    // 長い文は句読点の位置で改行する（1文字だけ次の行に落ちないように）
    const parts = text.match(/[^、。！？]+[、。！？]?/g) || [text];
    el.innerHTML = `<div class="m-alert-box"><p>${parts.map(t => `<span>${t}</span>`).join('')}</p><button class="big" data-ok>OK</button></div>`;
    root.appendChild(el);
    el.querySelector('[data-ok]').addEventListener('click', () => el.remove());
  }
  const escapeHtml = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // お知らせ：文と [OK] だけの画面。OK で閉じて onOk を呼ぶ
  function showNotice(text, onOk) {
    open(`<div class="nt-text">${text}</div><button class="big nt-ok" data-ok>OK</button>`);
    root.querySelector('[data-ok]').addEventListener('click', () => { close(); if (onOk) onOk(); });
  }
  // ---- ミッション ----
  // 一覧：受け取り済み＝緑のチェック＋「達成」／達成・未受け取り＝金色に光る丸＋「受け取る」／まだ＝空の丸＋「未達成」
  //   onClaim(id)：受け取ったとき（main がクレジットの表示などを更新する）
  function showMissions(onClaim) {
    const row = (m, i) => {
      const s = progress.missionState(m.id);
      const cls = s === 'claimed' ? 'done' : s === 'done' ? 'ready' : 'todo';
      const act = s === 'claimed' ? '<span class="ms-tag">達成</span>'
        : s === 'done' ? `<button class="big" data-claim="${m.id}">受け取る</button>` : '<span class="ms-tag todo">未達成</span>';
      return `<div class="ms-row ${cls}${i === MISSIONS.length - 1 ? ' last' : ''}"><span class="ms-chk">${s === 'claimed' ? '✓' : ''}</span>
        <div class="ms-txt">${m.text}<small>報酬：${m.reward}クレジット</small></div><div class="ms-act">${act}</div></div>`;
    };
    const un = progress.missionsUnclaimed;
    open(`
      <div class="m-head"><b>ミッション</b><button class="m-x" data-close>×</button></div>
      <div class="ms-sum">達成 ${progress.missionsCleared} / ${MISSIONS.length}${un ? `　（受け取っていない報酬 ${un}）` : ''}</div>
      <div class="ms-list">${MISSIONS.map(row).join('')}</div>`);
    root.querySelectorAll('[data-claim]').forEach(b => b.addEventListener('click', () => {
      const scroll = root.querySelector('.m-card').scrollTop;
      progress.claimMission(b.dataset.claim);
      sfx('buy');
      if (onClaim) onClaim(b.dataset.claim);
      if (progress.missionsFinished) { close(); return; }
      showMissions(onClaim);
      root.querySelector('.m-card').scrollTop = scroll;
    }));
  }
  // 達成したときの画面：「受け取る」でその場で受け取り、「あとで」で閉じる（一覧から受け取れる）
  function showMissionClear(id, onClaim, onClose) {
    const m = findMission(id);
    open(`
      <div class="ms-modal-t">ミッション達成！</div>
      <div class="ms-modal-n">${m.text}</div>
      <div class="ms-modal-r">報酬 <b>${m.reward}</b> クレジット</div>
      <div class="m-confirm"><button class="big" data-later>あとで</button><button class="big" data-ok>受け取る</button></div>`);
    root.querySelector('[data-later]').addEventListener('click', () => { close(); if (onClose) onClose(); });
    root.querySelector('[data-ok]').addEventListener('click', () => {
      progress.claimMission(id);
      sfx('buy');
      close();
      if (onClaim) onClaim(id);
      if (onClose) onClose();
    });
  }
  // ユーザー名の入力
  //   入力欄が空のときは、今の名前（初回は付与した HookKing〜）を薄い灰色で表示。打てばそのまま上書きできる
  //   空のまま「決定」／「あとで」：灰色の名前のまま。長さは半角15文字まで（全角は2文字分）。禁止語は決定できない
  //   first：初回（「あとで」を出す）。onDone(name|null)：決めた名前（変えないときは null）
  function showNameInput({ placeholder, first, onDone }) {
    open(`
      <div class="m-head"><b>${first ? 'ユーザー名を決めよう' : 'ユーザー名'}</b></div>
      <div class="nm-box">
        <input class="nm-input" type="text" maxlength="${NAME_MAX}" placeholder="${placeholder}" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="done">
        <div class="nm-count"><span>0</span>/${NAME_MAX}</div>
      </div>
      <div class="nm-note">※名前は後から設定で変更出来ます</div>
      <div class="nm-err"></div>
      <div class="m-confirm"><button class="big" data-later>${first ? 'あとで' : 'キャンセル'}</button><button class="big" data-ok>決定</button></div>`);
    const input = root.querySelector('.nm-input'), cnt = root.querySelector('.nm-count span'), err = root.querySelector('.nm-err');
    let composing = false;
    const fit = () => {   // 長さを超えた分を切り落とす（日本語の変換中は待つ）
      if (composing) return;
      const c = clipName(input.value);
      if (c !== input.value) input.value = c;
      cnt.textContent = nameWidth(input.value);
      err.textContent = '';
    };
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => { composing = false; fit(); });
    input.addEventListener('input', fit);
    const ok = () => {
      if (!input.value.trim()) { close(); onDone(null); return; }   // 空のまま：灰色の名前のまま
      const r = checkName(input.value);
      if (!r.ok) { err.textContent = r.msg; return; }
      close(); onDone(r.name);
    };
    root.querySelector('[data-ok]').addEventListener('click', ok);
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !composing) ok(); });
    root.querySelector('[data-later]').addEventListener('click', () => { close(); onDone(null); });   // あとで／キャンセル：名前は変えない
  }
  // 確認：今の画面の上に [キャンセル][OK] を重ねる（誤操作の対策）。OK なら onOk を呼ぶ。lines は1行ずつ
  function showConfirm(lines, onOk) {
    const el = document.createElement('div');
    el.className = 'm-alert';
    el.innerHTML = `<div class="m-alert-box"><p>${lines.map(t => `<span>${t}</span>`).join('<br>')}</p>
      <div class="m-confirm"><button class="big" data-cancel>キャンセル</button><button class="big" data-ok>OK</button></div></div>`;
    root.appendChild(el);
    el.querySelector('[data-cancel]').addEventListener('click', () => el.remove());
    el.querySelector('[data-ok]').addEventListener('click', () => { el.remove(); onOk(); });
  }

  function stars(n, max = n) {
    return '<span class="stars">' + '★'.repeat(n) + '<span class="off">' + '★'.repeat(Math.max(0, max - n)) + '</span></span>';
  }

  // 景品の絵を canvas で作る
  function prizeCanvas(item, size) {
    const c = document.createElement('canvas');
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = c.height = Math.round(size * dpr);
    c.style.width = c.style.height = size + 'px';
    paintPrize(c.getContext('2d'), item, size * dpr);
    return c;
  }

  // 残り時間の表示（時:分）
  function hm(ms) {
    const m = Math.ceil(ms / 60000);
    return `${Math.floor(m / 60)}時間${String(m % 60).padStart(2, '0')}分`;
  }

  // ---- マイボックス ----
  // 上のタブで「景品」と「アイテム」を切り替える
  let boxMode = 'prize';
  let boxTab = 0;
  let boxTabsScroll = 0;
  let boxView = 0;   // マイボックスで見ているラウンド（開くたびに今のラウンド）   // カテゴリーのタブの横のスクロール位置（タブを押して作り直しても保つ）
  function showBox() {
    if (boxMode === 'item') { showItems(); return; }
    const cats = ROUNDS[boxView] || CATEGORIES;
    const count = id => progress.countIn(boxView, id);
    if (boxTab >= cats.length) boxTab = 0;
    const cat = cats[boxTab];
    const have = cat.items.filter(it => count(it.id) > 0).length;
    const done = have === cat.items.length;
    open(`
      ${boxHead()}
      <div class="m-tabs">${cats.map((c, i) => {
        const h = c.items.filter(it => count(it.id) > 0).length;
        return `<button data-tab="${i}" class="${i === boxTab ? 'on' : ''}" style="--cat:${c.color}">${c.name}<small>${h}/9</small></button>`;
      }).join('')}</div>
      <div class="m-cat" style="--cat:${cat.color}">
        <div class="m-cat-title">${cat.name}　${have}/9 ${done ? '<span class="m-done">コンプリート！</span>' : ''}</div>
        <div class="m-bar"><i style="width:${have / 9 * 100}%"></i></div>
        <div class="m-grid">${cat.items.map(it => {
          const n = count(it.id);   // 未獲得（0）は画像を出さず、名前も「？？？」で伏せる
          return `<div class="m-cell ${n ? 'got' : ''}" data-item="${it.id}">
            <div class="m-star">${stars(it.rarity)}</div>
            <div class="m-pic"></div>
            <div class="m-name">${n ? it.name : '？？？'}</div>
            ${n > 1 ? `<div class="m-num">×${n}</div>` : ''}
          </div>`;
        }).join('')}</div>
        <div class="m-note">同じ景品をまた取ると、★の数だけポイントが貯まります（★1＝${DUP_POINTS[1]}pt … ★5＝${DUP_POINTS[5]}pt）。カテゴリーをコンプリートするとカードパックが1つもらえます</div>
      </div>`);
    bindBoxMode();
    // タブを押して作り直しても、タブの横のスクロール位置をそのままにする（押した瞬間に左端へ戻らないように）
    const tabs = root.querySelector('.m-tabs');
    if (tabs) tabs.scrollLeft = boxTabsScroll;
    root.querySelectorAll('[data-tab]').forEach(b => b.addEventListener('click', () => {
      boxTabsScroll = tabs ? tabs.scrollLeft : 0;
      boxTab = Number(b.dataset.tab); showBox();
    }));
    root.querySelectorAll('.m-cell').forEach(cell => {
      const it = cat.items.find(x => x.id === cell.dataset.item);
      if (count(it.id) > 0) cell.querySelector('.m-pic').appendChild(prizeCanvas(it, 64));
    });
  }

  function boxHead() {
    return `
      <div class="m-head">
        <b>マイボックス</b>
        <button class="m-x" data-close>×</button>
      </div>
      <div class="m-head2">
        ${boxMode === 'prize' ? `<div class="m-rtabs">${ROUNDS.map((_, r) =>
          `<button data-view="${r}" class="${r === boxView ? 'on' : ''}" ${progress.canPlayRound(r) ? '' : 'disabled'}>ラウンド${r + 1}</button>`).join('')}</div>` : ''}
        <span class="m-pt">ポイント <b>${progress.points}</b>pt</span>
      </div>
      <div class="m-mode">
        <button data-mode="prize" class="${boxMode === 'prize' ? 'on' : ''}">景品</button>
        <button data-mode="item" class="${boxMode === 'item' ? 'on' : ''}">アイテム${progress.packs ? `<i>${progress.packs}</i>` : ''}</button>
      </div>`;
  }
  function bindBoxMode() {
    root.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => { boxMode = b.dataset.mode; showBox(); }));
    // ラウンドのボタン：そのラウンドで集めた景品を見る（遊んでいるラウンドは変わらない）
    root.querySelectorAll('[data-view]').forEach(b => b.addEventListener('click', () => {
      boxView = Number(b.dataset.view); boxTab = 0; boxTabsScroll = 0; showBox();
    }));
  }

  // ---- マイボックス：アイテム ----
  function showItems(msg = '') {
    const ready = canUseReady();
    const effects = [];
    if (progress.retryArmed) effects.push(`${iconTag(ITEMS.find(x => x.id === 'retry'), 'it-s')} リトライ券：使用中（次にはずれたらクレジットが戻ります）`);
    for (const it of ITEMS.filter(x => x.boost)) {
      const r = progress.boostRemain(it.id);
      if (r > 0) effects.push(`${iconTag(it, 'it-s')} ${it.name}：あと${hm(r)}`);
    }
    open(`
      ${boxHead()}
      ${msg ? `<div class="m-msg">${msg}</div>` : ''}
      <div class="m-pack">
        <img class="m-pack-pic" src="${CARD_IMG.pack}" alt="">
        <div class="m-pack-txt">カードパック <b>×${progress.packs}</b><small>${PACK_CARDS}枚入り。カテゴリーをコンプリートするともらえます</small></div>
        <button class="big" data-open ${progress.packs ? '' : 'disabled'}>開ける</button>
      </div>
      ${effects.length ? `<div class="m-effects">${effects.map(e => `<div>${e}</div>`).join('')}</div>` : ''}
      <div class="m-items">${ITEMS.map(it => {
        const n = progress.itemCount(it.id);
        const lock = it.when === 'ready' && !ready;
        return `<div class="m-item ${n ? '' : 'none'}">
          <div class="m-item-ic">${iconTag(it)}</div>
          <div class="m-item-txt"><b>${it.name}</b> <span>×${n}</span><small>${it.desc}</small></div>
          <button data-use="${it.id}" ${n && !lock ? '' : 'disabled'}>使う</button>
        </div>`;
      }).join('')}</div>
      <div class="m-note">${ready ? '' : '※ 景品やステージが変わるアイテムは、プレイ中は使えません。'}アイテムは「交換所」でポイントと交換できます</div>`);
    bindBoxMode();
    const btnOpen = root.querySelector('[data-open]');
    if (btnOpen) btnOpen.addEventListener('click', () => { const cards = progress.openPack(); if (cards) showPackOpen(cards); });
    root.querySelectorAll('[data-use]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.use;
      if (id === 'catPick') { showCatPick(); return; }
      showConfirm([ITEMS.find(x => x.id === id).name, '使用しますか？'], () => {
        const r = onUseItem(id);
        if (r && r.close) { close(); return; }
        showItems(r ? r.msg : '');
        if (r && r.alert) showAlert(r.alert);
      });
    }));
  }

  // カテゴリー指定券：カテゴリーを選ぶ
  function showCatPick() {
    open(`
      <div class="m-head"><b>カテゴリーを選ぶ</b><button class="m-x" data-back>×</button></div>
      <div class="m-sum">今の景品を、選んだカテゴリーの景品に変えます（★の数は今のステージのまま）</div>
      <div class="m-cats">${CATEGORIES.map(c => `<button data-cat="${c.id}" style="--cat:${c.color}">${c.name}</button>`).join('')}</div>`);
    root.querySelector('[data-back]').addEventListener('click', () => showItems());
    root.querySelectorAll('[data-cat]').forEach(b => b.addEventListener('click', () => {
      showConfirm([`${b.textContent}に変えますか？`], () => {
        const r = onUseItem('catPick', b.dataset.cat);
        if (r && r.close) { close(); return; }
        showItems(r ? r.msg : '');
      });
    }));
  }

  // ---- カードパックを開ける ----
  // パックをタップ → 裏向きのカードが3枚 → 左から1枚ずつ自動でめくれる
  function showPackOpen(cards) {
    open(`
      <div class="m-head"><b>カードパック</b></div>
      <div class="pk-stage">
        <button class="pk-pack" data-pack><img src="${CARD_IMG.pack}" alt=""><small>タップして開ける</small></button>
        <div class="pk-cards" hidden>${cards.map((c, i) => `
          <button class="pk-card" data-card="${i}">
            <span class="pk-back"></span>
            <span class="pk-front">${iconTag(c, 'pk-ic')}<b>${(c.card || [c.name]).join('<br>')}</b></span>
          </button>`).join('')}</div>
      </div>
      <div class="m-sum pk-msg">パックをタップしてください</div>
      <button class="big pk-ok" data-ok hidden>OK</button>`);
    const pack = root.querySelector('[data-pack]'), list = root.querySelector('.pk-cards');
    const msg = root.querySelector('.pk-msg'), ok = root.querySelector('[data-ok]');
    const FLIP_GAP = 600;   // めくれる間隔（ミリ秒）
    const PACK_BUILD = 750; // 開封の音の溜め（ミリ秒）。このあいだパックは揺れたまま待ち、弾ける音と同時に弾ける
    let started = false;
    pack.addEventListener('click', () => {
      if (started) return;
      started = true;
      sfx('packOpen');
      setTimeout(() => pack.classList.add('open'), PACK_BUILD);
      setTimeout(() => {
        pack.hidden = true; list.hidden = false; msg.textContent = '';
        root.querySelectorAll('[data-card]').forEach((b, i) => setTimeout(() => {
          b.classList.add('flip');
          sfx('cardFlip', i);
          if (i === cards.length - 1) setTimeout(() => { msg.textContent = 'アイテムに入りました'; ok.hidden = false; sfx('cardsDone'); }, 450);
        }, FLIP_GAP * (i + 1)));
      }, PACK_BUILD + 350);
    });
    ok.addEventListener('click', () => { boxMode = 'item'; showItems(); });
  }

  // ---- アイテム交換所 ----
  function showShop(msg = '') {
    open(`
      <div class="m-head">
        <b>アイテム交換所</b>
        <span class="m-pt">ポイント <b>${progress.points}</b>pt</span>
        <button class="m-x" data-close>×</button>
      </div>
      ${msg ? `<div class="m-msg">${msg}</div>` : ''}
      <div class="m-items">${[...ITEMS].sort((x, y) => x.price - y.price).map(it => `
        <div class="m-item">
          <div class="m-item-ic">${iconTag(it)}</div>
          <div class="m-item-txt"><b>${it.name}</b> <span>所持 ×${progress.itemCount(it.id)}</span><small>${it.desc}</small></div>
          <button data-buy="${it.id}" ${progress.points >= it.price ? '' : 'disabled'}>${it.price}pt</button>
        </div>`).join('')}</div>
      <div class="m-note">交換したアイテムは、マイボックスの「アイテム」から使えます。ポイントは、同じ景品をまた取ると貯まります</div>`);
    root.querySelectorAll('[data-buy]').forEach(b => b.addEventListener('click', () => {
      const it = ITEMS.find(x => x.id === b.dataset.buy);
      showConfirm([`${it.name}（${it.price}pt）`, '交換しますか？'], () =>
        showShop(progress.buyItem(it.id) ? `${it.name}と交換しました` : 'ポイントが足りません'));
    }));
  }

  // ---- ステージ一覧 ----
  // 先頭（いちばん先まで進んだステージ）と、スキップして未クリアのステージを並べる
  // ステージを選ぶと CM が流れて、見終わったらそのステージに移る。今いるステージは押せない（グレー）
  function showStages() {
    const un = progress.unclearedBefore();
    const list = un.slice(-300).reverse();   // 多すぎるときは新しい方から300個
    open(`
      <div class="m-head"><b>ステージ</b><button class="m-x" data-close>×</button></div>
      <div class="m-sum">CM視聴でスキップしたステージを再挑戦出来ます</div>
      <div class="m-rsel"><span>ラウンド選択</span>${ROUNDS.map((_, r) =>
        `<button data-pick-round="${r}" class="${r === progress.round ? 'on' : ''}" ${progress.canPlayRound(r) ? '' : 'disabled'}>${r + 1}</button>`).join('')}</div>
      <div class="m-sum">クリア ${progress.clearedCount()} ／ いちばん先 STAGE ${progress.frontier + 1}</div>
      <button class="big m-front" data-stage="${progress.frontier}" ${progress.frontier === progress.stage ? 'disabled' : ''}>いちばん先（STAGE ${progress.frontier + 1}）へ</button>
      <div class="m-sub">未クリアのステージ（${un.length}）${un.length > list.length ? `　新しい方から${list.length}個を表示` : ''}</div>
      <div class="m-stages">${list.length ? list.map(i => `<button data-stage="${i}" class="${i === progress.stage ? 'on' : ''}" ${i === progress.stage ? 'disabled' : ''}>STAGE ${i + 1}</button>`).join('') : '<div class="m-empty">ありません</div>'}</div>`);
    root.querySelectorAll('[data-stage]').forEach(b => b.addEventListener('click', () => {
      const i = Number(b.dataset.stage);
      if (i === progress.stage) return;   // 今いるステージ（押せない）
      showAdThen(() => onPickStage(i), 'move');
    }));
    // ラウンドを切り替える：そのラウンドの、前に遊んでいたステージから続ける。画面はそのラウンドのステージに作り直す
    root.querySelectorAll('[data-pick-round]').forEach(b => b.addEventListener('click', () => {
      const r = Number(b.dataset.pickRound);
      if (r === progress.round) return;
      if (onPickRound) onPickRound(r);
      showStages();
    }));
  }

  // ---- 広告（仮）----
  // 本物の広告は、アプリにする段階で差し替える。今は試技中なので待ち時間なし（AD_SECONDS を3にすると3秒の仮画面）
  const AD_SECONDS = 0;
  const AD_CREDITS = 10;   // 広告1回で増えるクレジット（回数の制限なし）
  function showAd(onDone) {
    let t = AD_SECONDS;
    open(`
      <div class="m-head"><b>広告（仮）</b></div>
      <div class="m-ad">ここに広告が表示されます<div class="m-ad-t">${t}</div></div>`);
    const tEl = root.querySelector('.m-ad-t');
    const finish = () => {
      const added = progress.addCredit(AD_CREDITS);   // 上限（10、回復上限アップ中は15）まで
      addAdCount('credit');
      root.querySelector('.m-ad').innerHTML = `<b>＋${added} クレジット</b><button class="big" data-close>OK</button>`;
      root.querySelector('[data-close]').addEventListener('click', () => { close(); if (onDone) onDone(); });
    };
    if (t <= 0) { finish(); return; }
    const timer = setInterval(() => {
      t--;
      if (t > 0) { tEl.textContent = t; return; }
      clearInterval(timer);
      finish();
    }, 1000);
  }

  // CMを見てから何かをする（ステージの移動など。クレジットは増えない）。見終わったら onDone
  //   kind：CM回数の種類（'skip'＝次のステージへ / 'move'＝ステージ画面から移る）
  function showAdThen(onDone, kind) {
    let t = AD_SECONDS;
    open(`
      <div class="m-head"><b>広告（仮）</b></div>
      <div class="m-ad">ここに広告が表示されます<div class="m-ad-t">${t}</div></div>`);
    const tEl = root.querySelector('.m-ad-t');
    const finish = () => { addAdCount(kind); close(); onDone(); };
    if (t <= 0) { finish(); return; }
    const timer = setInterval(() => {
      t--;
      if (t > 0) { tEl.textContent = t; return; }
      clearInterval(timer);
      finish();
    }, 1000);
  }

  // クレジットが0のとき
  function showNoCredit(onDone) {
    open(`
      <div class="m-head"><b>クレジットがありません</b><button class="m-x" data-close>×</button></div>
      <div class="m-sum">6分ごとに1クレジット回復します（${progress.regenMax}まで）。広告を見ると${progress.regenMax}クレジットまで追加できます</div>
      <button class="big" data-ad>広告を見て ＋${Math.min(AD_CREDITS, progress.regenMax)} クレジット</button>`);
    root.querySelector('[data-ad]').addEventListener('click', () => showAd(onDone));
  }

  // ---- 次のラウンドを選ぶ（全コンプリートのあと。選ぶまで閉じられない）----
  // onPick(i)：選んだラウンド（0始まり）
  function showRoundPick(onPick) {
    const list = [];
    for (let i = 0; i < Math.max(ROUNDS.length, ROUND_SOON); i++) list.push(i);
    open(`
      <div class="m-head"><b>次のラウンドの景品を選んで下さい</b></div>
      <div class="m-rounds">${list.map(i => i < ROUNDS.length
        ? `<button class="big" data-round="${i}">ラウンド${i + 1}</button>`
        : `<button disabled>ラウンド${i + 1}（準備中）</button>`).join('')}</div>
      <div class="m-note">マイボックスの景品は、選んだラウンド用に入れ替わります（ポイント・アイテムはそのまま）</div>`);
    root.querySelectorAll('[data-round]').forEach(b => b.addEventListener('click', () => {
      close();
      onPick(Number(b.dataset.round));
    }));
  }

  // ---- 設定画面 ----
  // st：今の設定 { theme, camDistance, bgm, sfx, bgmVol, sfxVol }
  // on：変えたときに呼ぶ { theme(t), camDistance(v), bgm(on), sfx(on), bgmVol(v), sfxVol(v) }
  function showSettings(st, on) {
    const seg = (key, attr, list) => `<div class="set-seg">${list.map(([v, label]) =>
      `<button data-${attr}="${v}" class="${String(st[key]) === String(v) ? 'on' : ''}">${label}</button>`).join('')}</div>`;
    const snd = (key, label) => `<div class="set-snd">
        <button data-snd="${key}" class="${st[key] ? 'on' : ''}">${label} ${st[key] ? 'オン' : 'オフ'}</button>
        <input type="range" min="0" max="100" step="5" value="${Math.round(st[key + 'Vol'] * 100)}" data-vol="${key}">
      </div>`;
    open(`
      <div class="m-head"><b>⚙ 設定</b><button class="m-x" data-close>×</button></div>
      <div class="set-sec"><b>ユーザー名</b><div class="set-name"><span>${escapeHtml(progress.name)}</span><button data-name>変更</button></div></div>
      <div class="set-sec"><b>見た目のテーマ</b>${seg('theme', 'theme', [['royal', 'ロイヤル'], ['cute', 'キュート'], ['cool', 'クール']])}</div>
      <div class="set-sec"><b>カメラの距離（ノーマル）</b>${seg('camDistance', 'dist', [[0, '全体'], [1, '中'], [2, '近い']])}</div>
      <div class="set-sec"><b>影の揺れ設定</b><div class="set-desc">リングの影の動きを変えられます<br>揺れる：リングに合わせて影も揺れる<br>固定：本体の中心の位置に影があり揺れません<br>狙いやすさは固定、リアルさは揺れる</div>${seg('shadow', 'shadow', [['ring', '揺れる'], ['arm', '固定'], ['off', '非表示']])}</div>
      <div class="set-sec"><b>ステータス表示</b>${seg('statusShow', 'stat', [[true, 'ON'], [false, 'OFF']])}</div>
      <div class="set-sec"><b>BGM</b>${snd('bgm', '♪ BGM')}</div>
      <div class="set-sec"><b>効果音</b>${snd('sfx', '効果音')}</div>
      ${st.canRec ? `<div class="set-sec"><b>プレイの録画</b>${seg('rec', 'rec', [[true, 'あり'], [false, 'なし']])}</div>
      <div class="set-sec set-recmic${st.rec ? '' : ' off'}"><b>マイクの音（録画するとき）</b>${seg('recMic', 'recmic', [[true, 'あり'], [false, 'なし']])}</div>` : ''}
      <div class="set-ver">版 ${window.__appVersion || ''}</div>`);
    // 録画・マイクの音（あり／なし）は、iPhone アプリ版だけ出す（st.canRec）
    for (const [key, attr] of [['theme', 'theme'], ['camDistance', 'dist'], ['shadow', 'shadow'], ['statusShow', 'stat'], ['rec', 'rec'], ['recMic', 'recmic']]) {
      const btns = root.querySelectorAll(`[data-${attr}]`);
      btns.forEach(b => b.addEventListener('click', () => {
        st[key] = key === 'camDistance' ? Number(b.dataset[attr]) : ['statusShow', 'rec', 'recMic'].includes(key) ? b.dataset[attr] === 'true' : b.dataset[attr];
        on[key](st[key]);
        btns.forEach(x => x.classList.toggle('on', x === b));
        if (key === 'rec') root.querySelector('.set-recmic').classList.toggle('off', !st.rec);   // 録画「なし」ならマイクは選べない
      }));
    }
    root.querySelector('[data-name]').addEventListener('click', () => showNameInput({
      placeholder: escapeHtml(progress.name), first: false,
      onDone: n => { if (n) progress.setName(n); showSettings(st, on); }
    }));
    root.querySelectorAll('[data-snd]').forEach(b => b.addEventListener('click', () => {
      const key = b.dataset.snd;
      st[key] = !st[key];
      on[key](st[key]);
      b.classList.toggle('on', st[key]);
      b.textContent = `${key === 'bgm' ? '♪ BGM' : '効果音'} ${st[key] ? 'オン' : 'オフ'}`;
    }));
    root.querySelectorAll('[data-vol]').forEach(r => r.addEventListener('input', () => {
      const key = r.dataset.vol;
      on[key + 'Vol'](Number(r.value) / 100);
    }));
  }

  return { showBox: () => { boxView = progress.round; showBox(); }, showAlert, showShop, showNameInput, showMissions, showMissionClear, showNotice, showStages, showAd, showAdThen, showNoCredit, showRoundPick, showSettings, close, prizeCanvas, get isOpen() { return !root.hidden; } };
}
