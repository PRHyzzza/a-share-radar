import test from 'node:test';
import assert from 'node:assert/strict';
import {broadConcept, overlap, themeClusters} from '../../src/shared/theme-clusters.ts';
import type {SectorRow} from '../../src/shared/radar.ts';

function row(
  code: string,
  up: string[],
  broken: string[] = [],
  name = code,
  kind: SectorRow['kind'] = 'cn_concept'
): SectorRow {
  return {code, name, kind, up, broken, peak: null, sealRate: null, delta: null};
}

test('overlap 计算交并比，空集比率为 null 且重复代码去重', () => {
  assert.deepEqual(overlap(['a', 'b', 'c'], ['b', 'c', 'd']), {shared: 2, union: 4, ratio: 0.5});
  assert.deepEqual(overlap(['a', 'a'], ['a']), {shared: 1, union: 1, ratio: 1});
  assert.deepEqual(overlap([], []), {shared: 0, union: 0, ratio: null});
  assert.deepEqual(overlap(['a'], []), {shared: 0, union: 1, ratio: 0});
});

test('宽泛标签识别，仅处理 cn_concept 并保留 broad', () => {
  for (const name of ['融资融券', '沪股通', '深股通', '沪深股通', '标普道琼斯', 'MSCI中国', 'msci', '富时罗素']) {
    assert.equal(broadConcept(name), true, name);
  }
  assert.equal(broadConcept('人工智能'), false);
  const broad = row('b1', ['1'], [], '融资融券');
  const industry = row('i1', ['1'], [], '人工智能', 'industry');
  const result = themeClusters([broad, industry, row('c1', ['1'], [], '人工智能')]);
  assert.deepEqual(result.broad, [broad]);
  assert.deepEqual(result.groups.map(g => g.anchor.code), ['c1']);
  assert.deepEqual(themeClusters([]), {groups: [], broad: []});
});

test('入组阈值：共享至少2只且 Jaccard >= 0.6', () => {
  const a = row('c1', ['1', '2', '3', '4', '5']);
  const join = row('c2', ['1', '2', '3']); // 3/5 = 0.6
  const fail = row('c3', ['1', '2', '6']); // 2/6 < 0.6
  const s1 = row('c4', ['9']);
  const s2 = row('c5', ['9']); // 共享但仅1只
  const {groups} = themeClusters([fail, join, a, s1, s2]);
  assert.deepEqual(groups[0].concepts.map(c => c.code), ['c1', 'c2']);
  assert.deepEqual(groups.map(g => g.anchor.code), ['c1', 'c3', 'c4', 'c5']);
});

test('拒绝链式吞并，必须与本组每个概念同时满足阈值', () => {
  const a = row('c1', ['1', '2', '3', '4', '5']);
  const b = row('c2', ['1', '2', '3', '4']);
  const c = row('c3', ['1', '2', '5']); // 对 c1 为 3/5，对 c2 仅 2/5
  const {groups} = themeClusters([c, a, b]);
  assert.deepEqual(groups.map(g => g.anchor.code), ['c1', 'c3']);
  assert.deepEqual(groups[0].concepts.map(c => c.code), ['c1', 'c2']);
  assert.deepEqual(groups[1].concepts.map(c => c.code), ['c3']);
});

test('去重、跨池冲突优先 up，组按合并涨停数降序、anchor.code 升序', () => {
  const a = row('c2', ['3', '1', '1'], ['1', '4', '4']);
  const b = row('c1', ['5', '5'], ['5', '6']);
  const onlyBroken = row('c0', [], ['9', '9', '9']);
  const tie = row('c3', ['7', '8']);
  const {groups} = themeClusters([onlyBroken, tie, a, b]);
  assert.deepEqual(groups.map(g => g.anchor.code), ['c2', 'c3', 'c1', 'c0']);
  assert.deepEqual(groups[0].up, ['1', '3']);
  assert.deepEqual(groups[0].broken, ['4']);
  assert.deepEqual(groups[1].up, ['7', '8']);
  assert.deepEqual(groups[2].broken, ['6']);
  assert.deepEqual(groups[3].up, []);
  assert.deepEqual(groups[3].broken, ['9']);
});

test('不修改输入，概念保留各自去重名单', () => {
  const input = [row('c2', ['2', '1', '1'], ['1'])];
  const snapshot = JSON.stringify(input);
  const {groups} = themeClusters(input);
  assert.equal(JSON.stringify(input), snapshot);
  assert.notEqual(groups[0].up, input[0].up);
  assert.deepEqual(groups[0].concepts[0].up, ['1', '2']);
  assert.deepEqual(groups[0].concepts[0].broken, ['1']);
  assert.deepEqual(groups[0].broken, []);
});
