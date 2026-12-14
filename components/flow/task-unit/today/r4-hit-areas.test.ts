// 12/9 stage-1 R4 (ux-eval round 2, 44px table): press areas under 44px grow without moving anything — the date sheet's
// month arrows, a title under its time, and an other-day subtask's name, time and '↳ 위' link. Each growth is either an
// overlay (::before, no layout) or padding taken back by the same negative margin, so the rows keep their heights.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const css = (rel: string) => fs.readFileSync(path.join(__dirname, rel), 'utf8');
/** The declarations of the first rule whose selector text is exactly `selector`. */
function rule(src: string, selector: string): string {
  const at = src.indexOf('\n' + selector + ' {') + 1;
  assert.ok(at > 0, 'rule ' + selector);
  return src.slice(at + selector.length + 2, src.indexOf('}', at));
}
const px = (decl: string, prop: string) => {
  const m = new RegExp('(?:^|;|\\s)' + prop + ':\\s*([^;]+)').exec(decl);
  assert.ok(m, prop + ' in ' + decl);
  return m![1].trim().split(/\s+/).map(v => parseFloat(v));
};

test('R4 날짜 시트: ‹ › 누르는 곳이 44px — 안쪽으로 덮는 ::before, 화살표·제목은 그대로', () => {
  const bar = css('../line/PropertyBar.module.css');
  assert.match(rule(bar, '.month > button:first-child, .month > button:last-child'), /position: relative/);
  const over = rule(bar, '.month > button:first-child::before, .month > button:last-child::before');
  assert.match(over, /content: ""; position: absolute; top: 0; bottom: 0; width: max\(100%, 44px\)/);
  assert.match(rule(bar, '.month > button:first-child::before'), /left: 0/, 'the left arrow reaches right, into the empty middle');
  assert.match(rule(bar, '.month > button:last-child::before'), /right: 0/, 'the right arrow reaches left');
});

// 12/9 QA: a title under its time stays as it was (32px). Stretching it up made a phone tap at its left edge land on '끝냄' (Chrome touch adjustment);
// stage 2 moves the time into the row's [언제] pill, which removes the stack.

test('R4 다른 날 하위 줄 (next17 핵심 줄 A): 이름 아래 ↳ 위, 각자 44px, 시각은 줄 끝 [언제] 알약', () => {
  const dd = css('TaskDetail.module.css');
  assert.match(rule(dd, '.subBody'), /display: flex; flex-direction: column;/, 'parent below the title');
  assert.match(rule(dd, '.subBody > .subMain.subMain'), /min-height: 44px;/);
  assert.match(rule(dd, '.subParentLink.subParentLink'), /min-width: 44px;[^}]*min-height: 44px;/);
});

test('오늘 목록에서 메뉴와 쓰기 줄을 맞추고 연결된 일은 제목만 줄인다', () => {
  const v4 = css('TuTodayV4.module.css'), ongoing = css('Ongoing.module.css'), link = css('after/After.module.css');
  assert.match(rule(v4, '.mainTimed > :global([data-tu-handle])'), /margin-top: calc\(1rem - 2px\)/);
  assert.match(rule(ongoing, '.tail'), /align-self: start/);
  assert.match(rule(ongoing, '.fold, .dots'), /min-width: 44px; min-height: 44px/);
  assert.match(rule(v4, '.root .bucketAdd'), /padding: 0 16px 0 46px/);
  assert.match(rule(link, '.tails .tail'), /min-width: 44px;[^}]*min-height: 44px/);
  assert.match(rule(link, '.tails .tail'), /white-space: nowrap/);
  assert.match(rule(link, '.tailTitle'), /text-overflow: ellipsis/);
});

