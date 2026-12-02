// Primary key of every ERP collection. Used for snapshots, deletes and upserts.
// Relationships (see data/erp_copilot_mysql.sql):
//   companies.currency, financial_statements.currency -> fx_rates
//   every other collection.company_id                 -> companies
//   documents.partner_id                              -> partners   (Invoice -> Customer, Bill -> Vendor)
//   payments.document_id                              -> documents
//   journal_entries.account_id                        -> chart_of_accounts
const PK = {
  companies: 'company_id',
  erp_modules: 'module_id',
  chart_of_accounts: 'account_id',
  partners: 'partner_id',
  items: 'item_id',
  documents: 'document_id',
  payments: 'payment_id',
  journal_entries: 'je_id',
  financial_statements: 'fs_id',
  budgets: 'budget_id',
  fx_rates: 'currency',
};

// Collections from the 13-collection layout, replaced by partners and documents.
const LEGACY_TABLES = ['customers', 'vendors', 'invoices', 'bills'];

// Bump when the ERP schema changes; the server reseeds ERP data once on the next start.
const ERP_SCHEMA_VERSION = 2;

module.exports = { PK, TABLES: Object.keys(PK), LEGACY_TABLES, ERP_SCHEMA_VERSION };
