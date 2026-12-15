import assert from 'node:assert/strict';
import { computeThemeHeat, sortThemes } from '../lib/themes.js';

function board(over = {}) {
  const b = {
    code: 'ptTEST', name: '测试题材', kind: 'concept',
    pct: 1.0, inflowRatio: 2.0, pctD5: 3.0, volumeRatio: 1.5, turnoverRate: 3.0,
    mainInflow: 10, mainInflowD5: 20, mainInflowD20: -5,
    ...over,
  };
  b.heat = computeThemeHeat(b);
  return b;
}

// 热度区间与单调性
const strong = board({ pct: 5, inflowRatio: 8, pctD5: 10, volumeRatio: 2.5, turnoverRate: 6 });
const weak = board({ pct: -2, inflowRatio: -4, pctD5: -6, volumeRatio: 0.8, turnoverRate: 1 });
assert.ok(strong.heat > weak.heat, '强势题材热度应高于弱势题材');
assert.ok(strong.heat >= 85 && strong.heat <= 100, `强势题材热度应接近上限，实际 ${strong.heat}`);
assert.ok(weak.heat >= 0 && weak.heat <= 35, `弱势题材热度应接近下限，实际 ${weak.heat}`);
const neutral = board({ pct: 0, inflowRatio: 0, pctD5: 0, volumeRatio: 1, turnoverRate: 2 });
assert.equal(neutral.heat, 50, '各项中性时热度应为 50');

// 资金净流入/流出排序
const a = board({ code: 'a', name: 'A', mainInflow: 39.66, heat: 62, pct: 1.13 });
const b = board({ code: 'b', name: 'B', mainInflow: -117.66, heat: 40, pct: -0.56, inflowRatio: -2.66 });
const c = board({ code: 'c', name: 'C', mainInflow: 1.92, heat: 93, pct: 5.53, inflowRatio: 7.0 });
const d = board({ code: 'd', name: 'D', mainInflow: 32.4, heat: 58, pct: 1.05, inflowRatio: 1.41 });
const list = [a, b, c, d];
assert.deepEqual(sortThemes(list, 'heat').map((x) => x.code), ['c', 'a', 'd', 'b']);
assert.deepEqual(sortThemes(list, 'inflow').map((x) => x.code), ['a', 'd', 'c', 'b']);
assert.deepEqual(sortThemes(list, 'outflow').map((x) => x.code), ['b', 'c', 'd', 'a']);
assert.deepEqual(sortThemes(list, 'pct').map((x) => x.code), ['c', 'a', 'd', 'b']);
assert.deepEqual(sortThemes(list, 'ratio').map((x) => x.code), ['c', 'a', 'd', 'b']);
// 原数组不应被修改
assert.deepEqual(list.map((x) => x.code), ['a', 'b', 'c', 'd']);

console.log('theme tests passed: 8/8');