test('시간 표시와 검색 결과 간격, 설정과 상세의 누르는 영역', () => {
  assert.match(rule(css('../line/TuLine.module.css'), '.tag:has(> [data-row-when])'), /align-self: start; min-height: max\(44px/);
  assert.match(css('../daily/Daily.module.css'), /input\[type=search\] \+ \[role=status\] \{margin:12px/);
  assert.match(rule(css('../reward/Reward.module.css'), '.baseBtn'), /min-height: 44px/);
  assert.match(rule(css('after/After.module.css'), '.cut'), /min-width: 44px; min-height: 44px/);
  assert.match(rule(css('TuTodayV4.module.css'), '.dtitleInput'), /overflow-wrap: anywhere/);
});

test('받은 링크, 알림, 내보내기, 폴더와 기록의 누르는 영역은 44px 이상이다', () => {
  const take = css('../flow-public/public.css');
  const targets = [
    [take, '.tuTakePanel label > input[type=date]', 'min-height'],
    [take, '.tuTakePanel section > label:has(> input[type=checkbox])', 'min-height'],
    [css('TuToday.module.css'), '.field:has(> span > input[type=checkbox])', 'min-height'],
    [css('../calendar/CalendarV12.module.css'), '.ctl .seg button', 'min-width'],
    [css('../repeat/RepeatHistory.module.css'), '.tabs .tab', 'min-height'],
    [css('record/RecordWindow.module.css'), '.window .link', 'min-height'],
    [css('TaskDetail.module.css'), '.alarmLink', 'min-width'],
    [css('TaskDetail.module.css'), '.alarmLink', 'min-height'],
  ];
  for (const [src, selector, prop] of targets) assert.ok(px(rule(src, selector), prop)[0] >= 44, selector);
  assert.match(css('../export/Export.module.css'), /\.choices button\s*\{[^}]*min-width:\s*44px/);
});

test('주간 입력과 설정 제목이 이웃 버튼을 덮지 않고 왼쪽 폴더명은 한 줄에 들어간다', () => {
  const v4 = css('TuTodayV4.module.css');
  const extension = -px(rule(v4, '.root .f3::after'), 'inset')[0];
  const gap = px(rule(v4, '.root :global(section:has([data-tu-sub])) + .f3[data-v4-row="periods"]'), 'margin-block-start')[0];
  assert.equal(px(rule(v4, '.root .section :global(section[data-v4-group]) .gh > .ghFold::after'), 'inset-block')[0], 0);
  assert.ok(gap >= extension, '주간 입력이 위 행의 시간과 메뉴를 가리지 않는다');
  const bottom = -px(rule(v4, '.root .f3[data-v4-row="periods"]::after'), 'bottom')[0];
  assert.ok(px(rule(v4, '.root .f3'), 'min-height')[0] + extension + bottom - 1 >= 44);
  assert.match(rule(v4, '.root :global(section[data-v4-sheet="box"][aria-label="설정"]) > .shHead'), /margin-block-end: 1px/);
  assert.match(css('TuToday.module.css'), /\.railFolders button > span \{[^}]*white-space:nowrap;[^}]*overflow:hidden;[^}]*text-overflow:ellipsis/);
});

test('오늘에서 들어온 뒤 왼쪽 목록에서 폴더를 바꿔도 처음 보던 자리로 돌아간다', () => {
  const src = css('TuToday.tsx');
  const rail = src.slice(src.indexOf('<nav className={styles.rail}'), src.indexOf('className={styles.railSettings}'));
  assert.ok(rail.includes("open={tab==='today'?openFromToday:tab==='folders'?openInFolders:openFolder}"));
  assert.ok(rail.indexOf('<FolderRail') < rail.indexOf('>찾기</button>'));
  assert.ok(src.includes("if(target.kind==='folder')openFolder(target.id)"), '찾기에서 열면 새로 시작');
  assert.ok(src.includes("next==='folders' && (wide || tab==='folders')"));
});

test('폰에서도 다시 하기와 되돌리기는 오늘 복귀 위치를 이어받고, 허브로 나오면 지운다', () => {
  const src = css('TuToday.tsx');
  const view = src.slice(src.indexOf('<FoldersView '), src.indexOf('render={render}/>', src.indexOf('<FoldersView ')));
  assert.ok(view.includes('open={openInFolders}'));
  assert.ok(src.includes('openFolder(id,id===null?null:folderBack)'));
  assert.ok(src.includes('back:number|null=null)=>{setFolderBack(back)'));
});

test('예시 찾기와 부탁 입력 안내는 두 테마에서 배경 대비가 4.5 이상이다', () => {
  const author = css('../authoring/authoring.module.css'), ask = css('../ask/ask.module.css');
  assert.match(rule(author, '.search input::placeholder'), /color: var\(--a-ink2\); opacity: 1/);
  assert.match(rule(ask, '.field input::placeholder, .field textarea::placeholder'), /color: var\(--a-ink2\); opacity: 1/);
  assert.match(rule(ask, '.hint'), /color: var\(--a-ink2\)/);
  const themes = author.split('--a-bg: ').slice(1).map(block => '--a-bg: ' + block.split('}')[0]);
  assert.equal(themes.length, 2);
  for (const theme of themes) {
    const luminance = (token: string) => {
      const hex = new RegExp('--a-' + token + ': #([0-9a-f]+);').exec(theme)![1];
      const channels = (hex.length === 3 ? [...hex].map(c => c + c) : hex.match(/../g)!).map(c => parseInt(c, 16) / 255)
        .map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
      return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
    };
    for (const bg of ['field', 'bg']) {
      const ratio = (luminance('ink2') + .05) / (luminance(bg) + .05);
      assert.ok(Math.max(ratio, 1 / ratio) >= 4.5, bg);
    }
  }
});
