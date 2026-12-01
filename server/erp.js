// Primary key of every ERP collection. Used for snapshots, deletes and upserts.
const PK = {
  companies: 'company_id',
  erp_modules: 'module_id',
  chart_of_accounts: 'account_id',
  customers: 'customer_id',
  vendors: 'vendor_id',
  items: 'item_id',
  invoices: 'invoice_id',
  bills: 'bill_id',
  payments: 'payment_id',
  journal_entries: 'je_id',
  financial_statements: 'fs_id',
  budgets: 'budget_id',
  fx_rates: 'currency',
};

module.exports = { PK, TABLES: Object.keys(PK) };
