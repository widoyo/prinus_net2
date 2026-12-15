import { defineConfig } from 'tsup';

export default defineConfig({
	entry: ['scripts/process_raw_logs.ts', 'scripts/raw_to_daily.ts'],
	outDir: 'build/scripts',
	format: ['esm'],
	platform: 'node',
	target: 'node22',
	splitting: false,
	sourcemap: false,
	clean: true,
	// Aktifkan noExternal jika ingin file .js mandiri tanpa butuh node_modules di VPS:
	// noExternal: ['drizzle-orm', 'postgres'],
});