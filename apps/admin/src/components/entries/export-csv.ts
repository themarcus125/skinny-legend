import type { AdminApi } from '@/lib/api';
import type { AdminEntry, EntryFilters } from '@/lib/api/types';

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
