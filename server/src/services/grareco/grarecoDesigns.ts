
import type { LayoutType } from './grarecoLayout.js';

export interface GrarecoDesign {
  id: string;
  layout: string;
  min?: number;
  max?: number;
}

const NO_NUMBER = '番号は付けない。';

export const GRARECO_DESIGNS: Record<LayoutType, readonly [GrarecoDesign, ...GrarecoDesign[]]> = {
  flow: [
    { id: 'flow-road', layout: '左から右へ進む 1 本の大きな道にし、かたまりを道沿いの場面として順に置いて太い矢印でつなぐ。5 つ以上なら S 字に折り返す。' },
    { id: 'flow-river', layout: '画面の中央を、左の端から右の端まで大きく波打って流れる 1 本の川にし、かたまりを左から順に、川の上側・下側の岸へ交互に大きく置く。川の水の上には、流れの向きの矢印だけを描き、文字や番号は書かない。岸の空いたところは場面の絵を大きくして埋める。' },
    { id: 'flow-rail', layout: '左から右へ走る 1 本の太い線路にし、かたまりを大きな駅として左から順に、線路の上側・下側へ交互に置く。電車を 1 両だけ、線路の上に右向きに描く。進む向きの矢印は線路の上だけに描き、枝分かれさせない。線路そのものを説明する言葉は書かない。' },
    { id: 'flow-stairs', max: 5, layout: '左下から右上へ上がる大きな階段にし、1 段に 1 つずつかたまりを順に置く。段の高さをはっきり変え、段から段へ太い矢印でつなぐ。階段の上下の空いたところも場面の絵で埋める。' },
    { id: 'flow-scroll', max: 5, layout: '横長の絵巻物を画面いっぱいに広げ、左から右へ場面が変わっていく 1 枚の続き絵にする。場面の境目は雲や地形で区切り、四角い枠では区切らない。場面から場面へ太い矢印を描く。' },
  ],
  causal: [
    { id: 'causal-arrow', layout: `原因を左、結果を右に置き、太い矢印でつなぐ。矢印の向きだけで因果が追えるようにする。${NO_NUMBER}` },
    { id: 'causal-domino', max: 5, layout: `大きなドミノの板が左から右へ倒れていく絵にし、原因を左の板、結果を右の板にする。板の上か、すぐそばにかたまりの場面を大きく描き、倒れる向きに太い矢印を添える。${NO_NUMBER}` },
    { id: 'causal-water', max: 5, layout: `左がいちばん高く、右へ行くほど低くなる段々の池を、画面の幅と高さいっぱいに描く。原因を左の高い池、結果を右の低い池にし、水は必ず左の池から右隣の低い池へ落ちる。どの池も画面の高さの半分より大きくし、池の中にかたまりの場面を描く。落ちる水のそばに、左から右下への太い矢印を描く。${NO_NUMBER}` },
  ],
  tree: [
    { id: 'tree-chart', layout: `題のすぐ下の中央に全体の名前を帯で置き、そこから下へ、太い線を直角に分けて各かたまりへつなぐ組織図の形にする。かたまりは色の違う大きな区画にする。植物の木は描かない。${NO_NUMBER}` },
    { id: 'tree-side', layout: `画面の左端に全体の名前を縦長の大きな丸で置き、そこから右へ、太い線を扇のように開いて各かたまりへつなぐ。かたまりは右側に、横長の帯として上から下へ積む。植物の木は描かない。${NO_NUMBER}` },
    { id: 'tree-islands', layout: `上から見下ろした海の地図にし、かたまりを形も大きさも違う大きな島にする。全体の名前は中央の船の帆か、海の真ん中の旗に書き、各島へ点線の航路でつなぐ。中身は島の上に場面として描く。植物の木を中心に置かない。${NO_NUMBER}` },
    { id: 'tree-house', max: 6, layout: `大きな建物を縦に切って中が見える断面図にし、かたまりを広さの違う部屋にする。全体の名前は屋根に書く。中身は部屋の中の場面として描き、部屋ごとに壁の色を変える。植物の木は描かない。${NO_NUMBER}` },
    { id: 'tree-tent', max: 5, layout: `正面から見た大きな屋台を、画面の幅いっぱいに隙間なく並べ、かたまりを色の違う屋台にする。屋台は、上に細い縞の屋根、下はすべて中身を描く広い面にし、中身の絵と文字を大きく描く。全体の名前は、題の下の小さな横断幕に書く。背景は無地のクリーム色にし、中身に無い通行人・客・店・商品・旗は描かない。植物の木を中心に置かない。${NO_NUMBER}` },
  ],
  mindmap: [
    { id: 'mindmap-radial', layout: `中央に中心の話題を大きな絵で置き、太い曲線を四方へ伸ばす。線ごとに色を変え、線の先に絵を置く。植物の木は描かない。${NO_NUMBER}` },
    { id: 'mindmap-rail', layout: `中央に中心の話題を大きな駅として置き、色の違う太い路線を四方へ伸ばす。路線の先の大きな駅前の場面として、かたまりを描く。${NO_NUMBER}` },
    { id: 'mindmap-planets', layout: `中央に中心の話題を大きな太陽として置き、かたまりを周りの大きさも色も違う大きな惑星にして、中心と太い線でつなぐ。背景は明るいクリーム色のままにし、暗い夜空にしない。${NO_NUMBER}` },
  ],
  compare: [
    { id: 'compare-columns', layout: `大きなかたまりを、画面の上から大きな縦の列（2 つなら左右半分ずつ）にし、列ごとに背景の色をはっきり変える。同じ観点の絵を同じ高さにそろえ、違う所が横に見比べられるようにする。列の間に「⇔」を大きく置く。${NO_NUMBER}` },
    { id: 'compare-banks', min: 2, max: 2, layout: `画面の中央を上から下へ 1 本の川が流れ、左の岸と右の岸にかたまりを 1 つずつ置く。岸ごとに地面の色をはっきり変え、同じ観点の絵を同じ高さにそろえて見比べられるようにする。川の上に「⇔」を大きく置く。${NO_NUMBER}` },
    { id: 'compare-scale', min: 2, max: 2, layout: `画面の上の中央に大きな天秤の支点と横棒を描き、左右の大きな皿にかたまりを 1 つずつ載せる。皿は画面の左右半分ずつを使う広さにし、同じ観点の絵を同じ高さにそろえる。皿は傾けず、水平にする。${NO_NUMBER}` },
  ],
  matrix: [
    { id: 'matrix-grid', layout: `縦軸と横軸を大きく引き、軸の両端に名前を書く。かたまりを当てはまるマス目に置き、大事なマス目だけ色を濃くする。${NO_NUMBER}` },
    { id: 'matrix-map', layout: `上から見た土地の地図を画面の端から端まで広げ、十字に交わる 2 本の大きな道を縦軸と横軸にして、道の両端に軸の名前を書く。4 つの土地は画面の四隅まで届く広さにして色を変え、かたまりを当てはまる土地に場面として描く。${NO_NUMBER}` },
  ],
  layers: [
    { id: 'layers-stack', layout: `下の土台から上へ積み重なる大きな層にし、層ごとに色を変える。層どうしは接して積み、層の間に矢印を描かない。${NO_NUMBER}` },
    { id: 'layers-building', max: 5, layout: `正面から見た大きな建物の断面にし、土台を 1 階、その上に乗るものを上の階にする。階ごとに壁の色を変え、中身は各階の中の場面として描く。階の間に矢印を描かない。${NO_NUMBER}` },
    { id: 'layers-ground', max: 5, layout: `地面を縦に切った断面図にし、土台をいちばん深い地層、その上に乗るものを上の地層と地上の場面にする。地層の境目はゆるい波の線にし、層ごとに色を変える。層の間に矢印を描かない。${NO_NUMBER}` },
  ],
  cycle: [
    { id: 'cycle-ring', layout: `大きな輪の上にかたまりを並べ、矢印で一周させる。輪の中央に、回っているものの名前か絵を置く。${NO_NUMBER}` },
    { id: 'cycle-track', layout: `画面いっぱいの楕円の競走路にし、かたまりをコース沿いの大きな場面として並べる。コースの上に太い矢印を描いて一周させ、内側の広場に、回っているものの名前か絵を置く。${NO_NUMBER}` },
    { id: 'cycle-wheel', max: 5, layout: `画面いっぱいの大きな観覧車にし、かたまりを大きなゴンドラとして輪に並べる。輪に沿って太い矢印を描いて一周させ、中心の軸に、回っているものの名前か絵を置く。${NO_NUMBER}` },
  ],
};

export function pickGrarecoDesign(type: LayoutType, mainCount: number, used: readonly string[], seed = 0): GrarecoDesign {
  const all = GRARECO_DESIGNS[type];
  return all
    .map((design, i) => ({
      design,
      count: used.filter((id) => id === design.id).length,
      last: used.lastIndexOf(design.id),
      order: (i + all.length - (Math.abs(seed) % all.length)) % all.length,
    }))
    .filter(({ design }) => mainCount >= (design.min ?? 0) && mainCount <= (design.max ?? Infinity))
    .sort((a, b) => a.count - b.count || a.last - b.last || a.order - b.order)[0].design;
}
