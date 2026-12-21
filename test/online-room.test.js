import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCode, codeFromHash, errorCopy } from '../src/ui/screens/online.js';
import { resultNote } from '../src/ui/screens/result.js';

test('resultNote: the wording follows who won, and only left/timeout have a note', () => {
  assert.equal(resultNote('left', 0), 'Your opponent left');
  assert.equal(resultNote('timeout', 0), 'Your opponent disconnected');
  assert.equal(resultNote('timeout', 1), 'You were disconnected too long');
  assert.equal(resultNote('sunk', 0), undefined);
  assert.equal(resultNote(null, 1), undefined);
});

test('normalizeCode upper-cases, strips spaces and dashes, drops letters outside the alphabet', () => {
  assert.equal(normalizeCode('ab3 cd-e'), 'AB3CD');
  assert.equal(normalizeCode('o0i1l'), 'L');
  assert.equal(normalizeCode('ABCDEFGH'), 'ABCDE');
  assert.equal(normalizeCode(null), '');
});

test('codeFromHash accepts only a whole valid code', () => {
  assert.equal(codeFromHash('#ab3cd'), 'AB3CD');
  assert.equal(codeFromHash('AB3CD'), 'AB3CD');
  assert.equal(codeFromHash('#AB3C'), null);
  assert.equal(codeFromHash('#AB3CDE'), null);
  assert.equal(codeFromHash('#AB0CD'), null);
  assert.equal(codeFromHash(''), null);
});

test('errorCopy maps server codes and falls back to the unreachable line', () => {
  assert.equal(errorCopy('no_room'), 'No room with that code');
  assert.equal(errorCopy('room_full'), 'That room is full');
  assert.match(errorCopy('unreachable'), /^Can't reach the server/);
  assert.match(errorCopy('constructor'), /^Can't reach the server/);
  assert.match(errorCopy(undefined), /^Can't reach the server/);
});
