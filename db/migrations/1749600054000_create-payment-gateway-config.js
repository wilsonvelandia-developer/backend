/**
 * Migration: Payment gateway configuration table.
 * Stores credentials per provider so admins can configure them from the UI.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.createTable('payment_gateway_config', {
    id: { type: 'uuid', primaryKey: true, default: pgm.func('gen_random_uuid()') },
    provider: { type: 'varchar(30)', notNull: true, unique: true },
    display_name: { type: 'varchar(100)', notNull: true },
    is_active: { type: 'boolean', default: false },
    is_default: { type: 'boolean', default: false },
    is_sandbox: { type: 'boolean', default: true },
    credentials: { type: 'jsonb', notNull: true, default: '{}' },
    supported_methods: { type: 'jsonb', default: '[]' },
    commission_percent: { type: 'numeric(5,2)', default: 0 },
    notes: { type: 'text' },
    updated_at: { type: 'timestamptz', default: pgm.func('NOW()') },
    created_at: { type: 'timestamptz', default: pgm.func('NOW()') },
  });

  // Seed all providers
  const providers = [
    ['wompi', 'Wompi', '["PSE","CARD","NEQUI","BANCOLOMBIA"]', 2.99],
    ['epayco', 'ePayco', '["PSE","CARD","NEQUI","DAVIPLATA","EFECTY","BALOTO"]', 2.99],
    ['mercadopago', 'MercadoPago', '["PSE","CARD","NEQUI","CUOTAS"]', 3.49],
    ['bold', 'Bold', '["CARD","PSE","NEQUI","DAVIPLATA"]', 2.39],
    ['payu', 'PayU Latam', '["PSE","CARD","EFECTY","BALOTO","BANCO_BOGOTA"]', 2.99],
    ['stripe', 'Stripe', '["CARD_INTERNATIONAL","APPLE_PAY","GOOGLE_PAY"]', 2.9],
  ];

  for (const [provider, name, methods, commission] of providers) {
    pgm.sql(`INSERT INTO payment_gateway_config (provider, display_name, supported_methods, commission_percent, is_default)
             VALUES ('${provider}', '${name}', '${methods}', ${commission}, ${provider === 'wompi' ? 'true' : 'false'})`);
  }
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropTable('payment_gateway_config');
};
