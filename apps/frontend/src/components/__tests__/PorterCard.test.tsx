import { describe, it, expect, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import PorterCard from '../PorterCard';
import { server } from '../../test/server';
import { renderWithProviders } from '../../test/renderWithProviders';

const DATE = '2026-12-05';

function porterApi(initial: number | null) {
  const saves: unknown[] = [];
  let amount = initial;
  server.use(
    http.get('*/api/supply/porter', () =>
      HttpResponse.json({ orderDate: DATE, amount, recordedByName: amount === null ? null : 'Staff', recordedAt: null }),
    ),
    http.put('*/api/supply/porter', async ({ request }) => {
      const body = (await request.json()) as { orderDate: string; amount: number };
      saves.push(body);
      amount = body.amount === 0 ? null : body.amount;
      return HttpResponse.json({ orderDate: DATE, amount, recordedByName: 'Staff', recordedAt: null });
    }),
  );
  return saves;
}

function setup() {
  const onSaved = vi.fn();
  const onError = vi.fn();
  renderWithProviders(<PorterCard date={DATE} onSaved={onSaved} onError={onError} />);
  return { onSaved, onError, user: userEvent.setup() };
}

describe('PorterCard', () => {
  it('saves the porter amount for the day', async () => {
    const saves = porterApi(null);
    const { onSaved, user } = setup();
    await user.type(screen.getByTestId('porter-input'), '200');
    await user.click(screen.getByRole('button', { name: 'Save Porter' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Porter ₹200 saved'));
    expect(saves).toEqual([{ orderDate: DATE, amount: 200 }]);
    expect(await screen.findByTestId('porter-saved')).toHaveTextContent('Saved ₹200');
  });

  it('shows the saved amount and clears it when emptied', async () => {
    const saves = porterApi(150);
    const { onSaved, user } = setup();
    const input = screen.getByTestId('porter-input');
    await waitFor(() => expect(input).toHaveValue(150));
    await user.clear(input);
    await user.click(screen.getByRole('button', { name: 'Update Porter' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith('Porter charge cleared'));
    expect(saves).toEqual([{ orderDate: DATE, amount: 0 }]);
  });

  it('blocks an implausible amount', async () => {
    porterApi(null);
    const { user } = setup();
    await user.type(screen.getByTestId('porter-input'), '9000');
    expect(screen.getByRole('button', { name: 'Save Porter' })).toBeDisabled();
    expect(screen.getByText('Enter an amount between ₹0 and ₹5,000')).toBeInTheDocument();
  });

  it('reports a failed save', async () => {
    porterApi(null);
    server.use(http.put('*/api/supply/porter', () => HttpResponse.json({ error: 'x' }, { status: 500 })));
    const { onError, user } = setup();
    await user.type(screen.getByTestId('porter-input'), '200');
    await user.click(screen.getByRole('button', { name: 'Save Porter' }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith('Failed to save porter charge'));
  });
});
