import { pgTable, bigint, integer, varchar, timestamp, numeric, jsonb, index, unique, foreignKey, boolean, uniqueIndex } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"



export const observations = pgTable("observations", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "observations_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	posId: integer("pos_id"),
	tenantId: integer("tenant_id"),
	deviceId: varchar("device_id", { length: 50 }).notNull(),
	sampling: timestamp({ withTimezone: true, mode: 'string' }).notNull(),
	received: timestamp({ withTimezone: true, mode: 'string' }),
	sensorType: varchar("sensor_type", { length: 20 }),
	battery: numeric(),
	signalQuality: integer("signal_quality"),
	temperature: numeric(),
	humidity: numeric(),
	pressure: numeric(),
	windSpeed: numeric("wind_speed"),
	windDir: numeric("wind_dir"),
	distanceRaw: integer("distance_raw"),
	waterLevel: numeric("water_level"),
	rainfall: numeric(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow(),
	extraData: jsonb("extra_data"),
	upSince: timestamp("up_since", { withTimezone: true, mode: 'string' }),
});

export const raw = pgTable("raw", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "raw_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	content: jsonb().notNull(),
	sn: varchar({ length: 100 }).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
    processedAt: timestamp("processed_at", { withTimezone: true, mode: 'string' }),
}, (table) => [
	index("idx_raw_created_at").using("btree", table.createdAt.asc().nullsLast().op("timestamptz_ops")),
	index("idx_raw_sn").using("btree", table.sn.asc().nullsLast().op("text_ops")),
]);

export const setting = pgTable("setting", {
	id: integer(),
});

export const tenant = pgTable("tenant", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "tenant_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	slug: varchar({ length: 50 }),
	nama: varchar({ length: 100 }),
	tz: varchar({ length: 50 }).default('Asia/Jakarta').notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	unique("tenant_slug_key").on(table.slug),
]);

export const users = pgTable("users", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "users_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	tenantId: bigint("tenant_id", { mode: "number" }).notNull(),
	username: varchar({ length: 50 }).notNull(),
	email: varchar({ length: 150 }),
	passwordHash: varchar("password_hash", { length: 255 }).notNull(),
	isActive: boolean("is_active").default(true).notNull(),
	createdAt: timestamp("created_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string' }).defaultNow().notNull(),
}, (table) => [
	index("idx_users_tenant_id").using("btree", table.tenantId.asc().nullsLast().op("int8_ops")),
	foreignKey({
			columns: [table.tenantId],
			foreignColumns: [tenant.id],
			name: "users_tenant_id_fkey"
		}).onDelete("cascade"),
	unique("users_username_key").on(table.username),
]);

export const pos = pgTable("pos", {
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity({ name: "pos_id_seq", startWith: 1, increment: 1, minValue: 1, maxValue: 9223372036854775807, cache: 1 }),
	nama: varchar({ length: 150 }).notNull(),
	tenantId: integer("tenant_id"),
}, (table) => [
	unique("pos_nama_key").on(table.nama),
]);

export const logger = pgTable("logger", {
	sn: varchar({ length: 100 }).primaryKey().notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	tenantId: bigint("tenant_id", { mode: "number" }).notNull(),
	// You can use { mode: "bigint" } if numbers are exceeding js number limitations
	posId: bigint("pos_id", { mode: "number" }),
}, (table) => [
	foreignKey({
			columns: [table.posId],
			foreignColumns: [pos.id],
			name: "logger_pos_id_fkey"
		}),
	foreignKey({
			columns: [table.tenantId],
			foreignColumns: [tenant.id],
			name: "logger_tenant_id_fkey"
		}),
]);

export const daily = pgTable("daily", {
    id: bigint({ mode: "number" })
        .primaryKey()
        .generatedAlwaysAsIdentity(),

    posId: integer("pos_id")
        .references(() => pos.id, { onDelete: "set null" }),

    sn: varchar({ length: 10 }).notNull(),

    sampling: timestamp("sampling", {
        withTimezone: true,
        mode: "string"
    }).notNull(),

    content: jsonb("content"),
	toDailyAt: timestamp("to_daily_at", {
    withTimezone: true,
    mode: "string"
}),
}, (table) => [
    uniqueIndex("daily_sn_sampling_idx")
        .on(table.sn, table.sampling),
]);