import test from 'node:test';
import assert from 'node:assert/strict';
import { ThinkingLevel } from '@google/genai';
import {
  FREE_TIER_MODELS,
  buildMaxieSystemInstruction,
  isAnalyticalQuestion,
  parseToolCallsToMetadata,
  selectFreeTierModel,
  validateChatPayload,
} from './maxieAi.js';

test('selectFreeTierModel strictly uses Free-Tier models (never paid models)', () => {
  const allowed = new Set<string>([FREE_TIER_MODELS.hydrogen, FREE_TIER_MODELS.flashLite]);

  const cases = [
    selectFreeTierModel({ deep: false, hasImage: false, quickLookup: false }),
    selectFreeTierModel({ deep: true, hasImage: false, quickLookup: false }),
    selectFreeTierModel({ deep: false, hasImage: true, quickLookup: false }),
    selectFreeTierModel({ deep: false, hasImage: false, quickLookup: true }),
  ];

  for (const c of cases) {
    assert.ok(allowed.has(c.primary), `Unexpected primary model: ${c.primary}`);
    assert.ok(allowed.has(c.fallback), `Unexpected fallback model: ${c.fallback}`);
  }

  const deepSel = selectFreeTierModel({ deep: true, hasImage: false });
  assert.equal(deepSel.primary, 'gemini-4-hydrogen');
  assert.equal(deepSel.thinkingLevel, ThinkingLevel.MEDIUM);

  const quickSel = selectFreeTierModel({ deep: false, hasImage: false, quickLookup: true });
  assert.equal(quickSel.primary, 'gemini-3.1-flash-lite');
  assert.equal(quickSel.thinkingLevel, ThinkingLevel.MINIMAL);
});

test('validateChatPayload enforces message, MIME allowlist, and base64 validation', () => {
  assert.equal(validateChatPayload(null).ok, false);
  assert.equal(validateChatPayload({ messages: [] }).ok, false);

  const badMime = validateChatPayload({
    messages: [
      {
        role: 'user',
        text: 'Scan this',
        attachment: { mimeType: 'image/svg+xml', dataBase64: 'PHN2Zz4=' },
      },
    ],
    context: {},
  });
  assert.equal(badMime.ok, false);

  const good = validateChatPayload({
    messages: [
      {
        role: 'user',
        text: 'Check this coffee receipt',
        attachment: {
          name: 'coffee.jpg',
          mimeType: 'image/jpeg',
          dataBase64: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==',
        },
      },
    ],
    context: { currency: 'IDR' },
    deep: false,
  });
  assert.equal(good.ok, true);
  if (good.ok) {
    assert.equal(good.data.messages.length, 1);
    assert.equal(good.data.messages[0].attachment?.mimeType, 'image/jpeg');
    assert.equal(good.data.messages[0].attachment?.dataBase64, '/9j/4AAQSkZJRg==');
  }
});

test('parseToolCallsToMetadata converts Gemini FunctionCalls into UI actions, memories, and follow-ups', () => {
  const parsed = parseToolCallsToMetadata([
    {
      name: 'propose_rule',
      args: { merchant: 'Kopi Kenangan', category: 'Food & Drink', sub: 'Coffee', why: 'Recurring morning coffee' },
    },
    {
      name: 'propose_wishlist',
      args: { name: 'Mechanical Keyboard', amount: 1500000, coolDays: 14, why: 'Let it cool off first' },
    },
    {
      name: 'save_companion_memory',
      args: { text: 'Saving for autumn Japan trip', tag: 'Goal' },
    },
    {
      name: 'set_reply_meta',
      args: { mood: 'happy', followUps: ['How much room left today?', 'Can I trim coffee 20%?'] },
    },
  ]);

  assert.equal(parsed.actions.length, 2);
  assert.deepEqual(parsed.actions[0], {
    type: 'rule',
    merchant: 'Kopi Kenangan',
    category: 'Food & Drink',
    sub: 'Coffee',
    why: 'Recurring morning coffee',
  });
  assert.deepEqual(parsed.actions[1], {
    type: 'wishlist',
    name: 'Mechanical Keyboard',
    amount: 1500000,
    coolDays: 14,
    why: 'Let it cool off first',
  });
  assert.deepEqual(parsed.memories, [{ text: 'Saving for autumn Japan trip', tag: 'Goal' }]);
  assert.equal(parsed.mood, 'happy');
  assert.deepEqual(parsed.followUps, ['How much room left today?', 'Can I trim coffee 20%?']);
});

test('buildMaxieSystemInstruction always uses Warm Companion with memories, 3 perspectives, and zero middots', () => {
  const companion = buildMaxieSystemInstruction({
    language: 'English',
    memories: [{ text: 'Building 6-month emergency cushion', tag: 'Goal' }],
    insightLevel: 'strategist',
  });
  assert.match(companion, /LONG-TERM COMPANION MEMORIES/);
  assert.match(companion, /Building 6-month emergency cushion/);
  assert.match(companion, /PERSONA: WARM COMPANION/);
  assert.match(companion, /High-level financial health/);
  assert.match(companion, /Behavioral patterns/);
  assert.match(companion, /Actionable next move/);
  assert.equal(companion.includes('·'), false);
});

test('isAnalyticalQuestion protects short reasoning prompts from quick-lookup downgrade', () => {
  const deepSel = selectFreeTierModel({ deep: true, hasImage: false });
  assert.equal(deepSel.primary, 'gemini-4-hydrogen');
  assert.equal(deepSel.thinkingLevel, ThinkingLevel.MEDIUM);

  assert.equal(isAnalyticalQuestion('Should I buy this?'), true);
  assert.equal(isAnalyticalQuestion('Why am I overspending?'), true);
  assert.equal(isAnalyticalQuestion('Spent today?'), false);
});

