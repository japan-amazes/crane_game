// 初心者ミッション（全10個）
//   達成したら「受け取る」で報酬のクレジットがもらえる（ミッションの報酬だけは、クレジットの上限を超えて増える）
//   10番目「全てのミッションをクリアする」は、1〜9の報酬を全部受け取ったら達成
//   10番目の報酬を受け取ったら、ミッションのボタンは消える
export const MISSIONS = [
  { id: 'firstWin', text: '初めて景品を獲得する', reward: 5 },
  { id: 'stage3', text: 'ステージ3まで進む', reward: 5 },
  { id: 'camPlay', text: '正面ズーム・斜めズームのどちらかに切り替えて、1回プレイする', reward: 5 },
  { id: 'cutePlay', text: 'キュートモードで1回プレイする', reward: 5 },
  { id: 'coolPlay', text: 'クールモードで1回プレイする', reward: 5 },
  { id: 'dupPoints', text: '重複景品を取ってポイントを獲得する', reward: 5 },
  { id: 'exchange', text: '交換所でアイテムを交換する', reward: 5 },
  { id: 'useItem', text: '何か1つアイテムを使用する', reward: 5 },
  { id: 'catComplete', text: '1つのカテゴリーをコンプリートする', reward: 5 },
  { id: 'all', text: '全てのミッションをクリアする', reward: 20 }
];
export const findMission = id => MISSIONS.find(m => m.id === id);
