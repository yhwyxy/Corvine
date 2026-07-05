import * as React from 'react';
import {
  adminAiWritingActions,
  buildAiWritingRequest,
  getAnalysisPanelState,
  type AdminAiWritingAction,
  type AiSuggestionTarget,
} from '../../lib/ai/admin-ai-panel.ts';
import type { ContentAnalysisKind } from '../../lib/ai/content-analysis.ts';

interface SerializedAnalysis {
  id: string;
  kind: ContentAnalysisKind;
  result: Record<string, unknown>;
  generatedAt: string;
  stale: boolean;
}

interface ContentAiPanelProps {
  contentId: string;
  sourceText: string;
  onApplySuggestion(target: AiSuggestionTarget, suggestion: string): void;
}

const actionLabel: Record<AdminAiWritingAction, string> = {
  improve: '润色',
  summarize: '摘要',
  expand: '扩写',
  shorten: '压缩',
  tone: '调性',
  continue: '续写',
  translate: '翻译',
};

const targetLabel: Record<AiSuggestionTarget, string> = {
  title: '标题',
  excerpt: '摘要',
  bodyText: '正文',
};

const analysisLabel: Record<ContentAnalysisKind, string> = {
  summary: '摘要',
  mindmap: '脑图',
  knowledge_graph: '图谱',
};

const analysisKinds: ContentAnalysisKind[] = ['summary', 'mindmap', 'knowledge_graph'];

export default function ContentAiPanel({
  contentId,
  sourceText,
  onApplySuggestion,
}: ContentAiPanelProps) {
  const [action, setAction] = React.useState<AdminAiWritingAction>('improve');
  const [target, setTarget] = React.useState<AiSuggestionTarget>('excerpt');
  const [suggestion, setSuggestion] = React.useState('');
  const [analyses, setAnalyses] = React.useState<Record<string, SerializedAnalysis | null>>({});
  const [status, setStatus] = React.useState('');
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;

    async function loadAnalyses() {
      const response = await fetch(`/api/admin/content/${encodeURIComponent(contentId)}/analysis`);
      if (!response.ok) {
        return;
      }

      const body = await response.json();
      if (cancelled || !Array.isArray(body.analyses)) {
        return;
      }

      setAnalyses(indexAnalyses(body.analyses));
    }

    void loadAnalyses();

    return () => {
      cancelled = true;
    };
  }, [contentId]);

  async function requestSuggestion() {
    setBusy(true);
    setStatus('');

    const response = await fetch('/api/admin/ai/write?stream=1', {
      method: 'POST',
      headers: {
        'Accept': 'text/event-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(buildAiWritingRequest(action, sourceText)),
    });

    if (response.ok && response.body && response.headers.get('content-type')?.startsWith('text/event-stream')) {
      const streamedText = await readSuggestionStream(response.body, (text) => {
        setSuggestion(text);
      });
      setBusy(false);
      setSuggestion(streamedText);
      setStatus('建议已生成');
      return;
    }

    const body = await response.json().catch(() => ({ error: 'AI suggestion failed' }));
    setBusy(false);

    if (!response.ok) {
      setStatus(typeof body.error === 'string' ? body.error : 'AI suggestion failed');
      return;
    }

    setSuggestion(typeof body.text === 'string' ? body.text : '');
    setStatus('建议已生成');
  }

  async function generateAnalysis(kind: ContentAnalysisKind) {
    setBusy(true);
    setStatus('');

    const response = await fetch(
      `/api/admin/content/${encodeURIComponent(contentId)}/analysis/${kind}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    const body = await response.json().catch(() => ({ error: 'Analysis generation failed' }));
    setBusy(false);

    if (!response.ok) {
      setStatus(typeof body.error === 'string' ? body.error : 'Analysis generation failed');
      return;
    }

    setStatus(`${analysisLabel[kind]}已排队`);
  }

  async function copySuggestion() {
    if (!suggestion || !navigator.clipboard) {
      return;
    }

    await navigator.clipboard.writeText(suggestion);
    setStatus('已复制');
  }

  return (
    <aside className="content-ai-panel" aria-label="AI 助手">
      <div className="content-ai-panel__section">
        <div className="content-ai-panel__header">
          <h2>AI 助手</h2>
          <span>{sourceText.length} 字符</span>
        </div>

        <div className="content-ai-panel__controls">
          <label>
            <span>动作</span>
            <select
              value={action}
              onChange={(event) => setAction(event.currentTarget.value as AdminAiWritingAction)}
            >
              {adminAiWritingActions.map((value) => (
                <option key={value} value={value}>
                  {actionLabel[value]}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>应用到</span>
            <select
              value={target}
              onChange={(event) => setTarget(event.currentTarget.value as AiSuggestionTarget)}
            >
              {Object.entries(targetLabel).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" disabled={busy || sourceText.trim().length === 0} onClick={() => {
            void requestSuggestion();
          }}>
            生成
          </button>
        </div>

        {suggestion && (
          <div className="content-ai-panel__suggestion">
            <p>{suggestion}</p>
            <div className="content-ai-panel__actions">
              <button type="button" onClick={() => {
                void copySuggestion();
              }}>
                复制
              </button>
              <button type="button" onClick={() => onApplySuggestion(target, suggestion)}>
                应用
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="content-ai-panel__section">
        <div className="content-ai-panel__header">
          <h2>内容洞察</h2>
          <span>Analysis</span>
        </div>
        <div className="content-ai-panel__analysis-list">
          {analysisKinds.map((kind) => {
            const analysis = analyses[kind];
            const panelState = getAnalysisPanelState(analysis);

            return (
              <div
                className={`content-ai-panel__analysis content-ai-panel__analysis--${panelState.tone}`}
                key={kind}
              >
                <div>
                  <strong>{analysisLabel[kind]}</strong>
                  <span>{panelState.label}</span>
                </div>
                {panelState.canGenerate && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      void generateAnalysis(kind);
                    }}
                  >
                    生成
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {status && (
        <p className="content-ai-panel__status" role="status">
          {status}
        </p>
      )}
    </aside>
  );
}

function indexAnalyses(values: Array<SerializedAnalysis | null>) {
  return values.reduce<Record<string, SerializedAnalysis | null>>((result, analysis) => {
    if (analysis) {
      result[analysis.kind] = analysis;
    }

    return result;
  }, {});
}

async function readSuggestionStream(
  body: ReadableStream<Uint8Array>,
  onText: (text: string) => void,
): Promise<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }

    buffer += decoder.decode(value, { stream: true });
    const events = buffer.split('\n\n');
    buffer = events.pop() ?? '';

    for (const event of events) {
      const chunk = parseSuggestionEvent(event);
      if (!chunk) {
        continue;
      }

      text += chunk.textDelta;
      onText(text);
    }
  }

  return text;
}

function parseSuggestionEvent(event: string): { textDelta: string } | undefined {
  const dataLine = event.split(/\r?\n/).find((line) => line.startsWith('data:'));
  if (!dataLine) {
    return undefined;
  }

  const payload = JSON.parse(dataLine.slice('data:'.length).trim()) as {
    textDelta?: unknown;
  };
  return typeof payload.textDelta === 'string'
    ? { textDelta: payload.textDelta }
    : undefined;
}
