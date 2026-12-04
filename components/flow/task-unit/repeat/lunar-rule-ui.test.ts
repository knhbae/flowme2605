// S3b 음력 날짜 화면 UI 테스트 (RepeatRuleSheet 음력 서브뷰 · 3년 미리 보기 · 30일 클램프 · 윤달 · not-loaded · 반복 자세히)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { newOpId, newRepeatId } from '../../../../lib/flow/task-unit/model/ids';
import type { TuRepeatDraft } from '../../../../lib/flow/task-unit/model/stage3';
import { isTuOp } from '../../../../lib/flow/task-unit/model/wire';
import { ruleLabel } from '../../../../lib/flow/task-unit/repeat/engine';
import { resolveLunarDay, setLunarConverter } from '../../../../lib/flow/task-unit/repeat/lunar';
import { loadLunar } from '../../../../lib/flow/task-unit/repeat/lunar-loader';

const req = createRequire(__filename);
req.extensions['.css'] = m => {
  m.exports = new Proxy({}, { get: (_t, k) => (k === '__esModule' ? undefined : String(k)) });
};
Object.assign(globalThis, { React });

const { RepeatRuleSheet, buildLunarPreview, buildLunarRule } = req('./RepeatRuleSheet') as typeof import('./RepeatRuleSheet');

const TODAY = '2026-12-04';

function makeStatefulHarness() {
  const internals = (React as unknown as {
    __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
  }).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const prevH = internals?.H;
  const states: unknown[] = [];
  const refs: Array<{ current: unknown }> = [];
  const render = <P,>(Comp: (props: P) => React.ReactNode, props: P): React.ReactNode => {
    let si = 0;
    let ri = 0;
    if (internals) {
      internals.H = {
        useState: (init: unknown) => {
          const i = si++;
          if (!(i in states)) states[i] = typeof init === 'function' ? (init as () => unknown)() : init;
          return [
            states[i],
            (v: unknown) => {
              states[i] = typeof v === 'function' ? (v as (p: unknown) => unknown)(states[i]) : v;
            },
          ];
        },
        useMemo: (fn: () => unknown) => fn(),
        useCallback: (fn: unknown) => fn,
        useRef: (init: unknown) => {
          const i = ri++;
          if (!(i in refs)) refs[i] = { current: init };
          return refs[i];
        },
        useEffect: () => {},
        useLayoutEffect: () => {},
        useContext: (ctx: { _currentValue?: unknown }) => ctx._currentValue,
        useSyncExternalStore: (_sub: unknown, getSnap: () => unknown) => getSnap(),
      };
    }
    return Comp(props);
  };
  const restore = () => {
    if (internals) internals.H = prevH;
  };
  return { render, restore };
}

function findAll(
  node: React.ReactNode,
  pred: (el: React.ReactElement<Record<string, unknown>>) => boolean,
  out: React.ReactElement<Record<string, unknown>>[] = [],
): React.ReactElement<Record<string, unknown>>[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, pred, out);
    return out;
  }
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (pred(el)) out.push(el);
  if (el.props && 'children' in el.props) findAll(el.props.children as React.ReactNode, pred, out);
  return out;
}

test('not-loaded 상태에서는 음력 미리 보기 자리에 불러오는 중이 나오고, 열면 loadLunar로 불러온다', async () => {
  setLunarConverter(null);
  const html = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '어머니 생신',
        rule: { freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 },
        start_date: TODAY,
        ends: { kind: 'none' },
      },
      minDay: TODAY,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(html.includes('data-v4-repeat-lunar-view=""'));
  assert.ok(html.includes('data-v4-repeat-lunar-loading=""'));
  assert.ok(html.includes('불러오는 중'));
  assert.ok(!html.includes('2027년'));

  // 더 보기에서 음력 날짜를 열면 loadLunar()가 호출되어 음력 표가 불러와진다
  const h = makeStatefulHarness();
  try {
    const props = {
      draft: {
        title: '어머니 생신',
        rule: { freq: 'daily' as const },
        start_date: TODAY,
        ends: { kind: 'none' as const },
      },
      minDay: TODAY,
      initialMoreOpen: true,
      save: async () => {},
      close: () => {},
    };
    const tree = h.render(RepeatRuleSheet, props);
    const lunarRow = findAll(tree, el => el.type === 'button' && el.props['data-v4-repeat-more-item'] === 'lunar')[0];
    assert.ok(lunarRow);
    (lunarRow.props.onClick as () => void)();
    await loadLunar();
  } finally {
    h.restore();
  }
});

