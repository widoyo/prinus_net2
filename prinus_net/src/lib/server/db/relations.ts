import { relations } from "drizzle-orm/relations";
import { tenant, users, lokasi, logger } from "./schema";

export const usersRelations = relations(users, ({one}) => ({
	tenant: one(tenant, {
		fields: [users.tenantId],
		references: [tenant.id]
	}),
}));

export const tenantRelations = relations(tenant, ({many}) => ({
	users: many(users),
	loggers: many(logger),
}));

export const loggerRelations = relations(logger, ({one}) => ({
	lokasi: one(lokasi, {
		fields: [logger.lokasiId],
		references: [lokasi.id]
	}),
	tenant: one(tenant, {
		fields: [logger.tenantId],
		references: [tenant.id]
	}),
}));

export const lokasiRelations = relations(lokasi, ({many}) => ({
	loggers: many(logger),
}));