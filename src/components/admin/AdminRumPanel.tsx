import * as React from 'react';
import type { RumOperationsModel } from '../../lib/performance/rum-operations.ts';

export default function AdminRumPanel({ initialModel }: { initialModel: RumOperationsModel }) {
  const [model, setModel] = React.useState(initialModel);
  const [path, setPath] = React.useState(model.filters.path ?? '');
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'error'>('idle');

  async function refresh(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setStatus('loading');
    const url = new URL(model.endpoint, window.location.origin);
    if (path.trim()) {
      url.searchParams.set('path', path.trim());
    }
    const response = await fetch(url, { headers: { Accept: 'application/json' } });
    const body = await response.json().catch(() => undefined);

    if (!response.ok || !body?.model) {
      setStatus('error');
      return;
    }

    setModel(body.model);
    setStatus('idle');
  }

  return (
    <section className="admin-rum">
      <header className="admin-rum__header">
        <p className="admin-rum__eyebrow">Operations</p>
        <h1 className="admin-rum__title">{model.title}</h1>
      </header>
      <form className="admin-rum__filters" onSubmit={(event) => void refresh(event)}>
        <label className="admin-rum__field">
          <span>Path</span>
          <input value={path} onChange={(event) => setPath(event.currentTarget.value)} placeholder="/blog/example/" />
        </label>
        <button className="admin-rum__button" type="submit">刷新</button>
      </form>
      <div className={`admin-rum__status admin-rum__status--${model.status}`}>
        {model.status} · {model.totalCount} metrics
      </div>
      {status === 'error' && <p className="admin-rum__error">RUM 数据加载失败。</p>}
      <ul className="admin-rum__alerts">
        {model.alerts.map((alert) => (
          <li key={`${alert.metric}:${alert.level}`}>{alert.level}: {alert.message}</li>
        ))}
      </ul>
      <table className="admin-rum__table">
        <thead>
          <tr>
            <th>Metric</th>
            <th>Count</th>
            <th>Average</th>
            <th>Health</th>
          </tr>
        </thead>
        <tbody>
          {model.metrics.map((metric) => (
            <tr key={metric.name}>
              <td>{metric.name}</td>
              <td>{metric.count}</td>
              <td>{metric.averageValue.toFixed(2)}</td>
              <td>{metric.health}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