test('음력 3월 5일 저장 값 · 줄 이름 · 3년 미리 보기가 resolveLunarDay 결과와 일치한다', async () => {
  await loadLunar();
  const saved: TuRepeatDraft[] = [];
  let closed = false;
  const props = {
    draft: {
      title: '어머니 생신',
      rule: { freq: 'daily' as const },
      start_date: TODAY,
      ends: { kind: 'none' as const },
    },
    minDay: TODAY,
    initialMoreOpen: true,
    save: async (row: TuRepeatDraft) => {
      saved.push(row);
    },
    close: () => {
      closed = true;
    },
  };

  const h = makeStatefulHarness();
  try {
    let tree = h.render(RepeatRuleSheet, props);
    const lunarRow = findAll(tree, el => el.type === 'button' && el.props['data-v4-repeat-more-item'] === 'lunar')[0];
    assert.ok(lunarRow, '더 보기 안에 음력 날짜 줄이 있다');
    assert.equal(typeof lunarRow.props.onClick, 'function', '음력 날짜 줄에 onClick이 연결되어 있다');
    (lunarRow.props.onClick as () => void)();

    tree = h.render(RepeatRuleSheet, props);
    const monthSelect = findAll(tree, el => el.type === 'select' && 'data-v4-lunar-month' in el.props)[0];
    const daySelect = findAll(tree, el => el.type === 'select' && 'data-v4-lunar-day' in el.props)[0];
    assert.ok(monthSelect && daySelect);
    (monthSelect.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '3' } });
    (daySelect.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '5' } });

    tree = h.render(RepeatRuleSheet, props);
    const form = findAll(tree, el => el.type === 'form')[0];
    assert.ok(form);
    await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });

    assert.equal(closed, true);
    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].rule, { freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 });
    assert.equal('leap' in saved[0].rule, false, '윤달이 아니면 leap 키를 넣지 않는다');
    assert.equal(ruleLabel(saved[0].rule), '매년 음력 3월 5일');

    // 와이어 검증 통과 확인
    assert.equal(
      isTuOp({
        kind: 'repeat.put',
        id: newRepeatId(),
        opId: newOpId(),
        at: Date.parse(TODAY + 'T00:00:00Z'),
        row: saved[0],
      }),
      true,
    );

    // 앞으로 3년 미리 보기가 resolveLunarDay 결과와 정확히 일치
    const expectedDates = [2027, 2028, 2029].map(y => {
      const r = resolveLunarDay({ month: 3, month_day: 5 }, y);
      assert.equal(r.kind, 'day');
      return r.date;
    });
    const preview = buildLunarPreview({ month: 3, month_day: 5 }, TODAY, 3);
    assert.equal(preview.status, 'ready');
    if (preview.status === 'ready') {
      assert.deepEqual(preview.items.map(i => i.date), expectedDates);
      assert.equal(preview.items[0].label, '2027년 4월 11일 일');
      assert.equal(preview.hasUnsupported, false);
    }

    const html = renderToStaticMarkup(
      React.createElement(RepeatRuleSheet, {
        draft: {
          title: '어머니 생신',
          rule: { freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 },
          start_date: TODAY,
          ends: { kind: 'none' },
        },
        minDay: TODAY,
        save: async () => {},
        close: () => {},
      }),
    );
    assert.ok(html.includes('매년 음력 3월 5일'));
    assert.ok(html.includes('2027년 4월 11일 일'));
    assert.ok(html.includes('2028년 3월 30일 목'));
    assert.ok(html.includes('2029년 4월 18일 수'));
  } finally {
    h.restore();
  }
});

test('30일 작은달 클램프 (29일) 표시 및 2050년 뒤 unsupported 안내', async () => {
  await loadLunar();
  // 음력 1월 30일: 2026 1월은 대(30일), 2027·2028 1월은 소(29일) -> 2027·2028에 (29일) 붙음
  const clampHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '음력 그믐',
        rule: { freq: 'yearly', calendar: 'lunar', month: 1, month_day: 30 },
        start_date: '2026-01-01',
        ends: { kind: 'none' },
      },
      minDay: '2026-01-01',
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(clampHtml.includes('2026년 3월 18일 수'));
  assert.ok(!clampHtml.includes('2026년 3월 18일 수 (29일)'), '큰달(30일)은 (29일)을 붙이지 않는다');
  assert.ok(clampHtml.includes('2027년 3월 7일 일 (29일)'), '작은달(29일)은 (29일)을 붙인다');
  assert.ok(clampHtml.includes('2028년 2월 24일 목 (29일)'));

  // 2049년 시작: 2049·2050 날짜는 보이고, 2051년은 날짜 대신 '2050년까지만 계산해요' 한 줄
  const endHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '음력 생신',
        rule: { freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5 },
        start_date: '2049-01-01',
        ends: { kind: 'none' },
      },
      minDay: '2049-01-01',
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(endHtml.includes('2049년'));
  assert.ok(endHtml.includes('2050년'));
  assert.ok(!endHtml.includes('2051년'), 'unsupported 해의 날짜는 보이지 않는다');
  assert.ok(endHtml.includes('data-v4-repeat-lunar-unsupported=""'));
  assert.ok(endHtml.includes('2050년까지만 계산해요'));
});

