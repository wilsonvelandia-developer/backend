/**
 * Migration: Wompi payment gateway transactions table.
 * Stores all payment intents and their status for audit and reconciliation.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.createTable('wompi_transactions', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    reference: { type: 'varchar(255)', notNull: true, unique: true },
    wompi_transaction_id: { type: 'varchar(100)' },
    user_id: { type: 'uuid', references: 'users(id)' },
    tournament_id: { type: 'uuid', references: 'tournaments(id)' },
    concept: { type: 'varchar(100)', notNull: true },
    description: { type: 'text' },
    amount_in_cents: { type: 'integer', notNull: true },
    currency: { type: 'varchar(3)', notNull: true, default: 'COP' },
    status: { type: 'varchar(20)', notNull: true, default: 'PENDING' },
    wompi_status: { type: 'varchar(20)' },
    payment_method_type: { type: 'varchar(30)' },
    customer_email: { type: 'varchar(200)' },
    redirect_url: { type: 'varchar(1000)' },
    metadata: { type: 'jsonb', default: '{}' },
    ip_address: { type: 'varchar(45)' },
    created_at: { type: 'timestamptz', default: pgm.func('NOW()') },
    updated_at: { type: 'timestamptz', default: pgm.func('NOW()') },
    confirmed_at: { type: 'timestamptz' },
  });

  pgm.createIndex('wompi_transactions', ['user_id']);
  pgm.createIndex('wompi_transactions', ['tournament_id']);
  pgm.createIndex('wompi_transactions', ['status']);
  pgm.createIndex('wompi_transactions', ['reference']);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropTable('wompi_transactions');
};
