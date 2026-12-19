import type {
  AppSettings,
  AuditCase,
  AuditFieldChange,
  AuditLogCategory,
  AuditLogEntry,
  AuditSnapshot,
  MaterialCatalogItem,
} from '../types/audit';

export const DEFAULT_APP_SETTINGS: AppSettings = {
  currentOperator: 'Maria Gestora',
  defaultReviewDays: 3,
  rovToleranceMm: 0.01,
  weightAlertPercent: 2,
  importedLeadTimeAlertDays: 30,
  defaultEndClient: 'Petrobras',
  emailSignature: 'Maria Gestora — Gestão de Materiais · Tequali',
};

export function diffFields<T extends Record<string, unknown>>(
  before: T,
  after: T,
  labels: Partial<Record<keyof T, string>>
): AuditFieldChange[] {
  const changes: AuditFieldChange[] = [];
  const keys = Object.keys(labels) as Array<keyof T>;
  for (const key of keys) {
    const prevVal = before[key];
    const nextVal = after[key];
    const prevStr = formatValue(prevVal);
    const nextStr = formatValue(nextVal);
    if (prevStr !== nextStr) {
      changes.push({
        field: labels[key] || String(key),
        before: prevStr,
        after: nextStr,
      });
    }
  }
  return changes;
}

function formatValue(val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'boolean') return val ? 'Sim' : 'Não';
  return String(val);
}

export function serializeSnapshot(snapshot: AuditSnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseSnapshot(
  raw: string | undefined,
  fallbackSettings: AppSettings,
  fallbackCatalog: MaterialCatalogItem[]
): AuditSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    // Compatibilidade com snapshots antigos (array direto de AuditCase)
    if (Array.isArray(parsed) && parsed.length > 0) {
      return {
        cases: parsed as AuditCase[],
        settings: fallbackSettings,
        catalog: fallbackCatalog,
      };
    }
    if (
      parsed &&
      typeof parsed === 'object' &&
      'cases' in parsed &&
      Array.isArray((parsed as AuditSnapshot).cases)
    ) {
      const snap = parsed as Partial<AuditSnapshot>;
      return {
        cases: snap.cases || [],
        settings: snap.settings ? { ...fallbackSettings, ...snap.settings } : fallbackSettings,
        catalog: Array.isArray(snap.catalog) ? snap.catalog : fallbackCatalog,
      };
    }
  } catch {
    return null;
  }
  return null;
}

export function getLogCategoryLabel(cat?: AuditLogCategory): string {
  switch (cat) {
    case 'configuracao':
      return 'Configuração';
    case 'importacao':
      return 'Importação';
    case 'projeto':
      return 'Projeto';
    case 'material':
      return 'Material / BOM';
    case 'tdp':
      return 'TDP';
    case 'pendencia':
      return 'TQ / RNC / Add';
    case 'pasta_quente':
      return 'Pasta quente';
    case 'documento':
      return 'Documento';
    case 'rollback':
      return 'Rollback';
    default:
      return 'Sistema';
  }
}

export interface LogFilterOptions {
  query?: string;
  category?: AuditLogCategory | 'todos';
  actor?: string;
  onlyReversible?: boolean;
}

export function filterAuditLog(
  entries: AuditLogEntry[],
  opts: LogFilterOptions
): AuditLogEntry[] {
  const q = (opts.query || '').trim().toLowerCase();
  return entries.filter((entry) => {
    if (opts.category && opts.category !== 'todos' && (entry.category || 'documento') !== opts.category) {
      return false;
    }
    if (opts.actor && opts.actor !== 'todos' && entry.actor !== opts.actor) {
      return false;
    }
    if (opts.onlyReversible && !(entry.canRestore && entry.snapshotJson)) {
      return false;
    }
    if (q) {
      const fieldsText = (entry.changes || [])
        .map((c) => `${c.field} ${c.before} ${c.after}`)
        .join(' ');
      const haystack = `${entry.timestamp} ${entry.actor} ${entry.poCode} ${entry.action} ${entry.detail} ${fieldsText}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}
