import { useState } from 'react';
import { fireEvent, render, screen, within, cleanup, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AddressPicker from '@/components/customer/AddressPicker';
import { CustomerAddressDialog } from '@/components/admin/CustomerAddressDialog';
import type { CustomerAddress } from '@/hooks/useCustomerAddresses';

const state = vi.hoisted(() => ({ addresses: [] as CustomerAddress[], create: vi.fn(), update: vi.fn() }));
vi.mock('@/hooks/useAuth', () => ({ useAuth: () => ({ user: { id: 'customer' } }) }));
vi.mock('@/hooks/useCustomerAddresses', () => ({ useCustomerAddresses: () => ({ data: state.addresses, isLoading: false, create: { mutate: state.create }, update: { mutate: state.update } }) }));
afterEach(cleanup);
beforeEach(() => { state.addresses = []; state.create.mockReset(); state.update.mockReset(); });
const address = (id: string, type: string) => ({ id, address_type: type, label: id, contact_name: 'Test Customer', line1: '1 Test Street', city: 'Johannesburg', province: 'Gauteng', postal_code: '2000', phone: '0111234567', email: 'test@example.com' } as CustomerAddress);

function Picker({ type = 'billing' }: { type?: 'delivery' | 'billing' }) {
  const [selected, select] = useState<CustomerAddress | null>(null);
  return <><AddressPicker addressType={type} selectedId={selected?.id} onSelect={select} /><output>{selected?.line1 ?? 'Not selected'}</output></>;
}

describe('saved address picker', () => {
  it('creates a billing address from the billing picker and selects it after refetch', async () => {
    const view = render(<Picker />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a saved address' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('combobox')).toHaveTextContent('Billing');
    const fields: Record<string, string> = { 'Contact name *': 'Test Customer', 'Phone *': '0111234567', 'Email *': 'test@example.com', 'Address line 1 *': '1 Test Street', 'City *': 'Johannesburg', 'Province *': 'Gauteng', 'Postal code *': '2000' };
    for (const [label, value] of Object.entries(fields)) {
      const input = within(dialog).getByText(label, { exact: true }).parentElement!.querySelector('input')!;
      fireEvent.change(input, { target: { value } });
    }
    state.create.mockImplementation((input, options) => { state.addresses = [{ ...address('new-billing', 'billing'), ...input }]; options.onSuccess(); });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save address' }));
    expect(state.create.mock.calls[0][0].address_type).toBe('billing');
    view.rerender(<Picker />);
    await waitFor(() => expect(screen.getByRole('radio')).toBeChecked());
    expect(screen.getByRole('status')).toHaveTextContent('1 Test Street');
  });
  it('keeps delivery as the default outside the billing picker', () => {
    render(<Picker type="delivery" />);
    fireEvent.click(screen.getByRole('button', { name: 'Add a saved address' }));
    expect(screen.getByRole('combobox')).toHaveTextContent('Delivery');
  });
  it('keeps the saved type when editing an address', () => {
    render(<CustomerAddressDialog open onOpenChange={() => {}} customerProfileId="customer" initial={address('saved', 'both')} defaultAddressType="billing" />);
    expect(screen.getByRole('combobox')).toHaveTextContent('Delivery & Billing');
  });
  it('selects the billing radio rather than the delivery copy of a shared address', () => {
    state.addresses = [address('shared', 'both'), address('other', 'both')];
    render(<><section aria-label="Delivery"><Picker type="delivery" /></section><section aria-label="Billing"><Picker /></section></>);
    const billing = within(screen.getByRole('region', { name: 'Billing' }));
    fireEvent.click(billing.getByText('shared', { exact: true }));
    expect(billing.getByRole('radio', { name: /shared/ })).toBeChecked();
    expect(within(screen.getByRole('region', { name: 'Delivery' })).getByRole('radio', { name: /shared/ })).not.toBeChecked();
  });
});
