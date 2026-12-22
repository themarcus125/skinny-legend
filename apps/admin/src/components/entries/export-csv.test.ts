import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, describeError, type AdminApi } from '@/lib/api';
import type { AdminEntry, EntryFilters } from '@/lib/api/types';
import { translator } from '@/test/intl';
import { downloadCsv, entriesToCsv, fetchAllEntries } from './export-csv';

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

const ENTRY: AdminEntry = {
  id: 'e-1',
  userId: 'u-1',
  photoUrl: null,
  thumbUrl: null,
  takenAt: '2026-09-09T23:30:00.000Z',
  localDate: '2026-09-10',
  status: 'confirmed',
  categories: ['exercise', 'group'],
  placeName: 'Tao Đàn',
  placeSource: 'manual',
  title: 'Chạy bộ',
  note: 'Cùng cả nhóm',
  createdAt: '2026-09-09T23:31:00.000Z',
  user: { id: 'u-1', displayName: 'Khoa' },
  lat: null,
  lng: null,
  verdict: { categories: ['exercise'], healthy: null, confidence: 0.84, reason: 'Giày chạy', model: 'm', failed: false },
};

/** The file's one data row, without the header. */
const row = (patch: Partial<AdminEntry>) => {
  const csv = entriesToCsv([{ ...ENTRY, ...patch }], translator('vi'));
  return csv.slice(csv.indexOf('\r\n') + 2);
};

describe('entriesToCsv', () => {
  it('writes the BOM, the Vietnamese header and one row per entry, on the challenge clock', () => {
    expect(entriesToCsv([ENTRY], translator('vi'))).toBe(
      '\uFEFF"Ngày","Thời gian","Thành viên","Hạng mục","Trạng thái","Tiêu đề","Ghi chú","Địa điểm","Nhận định AI","Lý do của AI"\r\n' +
        '"2026-09-10","06:30","Khoa","Thể thao, Hoạt động nhóm","Đã xác nhận","Chạy bộ","Cùng cả nhóm","Tao Đàn","Thể thao · 84%","Giày chạy"',
    );
  });

  it('follows the dashboard language', () => {
    expect(entriesToCsv([ENTRY], translator('en'))).toBe(
      '\uFEFF"Date","Time","Member","Category","Status","Title","Note","Place","AI verdict","AI reason"\r\n' +
        '"2026-09-10","06:30","Khoa","Exercise, Group activity","Confirmed","Chạy bộ","Cùng cả nhóm","Tao Đàn","Exercise · 84%","Giày chạy"',
    );
  });

  it('leaves a missing title, note, place and reason empty', () => {
    expect(row({ title: null, note: null, placeName: null, verdict: null })).toBe(
      '"2026-09-10","06:30","Khoa","Thể thao, Hoạt động nhóm","Đã xác nhận","","","","Không có",""',
    );
  });

  it('keeps a note with a comma, a quote and a line break in one cell', () => {
    expect(row({ note: 'Phở, "ít" béo\nngon' })).toContain(',"Phở, ""ít"" béo\nngon",');
  });

  it.each(['=', '+', '-', '@', '\uFF1D', '\uFF0B', '\uFF0D', '\uFF20'])(
    'disarms a leading %s, also after white space',
    (char) => {
      for (const space of ['', ' ', '\t']) {
        expect(row({ title: `${space}${char}1` })).toContain(`,"${space}'${char}1",`);
      }
    },
  );

  it.each([
    ['x;=1+1', `"x;'=1+1"`],
    ['x\n=1+1', `"x\n'=1+1"`],
    ['x\t=1+1', `"x\t'=1+1"`],
    ['x;"=1+1"', `"x;""'=1+1"""`],
    ['x\n,=1+1', `"x\n,'=1+1"`],
  ])('disarms a formula that another separator would move to its own cell: %j', (note, cell) => {
    expect(row({ note })).toContain(`,${cell},`);
  });

  it('leaves an operator in the middle of the text alone', () => {
    expect(row({ note: 'chạy 5-6 km, 1+1' })).toContain(',"chạy 5-6 km, 1+1",');
  });

  it('disarms every field that carries free text', () => {
    const f = '=1+1';
    expect(
      row({
        user: { id: 'u-1', displayName: f },
        title: f,
        note: f,
        placeName: f,
        verdict: { categories: [f], healthy: null, confidence: 0.5, reason: f, model: 'm', failed: false },
      }),
    ).toBe(
      `"2026-09-10","06:30","'=1+1","Thể thao, Hoạt động nhóm","Đã xác nhận","'=1+1","'=1+1","'=1+1","'=1+1 · 50%","'=1+1"`,
    );
  });
});

describe('downloadCsv', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('clicks a download link to a CSV blob and revokes its URL only later', () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:csv');
    const revokeObjectURL = vi.fn();
    Object.assign(URL, { createObjectURL, revokeObjectURL }); // jsdom has neither
    const clicked: string[][] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicked.push([this.href, this.download]);
    });

    downloadCsv('entries-2026-09-10.csv', 'a,b');

    expect(createObjectURL.mock.calls[0]?.[0]).toMatchObject({ type: 'text/csv', size: 3 });
    expect(clicked).toEqual([['blob:csv', 'entries-2026-09-10.csv']]);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:csv');
  });
});
