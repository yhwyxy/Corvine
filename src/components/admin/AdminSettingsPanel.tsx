import * as React from 'react';
import type {
  SettingsDiagnostics,
  SiteSettings,
  ThemeMode,
} from '../../lib/settings/site-settings.ts';

export interface AdminSettingsPanelProps {
  initialSettings: SiteSettings;
  diagnostics: SettingsDiagnostics;
  endpoint: string;
}

const THEME_OPTIONS: ThemeMode[] = ['system', 'light', 'dark'];
const THEME_LABELS: Record<ThemeMode, string> = {
  system: '跟随系统',
  light: '浅色',
  dark: '深色',
};
const SETTINGS_ENDPOINT = '/api/admin/settings';

type SaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export default function AdminSettingsPanel({
  initialSettings,
  diagnostics: initialDiagnostics,
  endpoint = SETTINGS_ENDPOINT,
}: AdminSettingsPanelProps) {
  const [settings, setSettings] = React.useState(initialSettings);
  const [diagnostics, setDiagnostics] = React.useState(initialDiagnostics);
  const [status, setStatus] = React.useState<SaveStatus>('idle');
  const [error, setError] = React.useState('');

  function markDirty() {
    setStatus((current) => (current === 'saved' ? 'idle' : current));
  }

  function updateSiteName(value: string) {
    setSettings((prev) => ({ ...prev, siteName: value }));
    markDirty();
  }

  function updateSiteDescription(value: string) {
    setSettings((prev) => ({ ...prev, siteDescription: value }));
    markDirty();
  }

  function updateThemeMode(value: ThemeMode) {
    setSettings((prev) => ({
      ...prev,
      theme: { ...prev.theme, mode: value },
    }));
    markDirty();
  }

  function updateAccentColor(value: string) {
    setSettings((prev) => ({
      ...prev,
      theme: { ...prev.theme, accentColor: value },
    }));
    markDirty();
  }

  function updateRumEnabled(value: boolean) {
    setSettings((prev) => ({
      ...prev,
      observability: { ...prev.observability, rumEnabled: value },
    }));
    markDirty();
  }

  async function saveSettings(event: React.SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setStatus('saving');
    setError('');

    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(settings),
      });

      const body = (await response.json().catch(() => null)) as
        | { settings: SiteSettings; diagnostics: SettingsDiagnostics }
        | { error: string; issues?: SettingsDiagnostics['issues'] }
        | null;

      if (!response.ok || !body || 'error' in body) {
        setStatus('error');
        setError((body && 'error' in body ? body.error : null) ?? `保存失败：${response.status}`);
        if (body && 'issues' in body && body.issues) {
          setDiagnostics({ status: 'error', issues: body.issues });
        }
        return;
      }

      setSettings(body.settings);
      setDiagnostics(body.diagnostics);
      setStatus('saved');
    } catch {
      setStatus('error');
      setError('保存失败：网络错误');
    }
  }

  return (
    <section className="admin-settings">
      <header className="admin-settings__header">
        <div>
          <p className="admin-settings__eyebrow">站点运维</p>
          <h1 className="admin-settings__title">站点设置</h1>
        </div>
        <a className="admin-settings__back" href="/admin/operations/">
          返回运维
        </a>
      </header>

      {diagnostics.status === 'error' && (
        <ul className="admin-settings__issues" aria-live="polite">
          {diagnostics.issues.map((issue) => (
            <li key={issue.field} className="admin-settings__issue">
              {issue.field}：{issue.message}
            </li>
          ))}
        </ul>
      )}

      {status === 'error' && (
        <p className="admin-settings__error" role="alert">
          {error}
        </p>
      )}
      {status === 'saved' && (
        <p className="admin-settings__saved" role="status">
          设置已保存。
        </p>
      )}

      <form className="admin-settings__form" onSubmit={saveSettings}>
        <label className="admin-settings__field">
          <span className="admin-settings__label">站点名称</span>
          <input
            className="admin-settings__input"
            type="text"
            value={settings.siteName}
            onChange={(event) => updateSiteName(event.target.value)}
            maxLength={120}
          />
        </label>

        <label className="admin-settings__field">
          <span className="admin-settings__label">站点描述</span>
          <textarea
            className="admin-settings__textarea"
            value={settings.siteDescription}
            onChange={(event) => updateSiteDescription(event.target.value)}
            rows={3}
            maxLength={200}
          />
        </label>

        <div className="admin-settings__row">
          <label className="admin-settings__field">
            <span className="admin-settings__label">主题模式</span>
            <select
              className="admin-settings__select"
              value={settings.theme.mode}
              onChange={(event) => updateThemeMode(event.target.value as ThemeMode)}
            >
              {THEME_OPTIONS.map((mode) => (
                <option key={mode} value={mode}>
                  {THEME_LABELS[mode]}
                </option>
              ))}
            </select>
          </label>

          <label className="admin-settings__field">
            <span className="admin-settings__label">主题色</span>
            <input
              className="admin-settings__color"
              type="color"
              value={settings.theme.accentColor}
              onChange={(event) => updateAccentColor(event.target.value)}
            />
          </label>
        </div>

        <label className="admin-settings__toggle">
          <input
            type="checkbox"
            checked={settings.observability.rumEnabled}
            onChange={(event) => updateRumEnabled(event.target.checked)}
          />
          <span>启用真实用户监控（RUM）</span>
        </label>

        <div className="admin-settings__actions">
          <button
            className="admin-settings__submit"
            type="submit"
            disabled={status === 'saving'}
          >
            {status === 'saving' ? '保存中…' : '保存设置'}
          </button>
        </div>
      </form>
    </section>
  );
}
