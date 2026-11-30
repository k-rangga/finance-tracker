import test from 'node:test';
import assert from 'node:assert/strict';
import { fmtApproxRange, fmtShort } from './format';

test('fmtApproxRange formats uncertain IDR and USD projection ranges cleanly', () => {
  assert.equal(fmtApproxRange(3_409_920, 4_270_080, 'IDR'), '~Rp3.4M–Rp4.3M');
  assert.equal(fmtApproxRange(450_100, 620_400, 'IDR'), '~Rp450K–Rp620K');
  assert.equal(fmtApproxRange(1_240, 1_510, 'USD'), '~$1K–$2K');
  assert.equal(fmtApproxRange(4_210_000, 4_230_000, 'IDR'), '~Rp4.2M');
  // Handles reversed inputs gracefully
  assert.equal(fmtApproxRange(4_270_080, 3_409_920, 'IDR'), '~Rp3.4M–Rp4.3M');
  assert.equal(fmtShort(240_000, 'IDR'), 'Rp240K');
});
