# iSysware Trading ERP — Client02 (v1.0.5) Release Notes

- **Application Identity**: `iSysware Trading ERP - Client02` (`com.isysware.tradingerp.client02`)
- **Offline Desktop Architecture**: React + Vite + Express + Prisma + SQLite + Electron (100% offline, local Windows storage).
- **What's New in v1.0.5**:
  - Preconfigured clean Client02 database with protected Owner account (`admin`) opening directly to the **Sign In** screen (upgrade-safe; existing customer databases and credentials are never overwritten).
  - Self-service **Change Own Password** section under **Utilities -> Users** allowing the Protected Owner (`admin`) and signed-in users to securely update their password while revoking older sessions.
  - Persistent `localStorage` session handling with sliding token refresh across page/app reloads, plus updated **Cash & Bank Accounts** view with `Recorded cash deficit` status and inline account history.
  - Atomic **Purchase & Sales Invoice Editing**, immutable **Invoice Revision History**, mandatory **Charges Reason**, and allocated source invoice references across Customer, Supplier, and Party ledgers.
- **Known Limitations (Preserved from Pre-Release Audit)**:
  - When a Sales Invoice includes positive **Charges** (`4100 Other Operating Income`), the **Product & Category Profitability** report totals include allocated charges (`line.totalPaisa`), whereas **Profit & Loss** Net Sales excludes `4100` charges; `Profit / Loss` Excel/PDF exports export only the P&L table section.
  - Urdu Nastaleeq typography (`Jameel Noori Nastaleeq`) depends on system font installation on the target Windows PC; otherwise Windows falls back to an available Urdu/system font.
- **v1.0.4 Retained Capabilities**:
  - Canonical **User Privileges** catalog excluding removed technical accounting routes and protected owner utilities, with **Assign Privileges Now**, module-wise Select All / Clear controls, and `purchaseAddOwnCash` permission isolation.
  - Simplified Purchase Entry with negative physical cash deficit tracking, Oldest-First & Individual Bill ledger settlements, Sales & Purchase Returns with 80mm / A5 / A4 printing, and Client02-isolated backup/restore protection (`client02`).
