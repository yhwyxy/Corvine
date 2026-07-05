export const adminAiWritingActions = [
  'improve',
  'summarize',
  'expand',
  'shorten',
  'tone',
  'continue',
  'translate',
] as const;

export type AdminAiWritingAction = (typeof adminAiWritingActions)[number];
export type AiSuggestionTarget = 'title' | 'excerpt' | 'bodyText';

export interface AiDraftTextState {
  title: string;
  excerpt: string;
  bodyText: string;
}

export interface AnalysisPanelInput {
  kind: string;
  stale: boolean;
}

export interface AnalysisPanelState {
  label: string;
  tone: 'empty' | 'fresh' | 'stale';
  canGenerate: boolean;
}

export function isAdminAiWritingAction(value: unknown): value is AdminAiWritingAction {
  return (
    typeof value === 'string' &&
    adminAiWritingActions.includes(value as AdminAiWritingAction)
  );
}

export function buildAiWritingRequest(action: AdminAiWritingAction, text: string) {
  return {
    action,
    text,
  };
}

export function applyAiSuggestion(
  draft: AiDraftTextState,
  target: AiSuggestionTarget,
  suggestion: string,
): AiDraftTextState {
  return {
    ...draft,
    [target]: suggestion,
  };
}

export function getAnalysisPanelState(
  analysis: AnalysisPanelInput | null | undefined,
): AnalysisPanelState {
  if (!analysis) {
    return {
      label: '未生成',
      tone: 'empty',
      canGenerate: true,
    };
  }

  if (analysis.stale) {
    return {
      label: '需要更新',
      tone: 'stale',
      canGenerate: true,
    };
  }

  return {
    label: '已生成',
    tone: 'fresh',
    canGenerate: false,
  };
}