test('윤달 스위치를 켠 저장(leap:true) · 줄 이름(윤3월) · 평달 폴백 (평달) 표시', async () => {
  await loadLunar();
  const saved: TuRepeatDraft[] = [];
  const props = {
    draft: {
      title: '윤달 생신',
      rule: { freq: 'daily' as const },
      start_date: TODAY,
      ends: { kind: 'none' as const },
    },
    minDay: TODAY,
    initialView: 'lunar' as const,
    save: async (row: TuRepeatDraft) => {
      saved.push(row);
    },
    close: () => {},
  };

  const h = makeStatefulHarness();
  try {
    let tree = h.render(RepeatRuleSheet, props);
    const monthSelect = findAll(tree, el => el.type === 'select' && 'data-v4-lunar-month' in el.props)[0];
    const daySelect = findAll(tree, el => el.type === 'select' && 'data-v4-lunar-day' in el.props)[0];
    const leapSwitch = findAll(tree, el => el.type === 'button' && 'data-v4-lunar-leap' in el.props)[0];
    assert.ok(monthSelect && daySelect && leapSwitch);
    (monthSelect.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '3' } });
    (daySelect.props.onChange as (e: { target: { value: string } }) => void)({ target: { value: '5' } });
    (leapSwitch.props.onClick as () => void)();

    tree = h.render(RepeatRuleSheet, props);
    const form = findAll(tree, el => el.type === 'form')[0];
    await (form.props.onSubmit as (e: { preventDefault: () => void }) => Promise<void>)({ preventDefault: () => {} });

    assert.equal(saved.length, 1);
    assert.deepEqual(saved[0].rule, { freq: 'yearly', calendar: 'lunar', month: 3, month_day: 5, leap: true });
    assert.equal(ruleLabel(saved[0].rule), '매년 음력 윤3월 5일');
    assert.equal(
      isTuOp({
        kind: 'repeat.put',
        id: newRepeatId(),
        opId: newOpId(),
        at: Date.parse(TODAY + 'T00:00:00Z'),
        row: saved[0],
      }),
      true,
    );
  } finally {
    h.restore();
  }

  // 윤5월 1일: 2027년은 윤5월 없음((평달)), 2028년은 윤5월 있음(2028-06-23, (평달) 없음), 2029년은 윤5월 없음((평달))
  const leapHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '윤5월 기념일',
        rule: buildLunarRule(5, 1, true),
        start_date: TODAY,
        ends: { kind: 'none' },
      },
      minDay: TODAY,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(leapHtml.includes('매년 음력 윤5월 1일'));
  assert.ok(leapHtml.includes('2027년 6월 5일 토 (평달)'));
  assert.ok(leapHtml.includes('2028년 6월 23일 금'));
  assert.ok(!leapHtml.includes('2028년 6월 23일 금 (평달)'), '윤달이 있는 해에는 (평달)을 붙이지 않는다');
  assert.ok(leapHtml.includes('2029년 6월 12일 화 (평달)'));
});

test('반복 자세히에서 기존 음력 반복을 고칠 때도 음력 화면이 열리고 저장된 값이 채워져 있다', async () => {
  await loadLunar();
  const editHtml = renderToStaticMarkup(
    React.createElement(RepeatRuleSheet, {
      draft: {
        title: '할아버지 기일',
        rule: { freq: 'yearly', calendar: 'lunar', month: 9, month_day: 18, leap: true },
        start_date: TODAY,
        ends: { kind: 'none' },
      },
      minDay: TODAY,
      forwardEdit: true,
      save: async () => {},
      close: () => {},
    }),
  );
  assert.ok(editHtml.includes('data-v4-repeat-lunar-view=""'));
  assert.ok(editHtml.includes('매년 음력 윤9월 18일'));
  assert.match(editHtml, /<option value="9" selected="">9월<\/option>/);
  assert.match(editHtml, /<option value="18" selected="">18일<\/option>/);
  assert.match(editHtml, /role="switch" aria-checked="true"/);
});

test('reset lunar converter for other test files in the same process', () => {
  setLunarConverter(null);
});
