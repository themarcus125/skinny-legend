import { describe, expect, it, vi } from 'vitest';
import { ApiError, describeError, type AdminApi } from '@/lib/api';
import type { AdminEntry, EntryFilters } from '@/lib/api/types';
import { fetchAllEntries } from './export-csv';

const rows = (...ids: string[]) => ids.map((id) => ({ id }) as AdminEntry);
const stub = () => vi.fn<(filters: EntryFilters) => Promise<AdminEntry[]>>();
const asApi = (listEntries: ReturnType<typeof stub>) => ({ listEntries }) as unknown as AdminApi;

describe('fetchAllEntries', () => {
  it('joins the pages in order, passing the filters and the last id until a page is empty', async () => {
    const listEntries = stub()
      .mockResolvedValueOnce(rows('e-1', 'e-2'))
      .mockResolvedValueOnce(rows('e-3'))
      .mockResolvedValueOnce([]);
    const filters = { user: 'u-1', status: 'confirmed' } as const;
    await expect(fetchAllEntries(asApi(listEntries), filters)).resolves.toEqual(rows('e-1', 'e-2', 'e-3'));
    expect(listEntries.mock.calls).toEqual([
      [{ ...filters, cursor: undefined }],
      [{ ...filters, cursor: 'e-2' }],
      [{ ...filters, cursor: 'e-3' }],
    ]);
  });

  it('rejects when a page repeats, which is an old API that ignores the cursor', async () => {
    const listEntries = stub().mockResolvedValue(rows('e-1', 'e-2'));
    const error = await fetchAllEntries(asApi(listEntries), {}).catch((err: unknown) => err);
    expect(error).toBeInstanceOf(Error);
    expect(describeError(error)).toBe('errors.fallback');
    expect(listEntries).toHaveBeenCalledTimes(2);
  });

  it('rejects with the API error of a later page', async () => {
    const listEntries = stub()
      .mockResolvedValueOnce(rows('e-1'))
      .mockRejectedValueOnce(new ApiError(403, 'forbidden', 'Admins only'));
    await expect(fetchAllEntries(asApi(listEntries), {})).rejects.toMatchObject({ code: 'forbidden' });
  });
});
