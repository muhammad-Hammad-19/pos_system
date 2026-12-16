import { describe, expect, it, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  HOME_SHORTCUTS,
  NAVIGATION_GROUPS,
  ROUTE_DEFINITIONS,
  isRouteAllowed,
} from '@shared/index';
import { App } from '@/app/App';
import { useAppStore } from '@/store/useAppStore';
import { applyDocumentLanguage } from '@/lib/i18n';
import { seedTestSampleWorkspace } from './testFixtures';

describe('Phase F0 Foundation', () => {
  beforeEach(async () => {
    await seedTestSampleWorkspace();
    window.location.hash = '#/';
    applyDocumentLanguage('en');
    useAppStore.setState({
      initialized: false,
      initializing: false,
      settings: null,
      session: null,
      sidebarCollapsed: false,
      mobileNavOpen: false,
      expandedGroup: null,
      toast: null,
    });
  });

  it('registers all V34 navigation groups, routes, and 11 home shortcuts', () => {
    expect(NAVIGATION_GROUPS).toHaveLength(8);
    const sidebarItems = NAVIGATION_GROUPS.flatMap((g) => g.items);
    expect(sidebarItems.length).toBe(55);
    expect(HOME_SHORTCUTS).toHaveLength(11);
    expect(Object.keys(ROUTE_DEFINITIONS).length).toBe(71);
  });

  it('logs in as owner, displays Home shortcuts, switches to Urdu RTL and persists before login', async () => {
    const user = userEvent.setup();
    render(<App />);

    // Renders login screen first
    const usernameInput = await screen.findByLabelText(/^Username/i);
    const passwordInput = screen.getByLabelText(/^Password/i);

    await user.clear(usernameInput);
    await user.type(usernameInput, 'owner');
    await user.type(passwordInput, 'demo123');
    await user.click(screen.getByRole('button', { name: /Log In/i }));

    // Home launcher appears with 11 shortcuts
    expect(await screen.findByText('Paid Sale')).toBeInTheDocument();
    expect(screen.getByText('Party Ledger')).toBeInTheDocument();

    // Navigate to Language & Settings via sidebar
    await user.click(screen.getByRole('button', { name: /Master Accounts/i }));
    await user.click(screen.getByRole('link', { name: /Language & Settings/i }));

    expect(await screen.findByText(/Offline Font Status/i)).toBeInTheDocument();

    // Switch language to Urdu and save
    const langSelect = screen.getByLabelText(/Application language/i);
    await user.selectOptions(langSelect, 'ur');
    await user.click(screen.getByRole('button', { name: /Save settings/i }));

    await waitFor(() => {
      expect(document.documentElement.dir).toBe('rtl');
      expect(document.documentElement.lang).toBe('ur');
    });

    // Logout and verify Login renders in Urdu RTL
    await user.click(screen.getByRole('button', { name: /لاگ آؤٹ/i }));
    expect(await screen.findByText('خوش آمدید')).toBeInTheDocument();
    expect(document.documentElement.dir).toBe('rtl');
  });

  it('enforces permission-aware navigation for limited demo user', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/^Username/i);
    const passwordInput = screen.getByLabelText(/^Password/i);

    await user.clear(usernameInput);
    await user.type(usernameInput, 'cashier');
    await user.type(passwordInput, 'demo123');
    await user.click(screen.getByRole('button', { name: /Log In/i }));

    // Cashier can see Paid Sale shortcut, but NOT Purchases or Chart of Accounts
    expect(await screen.findByText('Paid Sale')).toBeInTheDocument();
    expect(screen.queryByText('Purchases')).not.toBeInTheDocument();
    expect(screen.queryByText('Chart of Accounts')).not.toBeInTheDocument();

    // Route access helper denies admin-only and unassigned routes
    expect(
      isRouteAllowed({ isProtectedOwner: false, privileges: ['cashSale'] }, 'users'),
    ).toBe(false);
    expect(
      isRouteAllowed({ isProtectedOwner: false, privileges: ['cashSale'] }, 'cashSale'),
    ).toBe(true);
  });

  it('updates Company Profile business name and reflects it in header and Home', async () => {
    const user = userEvent.setup();
    render(<App />);

    const usernameInput = await screen.findByLabelText(/^Username/i);
    const passwordInput = screen.getByLabelText(/^Password/i);
    await user.clear(usernameInput);
    await user.type(usernameInput, 'owner');
    await user.type(passwordInput, 'demo123');
    await user.click(screen.getByRole('button', { name: /Log In/i }));

    await screen.findByText('Paid Sale');
    await user.click(screen.getByRole('button', { name: /Master Accounts/i }));
    await user.click(screen.getByRole('link', { name: /Company Profile/i }));

    const nameInput = await screen.findByLabelText(/^Business name\s*\*?$/i);
    await user.clear(nameInput);
    await user.type(nameInput, 'Al-Madina Utensils');
    await user.click(screen.getByRole('button', { name: /^Save$/i }));

    expect(await screen.findByText('Company profile saved.')).toBeInTheDocument();
    await user.click(screen.getByRole('link', { name: /^Home$/i }));
    expect(await screen.findByRole('heading', { name: 'Al-Madina Utensils' })).toBeInTheDocument();

    // Task 1: Uploaded sidebar logo renders transparently without white background box in expanded & collapsed states
    const currentSettings = useAppStore.getState().settings!;
    const tinyPngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const logoSaveRes = await useAppStore.getState().saveCompanyProfile({
      businessName: currentSettings.businessName,
      businessNameUr: currentSettings.businessNameUr,
      address: currentSettings.address,
      addressUr: currentSettings.addressUr,
      phone: currentSettings.phone,
      email: currentSettings.email,
      logoDataUrl: tinyPngDataUrl,
    });
    expect(logoSaveRes.ok).toBe(true);

    await waitFor(() => {
      const container = document.querySelector('aside .erp-sidebar-logo-container');
      expect(container).toBeTruthy();
      expect(container?.className).not.toMatch(/bg-white|px-1\.5|py-0\.5/);
      const img = container?.querySelector('img.erp-logo-unframed');
      expect(img).toBeTruthy();
      expect(img?.className).toContain('max-h-[44px]');
    });

    await user.click(screen.getByRole('button', { name: /Collapse sidebar/i }));
    await waitFor(() => {
      const collapsedImg = document.querySelector('aside .erp-sidebar-logo-container img.erp-logo-unframed');
      expect(collapsedImg).toBeTruthy();
      expect(collapsedImg?.className).toContain('max-h-[40px]');
      expect(collapsedImg?.className).toContain('max-w-[40px]');
    });
  });
});
