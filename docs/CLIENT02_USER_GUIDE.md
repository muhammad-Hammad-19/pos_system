# Client02 User Guide (Quick Reference)

- **Users & Privileges (Owner Only)**:
  - Open **Utilities -> New User** to create an operator account (starts securely with zero privileges), then click **Assign Privileges Now** to jump directly to **Utilities -> User Privileges** with that user selected.
  - Use module checkboxes, group **Select All / Clear**, or global **Select All / Clear All**, then click **Save Privileges**. Only the protected **Owner** account can manage users, privileges, database backup/restore, or data reset.
- **Purchases & Add Own Cash**:
  - Enter supplier, items, quantity, and rate. Standard purchase operators can post full, partial, credit, and cash purchases (negative cash records a book cash deficit reconciled by future cash receipts).
  - To allow adding owner cash (`Add Own Cash: Yes / No`) on purchases, explicitly grant **Purchase -> Add Own Cash (Owner Cash Contribution)** in User Privileges.
- **Sales & Stock Check**: Use **Paid Sale** for counter cash/bank sales or **Credit Sale** for named customers; insufficient stock immediately displays the available vs requested quantity and shortage.
- **Ledger Payments**: Open **Customer Ledger**, **Supplier Ledger**, or **Party Ledger**, select a contact, and click **Receive Money** or **Pay Money** (shown when authorized) to settle an **Individual Bill** or allocate **Oldest First**.
- **Balance Sheet & Reports**: Open **Balance Sheet** for the clean as-of **Summary View** (Assets, Liabilities, Owner Equity) or click **Show Details** to inspect Debit/Credit period movements; export in **Print / PDF**, **Excel (.xlsx)**, or **CSV**. Review **Profit / Loss** (with Category & Product FIFO Gross Margin), **Cash & Bank Accounts**, **Stock Report**, and close each day via **Day End**.
