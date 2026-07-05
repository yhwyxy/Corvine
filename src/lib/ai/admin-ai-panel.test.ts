import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAiSuggestion,
  buildAiWritingRequest,
  getAnalysisPanelState,
  isAdminAiWritingAction,
} from './admin-ai-panel.ts';

test('admin AI panel builds whitelisted writing requests', () => {
  assert.equal(isAdminAiWritingAction('improve'), true);
  assert.equal(isAdminAiWritingAction('continue'), true);
  assert.equal(isAdminAiWritingAction('translate'), true);
  assert.equal(isAdminAiWritingAction('delete_everything'), false);
  assert.deepEqual(buildAiWritingRequest('summarize', 'Draft text'), {
    action: 'summarize',
    text: 'Draft text',
  });
  assert.deepEqual(buildAiWritingRequest('translate', 'Draft text'), {
    action: 'translate',
    text: 'Draft text',
  });
});

test('admin AI panel applies suggestions to selected draft fields', () => {
  const draft = {
    title: 'Original title',
    excerpt: 'Original excerpt',
    bodyText: 'Original body',
  };

  assert.deepEqual(applyAiSuggestion(draft, 'excerpt', 'Sharper excerpt'), {
    title: 'Original title',
    excerpt: 'Sharper excerpt',
    bodyText: 'Original body',
  });
  assert.deepEqual(applyAiSuggestion(draft, 'bodyText', 'New body'), {
    title: 'Original title',
    excerpt: 'Original excerpt',
    bodyText: 'New body',
  });
});

test('admin AI panel derives analysis status and generation affordance', () => {
  assert.deepEqual(getAnalysisPanelState(null), {
    label: '未生成',
    tone: 'empty',
    canGenerate: true,
  });
  assert.deepEqual(getAnalysisPanelState({ kind: 'summary', stale: true }), {
    label: '需要更新',
    tone: 'stale',
    canGenerate: true,
  });
  assert.deepEqual(getAnalysisPanelState({ kind: 'summary', stale: false }), {
    label: '已生成',
    tone: 'fresh',
    canGenerate: false,
  });
});
