import type { MigrationConfig } from '~/migrator.ts';
import { readMigrationFiles } from '~/migrator.ts';
import type { AnyRelations, EmptyRelations } from '~/relations.ts';
import { runSyncProgram } from '~/runtime/sync.ts';
import { sql } from '~/sql/sql.ts';
import { migrate as migrateProgram } from '~/up-migrations/sqlite-program.ts';
import { sqliteSyncMigrationRunner } from '~/up-migrations/sqlite.ts';
import type { NodeSQLiteDatabase } from './driver.ts';
import type { NodeSQLiteSession } from './session.ts';

export function migrate<TRelations extends AnyRelations = EmptyRelations>(
	db: NodeSQLiteDatabase<TRelations>,
	config: MigrationConfig,
) {
	const migrations = readMigrationFiles(config);
	const session = db.session as NodeSQLiteSession<TRelations>;

	// `DatabaseSync.prepare()` compiles only the first statement of a string and silently
	// discards the rest, so a migration chunk holding several statements (no
	// `--> statement-breakpoint` between them) would lose all but the first one while still
	// being recorded as applied. Run unparameterized chunks through `exec()`, which executes
	// every statement in the string; parameterized statements (the migrations-table insert)
	// keep going through `run()`.
	const runner = sqliteSyncMigrationRunner(session, (statements) => {
		session.run(sql`BEGIN`);
		try {
			for (const statement of statements) {
				const query = session.dialect.sqlToQuery(statement);
				if (query.params.length === 0) {
					session.exec(query.sql);
				} else {
					session.run(statement);
				}
			}
			session.run(sql`COMMIT`);
		} catch (e) {
			try {
				session.run(sql`ROLLBACK`);
			} catch {
				// original error takes priority
			}
			throw e;
		}
	});

	return runSyncProgram(() => migrateProgram(migrations, runner, config));
}
