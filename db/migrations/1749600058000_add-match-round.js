/**
 * Migration: add `round` label to matches.
 *
 * Knockout/elimination phases need a human-readable round label
 * ("Octavos de final", "Cuartos de final", "Semifinal", "Final",
 * "Tercer puesto") so the bracket view can group matches into rounds
 * and reconstruct the elimination tree.
 *
 * The knockout generation logic (generateKnockoutFromStandings,
 * advanceKnockout, generateKnockoutByCup) already writes this column;
 * this migration makes the schema match that expectation.
 *
 * NULL is valid for group-stage / round-robin matches which have no
 * bracket round.
 */

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.up = (pgm) => {
  pgm.addColumn('matches', {
    round: {
      type: 'varchar(50)',
      comment: 'Knockout round label (e.g. "Cuartos de final", "Semifinal", "Final"). NULL for group-stage matches.',
    },
  });
  pgm.createIndex('matches', ['phase_id', 'round'], { name: 'idx_matches_phase_round' });
};

/** @param {import('node-pg-migrate').MigrationBuilder} pgm */
exports.down = (pgm) => {
  pgm.dropIndex('matches', ['phase_id', 'round'], { name: 'idx_matches_phase_round' });
  pgm.dropColumn('matches', 'round');
};
