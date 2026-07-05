import { eq } from 'drizzle-orm';
import type { ContentDatabase } from '../db/client.ts';
import * as schema from '../db/schema.ts';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface SiteSettings {
  siteName: string;
  siteDescription: string;
  theme: {
    mode: ThemeMode | string;
    accentColor: string;
  };
  observability: {
    rumEnabled: boolean;
  };
}

export interface SettingsIssue {
  field: string;
  message: string;
}

export interface SettingsDiagnostics {
  status: 'ok' | 'error';
  issues: SettingsIssue[];
}

export interface SiteSettingsServiceOptions {
  now?: () => Date;
}

export const defaultSiteSettings: SiteSettings = {
  siteName: 'Corvine',
  siteDescription: 'Corvine keeps public reading light and private drafting separate.',
  theme: {
    mode: 'system',
    accentColor: '#3f6f5f',
  },
  observability: {
    rumEnabled: false,
  },
};

const settingsKey = 'site';

export function canonicalizeSiteSettings(input: unknown): SiteSettings {
  const record = isRecord(input) ? input : {};
  const theme = isRecord(record.theme) ? record.theme : {};
  const observability = isRecord(record.observability) ? record.observability : {};

  return {
    siteName: readString(record.siteName, defaultSiteSettings.siteName).trim(),
    siteDescription: readString(record.siteDescription, defaultSiteSettings.siteDescription).trim(),
    theme: {
      mode: readString(theme.mode, defaultSiteSettings.theme.mode),
      accentColor: readString(theme.accentColor, defaultSiteSettings.theme.accentColor).trim(),
    },
    observability: {
      rumEnabled: typeof observability.rumEnabled === 'boolean'
        ? observability.rumEnabled
        : defaultSiteSettings.observability.rumEnabled,
    },
  };
}

export function validateSiteSettings(settings: SiteSettings): SettingsIssue[] {
  const issues: SettingsIssue[] = [];

  if (!settings.siteName) {
    issues.push({ field: 'siteName', message: 'Site name is required' });
  }

  if (settings.siteDescription.length > 180) {
    issues.push({
      field: 'siteDescription',
      message: 'Site description must be 180 characters or fewer',
    });
  }

  if (!['system', 'light', 'dark'].includes(settings.theme.mode)) {
    issues.push({ field: 'theme.mode', message: 'Theme mode must be system, light, or dark' });
  }

  if (!/^#[0-9a-fA-F]{6}$/.test(settings.theme.accentColor)) {
    issues.push({
      field: 'theme.accentColor',
      message: 'Accent color must be a 6-digit hex color',
    });
  }

  return issues;
}

export function diagnoseSiteSettings(settings: SiteSettings): SettingsDiagnostics {
  const issues = validateSiteSettings(settings);
  return { status: issues.length === 0 ? 'ok' : 'error', issues };
}

export function createSiteSettingsService(
  database: ContentDatabase,
  options: SiteSettingsServiceOptions = {},
) {
  const now = options.now ?? (() => new Date());

  return {
    async getSettings(): Promise<SiteSettings> {
      const row = await database.db.query.siteSettings.findFirst({
        where: eq(schema.siteSettings.key, settingsKey),
      });

      return canonicalizeSiteSettings(row ? JSON.parse(row.valueJson) : defaultSiteSettings);
    },
    async updateSettings(input: unknown): Promise<SiteSettings> {
      const settings = canonicalizeSiteSettings(input);
      const issues = validateSiteSettings(settings);

      if (issues.length > 0) {
        throw new SiteSettingsValidationError(issues);
      }

      await database.db
        .insert(schema.siteSettings)
        .values({
          key: settingsKey,
          valueJson: JSON.stringify(settings),
          updatedAt: now().toISOString(),
        })
        .onConflictDoUpdate({
          target: schema.siteSettings.key,
          set: {
            valueJson: JSON.stringify(settings),
            updatedAt: now().toISOString(),
          },
        });

      return settings;
    },
  };
}

export class SiteSettingsValidationError extends Error {
  readonly issues: SettingsIssue[];

  constructor(issues: SettingsIssue[]) {
    super('Site settings are invalid');
    this.name = 'SiteSettingsValidationError';
    this.issues = issues;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}
