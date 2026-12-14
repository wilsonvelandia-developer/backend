/**
 * Migration: add created_by to venues for ownership-based access control.
 * A venue can only be edited by its creator or an admin.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.addColumns('venues', {
    created_by: { type: 'uuid', references: 'users(id)' },
  });
  pgm.createIndex('venues', ['created_by']);
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropColumns('venues', ['created_by']);
};
