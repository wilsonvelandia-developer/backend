/**
 * Migration: Platform configuration table.
 * Key-value store for global settings configurable by admin.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.createTable('platform_config', {
    key: { type: 'varchar(100)', primaryKey: true },
    value: { type: 'text', notNull: true },
    label: { type: 'varchar(200)' },
    category: { type: 'varchar(50)', default: 'general' },
    updated_at: { type: 'timestamptz', default: pgm.func('NOW()') },
  });

  // Seed default config values
  pgm.sql(`
    INSERT INTO platform_config (key, value, label, category) VALUES
      ('whatsapp_number', '573001234567', 'Número de WhatsApp (con código de país, sin +)', 'contact'),
      ('whatsapp_message', 'Hola, me interesa OlimpicApp para organizar un torneo', 'Mensaje predeterminado de WhatsApp', 'contact'),
      ('contact_email', 'info@olimpicapp.com', 'Email de contacto', 'contact'),
      ('contact_phone', '+57 300 123 4567', 'Teléfono de contacto (visible en la landing)', 'contact'),
      ('platform_name', 'OlimpicApp', 'Nombre de la plataforma', 'branding'),
      ('platform_slogan', 'Gestión de Torneos Deportivos', 'Slogan de la plataforma', 'branding'),
      ('privacy_email', 'privacidad@olimpicapp.com', 'Email para temas de privacidad', 'legal'),
      ('social_instagram', '', 'URL de Instagram', 'social'),
      ('social_facebook', '', 'URL de Facebook', 'social'),
      ('social_tiktok', '', 'URL de TikTok', 'social')
    ON CONFLICT (key) DO NOTHING
  `);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropTable('platform_config');
};
