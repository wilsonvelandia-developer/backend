/**
 * Migration: Invoices table for DIAN electronic invoicing and receipts.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.createTable('invoices', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    invoice_number: { type: 'varchar(50)', notNull: true, unique: true },
    prefix: { type: 'varchar(10)', notNull: true },
    consecutive: { type: 'integer', notNull: true },
    cufe: { type: 'varchar(200)' },
    status: { type: 'varchar(20)', notNull: true, default: 'draft' },
    provider: { type: 'varchar(30)', default: 'none' },
    // Company
    company_nit: { type: 'varchar(20)' },
    company_name: { type: 'varchar(200)' },
    // Customer
    customer_id: { type: 'uuid', references: 'users(id)' },
    customer_name: { type: 'varchar(200)', notNull: true },
    customer_email: { type: 'varchar(200)', notNull: true },
    customer_nit: { type: 'varchar(20)' },
    customer_doc_type: { type: 'varchar(10)' },
    customer_doc_number: { type: 'varchar(30)' },
    customer_address: { type: 'varchar(300)' },
    customer_city: { type: 'varchar(100)' },
    customer_phone: { type: 'varchar(30)' },
    // Items and totals
    items: { type: 'jsonb', notNull: true },
    subtotal: { type: 'numeric(12,2)', notNull: true },
    tax_amount: { type: 'numeric(12,2)', notNull: true },
    total_amount: { type: 'numeric(12,2)', notNull: true },
    // Payment reference
    payment_reference: { type: 'varchar(255)' },
    concept: { type: 'varchar(200)' },
    notes: { type: 'text' },
    // DIAN response
    pdf_url: { type: 'varchar(1000)' },
    xml_url: { type: 'varchar(1000)' },
    dian_response: { type: 'jsonb' },
    sent_at: { type: 'timestamptz' },
    // Timestamps
    created_at: { type: 'timestamptz', default: pgm.func('NOW()') },
    updated_at: { type: 'timestamptz', default: pgm.func('NOW()') },
  });

  pgm.createIndex('invoices', ['customer_id']);
  pgm.createIndex('invoices', ['payment_reference']);
  pgm.createIndex('invoices', ['status']);
  pgm.createIndex('invoices', ['prefix', 'consecutive']);

  // Invoice config table (admin settings)
  pgm.createTable('invoice_config', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    provider: { type: 'varchar(30)', notNull: true, default: 'none' },
    api_key: { type: 'varchar(500)' },
    api_secret: { type: 'varchar(500)' },
    api_url: { type: 'varchar(500)' },
    company_nit: { type: 'varchar(20)', notNull: true, default: '000000000' },
    company_name: { type: 'varchar(200)', notNull: true, default: 'Mi Empresa' },
    company_address: { type: 'varchar(300)' },
    company_city: { type: 'varchar(100)' },
    company_phone: { type: 'varchar(30)' },
    company_email: { type: 'varchar(200)' },
    invoice_prefix: { type: 'varchar(10)', notNull: true, default: 'FE' },
    resolution_number: { type: 'varchar(50)' },
    resolution_date: { type: 'varchar(20)' },
    range_from: { type: 'integer', default: 1 },
    range_to: { type: 'integer', default: 99999 },
    auto_invoice_on_payment: { type: 'boolean', default: true },
    tax_rate: { type: 'numeric(5,2)', default: 19 },
    updated_at: { type: 'timestamptz', default: pgm.func('NOW()') },
  });

  // Seed default config
  pgm.sql(`INSERT INTO invoice_config (company_nit, company_name, invoice_prefix, auto_invoice_on_payment)
           VALUES ('000000000', 'OlimpicApp SAS', 'FE', true)`);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropTable('invoice_config');
  pgm.dropTable('invoices');
};
