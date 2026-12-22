import type { AdminApi } from '@/lib/api';
import type { AdminEntry, EntryFilters } from '@/lib/api/types';
import { toChallengeInput } from '@/lib/format';
import { CATEGORY_LABELS, ENTRY_STATUS_LABELS, type Translate } from '@/lib/labels';
import { verdictSummary } from './filters';

/** Every entry that matches, read page by page. All or nothing: any failure rejects. */
export async function fetchAllEntries(api: AdminApi, filters: EntryFilters): Promise<AdminEntry[]> {
  const entries = new Map<string, AdminEntry>();
  let cursor: string | undefined;
  for (;;) {
    const page = await api.listEntries({ ...filters, cursor });
    if (page.length === 0) return [...entries.values()];
    for (const entry of page) {
      // An API older than the cursor answers with its first page every time.
      if (entries.has(entry.id)) throw new Error('GET /admin/entries ignored the cursor');
      entries.set(entry.id, entry);
      cursor = entry.id;
    }
  }
}

const HEADER = [
  'common.date',
  'entries.time',
  'common.member',
  'common.category',
  'common.status',
  'entries.entryTitle',
  'entries.note',
  'entries.place',
  'entries.aiVerdict',
  'entries.aiReason',
];

function csvCell(value: string): string {
  // Guards inside the text too: with a `;` list separator only a line's first field starts with its quote, so a `;` or a line break in a note starts a new cell, and "Text to Columns" splits those again at commas.
  const safe = value.replace(/(^|[;,\t\r\n])([\s"]*)(?=[=+\-@\uFF1D\uFF0B\uFF0D\uFF20])/g, "$1$2'");
  return `"${safe.replaceAll('"', '""')}"`;
}

/** The whole file, in the language of `t`. The BOM makes Excel read it as UTF-8. */
export function entriesToCsv(entries: AdminEntry[], t: Translate): string {
  const rows = entries.map((entry) => [
    entry.localDate,
    toChallengeInput(entry.takenAt).slice(-5),
    entry.user.displayName,
    entry.categories.map((category) => t(CATEGORY_LABELS[category])).join(', '),
    t(ENTRY_STATUS_LABELS[entry.status]),
    entry.title ?? '',
    entry.note ?? '',
    entry.placeName ?? '',
    verdictSummary(entry.verdict, t),
    entry.verdict?.reason ?? '',
  ]);
  return `\uFEFF${[HEADER.map((key) => t(key)), ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`;
}

export function downloadCsv(filename: string, csv: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Safari can cancel the download when the URL is revoked at once.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
