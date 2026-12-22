import { act, fireEvent, render, screen, waitFor } from '@/test/intl';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api';
import { MockAdminApi } from '@/lib/api/mock';
import { AuthContext, type AuthState } from '@/lib/auth/auth-context';
import EntriesPage from './page';

const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:csv');
const downloads: string[] = [];

beforeEach(() => {
  createObjectURL.mockClear();
  downloads.length = 0;
  Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }); // jsdom has neither
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function renderPage() {
  const api = new MockAdminApi();
  const listEntries = vi.spyOn(api, 'listEntries');
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const auth: AuthState = {
    status: 'signed-in',
    user: null,
    error: null,
    hasFirebaseUser: true,
    api,
    signIn: vi.fn(),
    signOutUser: vi.fn(),
  };
  render(
    <QueryClientProvider client={client}>
      <AuthContext.Provider value={auth}>
        <EntriesPage />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return { listEntries, client };
}

const exportButton = () => screen.getByTestId('entry-export');
const setFrom = (value: string) => fireEvent.change(document.getElementById('filter-from')!, { target: { value } });

describe('entries export', () => {
  it('downloads the entries that match the filters set at the click', async () => {
    const { listEntries } = renderPage();
    const all = (await screen.findAllByTestId('entry-row')).length;
    setFrom('2026-09-12');
    await waitFor(() => expect(screen.getAllByTestId('entry-row').length).toBeLessThan(all));
    const shown = screen.getAllByTestId('entry-row');

    fireEvent.click(exportButton());
    await waitFor(() => expect(exportButton()).toHaveTextContent('Đang xuất…'));
    expect(exportButton()).toBeDisabled();
    // A filter change while the export runs must not reach the file.
    setFrom('');
    await waitFor(() => expect(downloads).toHaveLength(1));

    // The table never sends a cursor key, so these are the export's own calls.
    expect(listEntries.mock.calls.map(([filters]) => filters).filter((filters) => 'cursor' in filters)).toEqual([
      { from: '2026-09-12', cursor: undefined },
      { from: '2026-09-12', cursor: shown.at(-1)!.dataset.entryId },
    ]);
    expect(downloads[0]).toMatch(/^entries-\d{4}-\d{2}-\d{2}\.csv$/);
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const csv = await createObjectURL.mock.calls[0]![0].text();
    expect(csv.split('\r\n')).toHaveLength(1 + shown.length);
    await waitFor(() => expect(exportButton()).toBeEnabled());
    expect(exportButton()).toHaveTextContent('Xuất CSV');
  });

  it('is disabled while the list loads and when nothing matches', async () => {
    renderPage();
    expect(exportButton()).toBeDisabled();
    await screen.findAllByTestId('entry-row');
    expect(exportButton()).toBeEnabled();
    setFrom('2099-01-01');
    await screen.findByText('Không có mục ghi nào khớp bộ lọc.');
    expect(exportButton()).toBeDisabled();
  });

  it('is disabled when a refetch fails, although the old rows are still cached', async () => {
    const { listEntries, client } = renderPage();
    await screen.findAllByTestId('entry-row');
    listEntries.mockRejectedValueOnce(new ApiError(500, 'internal', 'boom'));
    await act(() => client.invalidateQueries({ queryKey: ['admin', 'entries'] }));
    await screen.findByRole('alert');
    expect(exportButton()).toBeDisabled();
  });

  it('says why a failed export failed, downloads nothing and can be tried again', async () => {
    const toastError = vi.spyOn(toast, 'error');
    const { listEntries } = renderPage();
    await screen.findAllByTestId('entry-row');
    listEntries.mockRejectedValueOnce(new ApiError(403, 'forbidden', 'Admins only'));
    fireEvent.click(exportButton());
    await waitFor(() => expect(toastError).toHaveBeenCalledWith('Tài khoản này không có quyền quản trị.'));
    expect(createObjectURL).not.toHaveBeenCalled();
    await waitFor(() => expect(exportButton()).toBeEnabled());
  });
});
