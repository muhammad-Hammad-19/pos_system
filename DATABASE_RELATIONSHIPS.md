# Database Relationships & Integrity Policy

**Project:** Junaid POS System — iSysware Trading ERP  
**Batch:** D1 — SQLite Database Architecture

---

## 1. Entity Relationship Diagram

```mermaid
erDiagram
    User ||--o{ UserPermission : "has"
    User ||--o{ AuthSession : "owns"
    User ||--o{ AuditLog : "performs"
    Employee ||--o{ User : "linkedEmployee"

    Contact ||--o{ TradeDocument : "trades"
    Contact ||--o{ JournalEntry : "tagged"
    Contact ||--o{ JournalLine : "subledger"
    Contact ||--o{ SettlementRecord : "settles"

    Employee ||--o{ StaffSalaryAccrual : "accrues"
    Employee ||--o{ SettlementRecord : "paid"
    Employee ||--o{ JournalEntry : "tagged"
    Employee ||--o{ JournalLine : "subledger"

    ChartAccount ||--o{ ChartAccount : "parent"
    ChartAccount ||--o{ JournalLine : "posts"
    ChartAccount ||--o{ TradeDocument : "paymentAccount"
    ChartAccount ||--o{ ReturnEvent : "refundAccount"
    ChartAccount ||--o{ SettlementRecord : "cashBankAccount"
    ChartAccount ||--o{ ExpenseRecord : "expenseAccount"
    ChartAccount ||--o{ DayClosingAccount : "snapshot"

    Product ||--o{ TradeDocumentLine : "billedIn"
    Product ||--o{ ReturnLine : "returnedIn"
    Product ||--o{ FifoLayer : "costLayers"
    Product ||--o{ FifoAllocation : "allocates"
    Product ||--o{ InventoryMovement : "moves"

    TradeDocument ||--o{ TradeDocumentLine : "contains"
    TradeDocument ||--o{ ReturnEvent : "returns"
    TradeDocument ||--o{ FifoLayer : "creates"
    TradeDocument ||--o{ InventoryMovement : "emits"
    TradeDocument ||--o{ SettlementRecord : "allocatesTo"

    TradeDocumentLine ||--o{ ReturnLine : "originalLine"
    TradeDocumentLine ||--o{ FifoLayer : "sourceLine"
    TradeDocumentLine ||--o{ FifoAllocation : "consumes"

    ReturnEvent ||--o{ ReturnLine : "contains"
    ReturnEvent ||--o{ InventoryMovement : "emits"
    ReturnLine ||--o{ FifoAllocation : "restores"

    FifoLayer ||--o{ FifoAllocation : "allocatedFrom"
    InventoryMovement ||--o{ FifoAllocation : "links"

    JournalEntry ||--o{ JournalLine : "contains"
    JournalEntry ||--o{ JournalEntry : "reversalOf"
    JournalEntry ||--o{ SettlementRecord : "backedBy"
    JournalEntry ||--o{ StaffSalaryAccrual : "backedBy"
    JournalEntry ||--o{ ExpenseRecord : "backedBy"

    DayClosing ||--o{ DayClosingAccount : "snapshots"
```

---

## 2. Deletion & Historical Immutability Policies

| Relationship Scope | `ON DELETE` Policy | Rationale |
|---|---|---|
| `UserPermission.userId -> User.id`, `AuthSession.userId -> User.id` | `CASCADE` | Ephemeral session/permission rows owned by user record (carried forward from B1; users are deactivated rather than deleted). |
| `AuditLog.actorUserId -> User.id`, `BackupHistory.createdByUserId -> User.id`, `*createdByUserId -> User.id` | `SET NULL` | Preserves historical audit/master metadata with `actorUsername` string snapshot. |
| `User.linkedEmployeeId -> Employee.id` | `SET NULL` | Allows unlinking without destroying user login record. |
| **All Financial, Trade, Inventory, FIFO, Journal, Settlement, Salary, Expense & DayClosing FKs** | **`RESTRICT`** | Prevents accidental or cascading deletion of posted financial history, referenced products, contacts, employees, or Chart of Accounts. |
| `AuditLog` rows | Trigger `BEFORE UPDATE` / `BEFORE DELETE` | Immutable append-only audit trail. |
| `JournalEntry` & `JournalLine` (when `status != 'DRAFT'`) | Trigger `BEFORE UPDATE` / `BEFORE DELETE` | Posted journals cannot be edited or deleted; corrections must post a linked reversal entry (`reversalOfEntryId`). |
