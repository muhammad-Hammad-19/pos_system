import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '@/app/App';
import { useAppStore } from '@/store/useAppStore';
import { applyDocumentLanguage } from '@/lib/i18n';
import { erpService } from '@/services/erpService';
import { createRequestId } from '@/lib/utils';
import { seedTestSampleWorkspace } from './testFixtures';

async function loginAsOwner(user: ReturnType<typeof userEvent.setup>) {
  const usernameInput = await screen.findByLabelText(/^Username/i);
  const passwordInput = screen.getByLabelText(/^Password/i);
  await user.clear(usernameInput);
  await user.type(usernameInput, 'owner');
  await user.type(passwordInput, 'demo123');
  await user.click(screen.getByRole('button', { name: /Log In/i }));
  await screen.findByText('Paid Sale');
}

describe('Batch F1 — Master Accounts', () => {
  beforeEach(async () => {
    await seedTestSampleWorkspace();
    window.location.hash = '#/';
    applyDocumentLanguage('en');
    useAppStore.setState({
      initialized: false,
      initializing: false,
      settings: null,
      unitSettings: null,
      session: null,
      sidebarCollapsed: false,
      mobileNavOpen: false,
      expandedGroup: null,
      toast: null,
    });
  });

  it('manages canonical contacts and converts an existing supplier to a Party on phone match confirmation', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    await user.click(screen.getByRole('button', { name: /Master Accounts/i }));
    await user.click(screen.getByRole('link', { name: /^Customers$/i }));

    // Existing customer Ali Bartan Store is listed, plus Party Ahmed Traders
    expect(await screen.findByText('Ali Bartan Store')).toBeInTheDocument();
    expect(screen.getByText('Ahmed Traders')).toBeInTheDocument();

    // Try adding a customer with Khan Metal Traders' normalized phone (+92 321 1234567 -> 03211234567)
    await user.type(screen.getByLabelText(/^Name \/ Business/i), 'Khan Metal Traders');
    await user.type(screen.getByLabelText(/^Phone/i), '+92 321 1234567');
    await user.click(screen.getByRole('button', { name: /^Save$/i }));

    // Dual-role confirmation modal opens
    expect(await screen.findByText('Existing Contact Found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Enable Party Role' }));

    // Khan Metal Traders now appears in Customers AND Parties without creating a duplicate ID
    await waitFor(() => {
      expect(screen.getByText('Khan Metal Traders')).toBeInTheDocument();
    });

    await user.click(screen.getByRole('link', { name: /^Parties$/i }));
    expect(await screen.findByText('Khan Metal Traders')).toBeInTheDocument();

    // Referenced record cannot be deleted via service
    const contactsRes = await erpService.listContacts('party');
    expect(contactsRes.ok).toBe(true);
    if (contactsRes.ok) {
      const khan = contactsRes.data.find((c) => c.name === 'Khan Metal Traders');
      expect(khan).toBeDefined();
      const delRes = await erpService.deleteContact(khan!.id, { requestId: createRequestId() });
      expect(delRes.ok).toBe(false);
    }
  });

  it('creates a product with auto SKU, unique barcode validation, and package sizes', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    await user.click(screen.getByRole('button', { name: /Master Accounts/i }));
    await user.click(screen.getByRole('link', { name: /^Products$/i }));

    expect(await screen.findByText('Iron Karahi')).toBeInTheDocument();

    // Attempt duplicate barcode BT-101
    await user.type(screen.getByLabelText(/^Product name\s*\*?$/i), 'Steel Bowl');
    const barcodeInput = screen.getByLabelText(/^Barcode/i);
    await user.clear(barcodeInput);
    await user.type(barcodeInput, 'BT-101');
    await user.click(screen.getByRole('button', { name: /^Save$/i }));

    expect(
      await screen.findByText(/Barcode or SKU already exists on another product/i),
    ).toBeInTheDocument();

    // Generate unique barcode (BT-109) and save
    await user.click(screen.getByRole('button', { name: /^Generate$/i }));
    await user.selectOptions(screen.getByLabelText(/^Measurement category/i), 'Count');
    await user.selectOptions(screen.getByLabelText(/^Stock unit/i), 'Piece');
    await user.type(screen.getByLabelText(/^Purchase rate/i), '50');
    await user.type(screen.getByLabelText(/^Wholesale price/i), '75');
    await user.type(screen.getByLabelText(/^Retail price/i), '90');
    await user.click(screen.getByRole('button', { name: /^Save$/i }));

    expect(await screen.findByText('Steel Bowl')).toBeInTheDocument();
  });

  it('saves selected Units of Measurement and manages Employees', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    await user.click(screen.getByRole('button', { name: /Master Accounts/i }));
    await user.click(screen.getByRole('link', { name: /^Units of Measurement$/i }));

    await user.click(await screen.findByLabelText('Selected units only'));
    await user.click(screen.getByRole('button', { name: 'Save units' }));
    expect(await screen.findByText('Units of measurement saved.')).toBeInTheDocument();

    // Employees CRUD
    await user.click(screen.getByRole('link', { name: /^Employees$/i }));
    expect(await screen.findByText('Bilal')).toBeInTheDocument();
    await user.type(screen.getByLabelText(/^Staff name/i), 'Usman');
    await user.type(screen.getByLabelText(/^Designation/i), 'Warehouse Helper');
    await user.clear(screen.getByLabelText(/^Agreed salary/i));
    await user.type(screen.getByLabelText(/^Agreed salary/i), '25000');
    await user.click(screen.getByRole('button', { name: /^Save$/i }));

    expect(await screen.findByText('Usman')).toBeInTheDocument();
  });

  it('imports products atomically via Bulk Import and rejects duplicates on retry', async () => {
    const user = userEvent.setup();
    render(<App />);
    await loginAsOwner(user);

    const res = await erpService.bulkImportProducts(
      [
        {
          rowNumber: 2,
          name: 'Copper Jug',
          nameUr: 'تانبے کا جگ',
          category: 'Cookware',
          unit: 'Piece',
          openingQty: '5',
          minStock: '1',
          cost: '1200',
          wholesale: '1500',
          retail: '1800',
        },
      ],
      { requestId: 'bulk-test-1' },
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.importedCount).toBe(1);
      expect(res.data.products[0]?.sku).toBe('BT-109');
    }

    // Same payload + same requestId returns prior idempotent result without duplicating
    const retrySame = await erpService.bulkImportProducts(
      [
        {
          rowNumber: 2,
          name: 'Copper Jug',
          nameUr: 'تانبے کا جگ',
          category: 'Cookware',
          unit: 'Piece',
          openingQty: '5',
          minStock: '1',
          cost: '1200',
          wholesale: '1500',
          retail: '1800',
        },
      ],
      { requestId: 'bulk-test-1' },
    );
    expect(retrySame.ok).toBe(true);

    // Different requestId with duplicate product name + unit is rejected
    const dupRes = await erpService.bulkImportProducts(
      [
        {
          rowNumber: 2,
          name: 'Copper Jug',
          nameUr: '',
          category: 'Cookware',
          unit: 'Piece',
          openingQty: '2',
          minStock: '1',
          cost: '1200',
          wholesale: '1500',
          retail: '1800',
        },
      ],
      { requestId: 'bulk-test-2' },
    );
    expect(dupRes.ok).toBe(false);
  });
});
