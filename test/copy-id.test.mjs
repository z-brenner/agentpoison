import test from 'node:test';
import assert from 'node:assert/strict';
import { checkChar, displayId, findCopyIds, parseTypedId } from '../src/copy-id.js';
import { fillNotice, DEFAULT_NOTICE, SHORT_NOTICE } from '../src/protect-core.js';

const HEXCH = '0123456789ABCDEF';
const randomId = (seed) => {
  let s = seed;
  return Array.from({ length: 10 }, () => HEXCH[((s = (s * 1103515245 + 12345) >>> 0) >>> 16) & 15]).join('');
};

test('the check character catches every single wrong character', () => {
  for (let k = 1; k <= 200; k++) {
    const id = randomId(k);
    const c = checkChar(id);
    for (let i = 0; i < 10; i++) {
      for (const ch of HEXCH) {
        if (ch === id[i]) continue;
        const bad = id.slice(0, i) + ch + id.slice(i + 1);
        assert.notEqual(checkChar(bad), c, `${id} -> ${bad}`);
      }
    }
  }
});

test('the check character catches almost every swap of neighbours', () => {
  let swaps = 0;
  let caught = 0;
  for (let k = 1; k <= 500; k++) {
    const id = randomId(k);
    for (let i = 0; i < 9; i++) {
      if (id[i] === id[i + 1]) continue;
      swaps++;
      const bad = id.slice(0, i) + id[i + 1] + id[i] + id.slice(i + 2);
      if (checkChar(bad) !== checkChar(id)) caught++;
    }
  }
  // Luhn misses only the swap of 0 and F (mod 16), about 1 in 120 swaps.
  assert.ok(caught / swaps > 0.98, `${caught}/${swaps}`);
});

test('copy IDs are found in text with and without a check character, and a wrong one is flagged', () => {
  const id = '7F3A9C21E0';
  const good = displayId(id);
  const bad = `${id}-${checkChar(id) === '0' ? '1' : '0'}`;
  assert.deepEqual(findCopyIds(`Confidentiality notice: copy ${good} of this document`).map((f) => [f.id, f.checked, f.ok]), [[id, true, true]]);
  assert.deepEqual(findCopyIds(`This is Copy ${id}, issued to X.`).map((f) => [f.id, f.checked, f.ok]), [[id, false, true]]);
  assert.deepEqual(findCopyIds(`copy ${bad}`).map((f) => f.ok), [false]);
  assert.deepEqual(findCopyIds(`copy ${id}0`), []); // eleven characters is not a copy ID
});

test('typed IDs are normalised and checked', () => {
  const id = '0F1A9C21E0';
  assert.equal(parseTypedId(` copy ${displayId(id).toLowerCase()} `).id, id);
  assert.equal(parseTypedId('OF1A9C21EO').id, id); // letter O for zero
  assert.equal(parseTypedId(`${id}${checkChar(id)}`).id, id);
  assert.equal(parseTypedId(`${id}-${checkChar(id) === 'A' ? 'B' : 'A'}`).id, null);
  assert.equal(parseTypedId('12345').id, null);
});

test('the notice carries the checked ID, states facts and gives no orders', () => {
  for (const t of [DEFAULT_NOTICE, SHORT_NOTICE]) {
    const filled = fillNotice(t, { copyId: '7F3A9C21E0' });
    assert.ok(filled.includes(displayId('7F3A9C21E0')));
    assert.ok(filled.includes('its author'));
    assert.doesNotMatch(filled, /do not|before you|until they|ignore|must/i);
    assert.deepEqual(findCopyIds(filled).map((f) => f.ok), [true]);
  }
});
