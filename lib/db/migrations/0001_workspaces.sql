-- 1. New tables
CREATE TABLE "workspaces" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_members_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id"),
	CONSTRAINT "workspace_members_role_check" CHECK ("workspace_members"."role" in ('owner','editor','viewer'))
);
--> statement-breakpoint
CREATE TABLE "workspace_invites" (
	"id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"role" text NOT NULL,
	"created_by" text,
	"expires_at" timestamp NOT NULL,
	"accepted_by" text,
	"accepted_at" timestamp,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "workspace_invites_role_check" CHECK (role in ('editor','viewer'))
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invites" ADD CONSTRAINT "workspace_invites_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invites" ADD CONSTRAINT "workspace_invites_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_invites" ADD CONSTRAINT "workspace_invites_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" USING btree ("user_id");--> statement-breakpoint

-- 2. One personal workspace per existing user, with the user as owner
INSERT INTO "workspaces" ("id", "name", "created_by")
SELECT gen_random_uuid()::text, 'Pessoal de ' || "nome", "id" FROM "users";--> statement-breakpoint
INSERT INTO "workspace_members" ("workspace_id", "user_id", "role")
SELECT "id", "created_by", 'owner' FROM "workspaces";--> statement-breakpoint

-- 3. workspace_id on data tables: nullable, backfill with the personal workspace of the
--    oldest admin (or the oldest user if there is no admin), drop rows that stay orphaned, then NOT NULL + FK
ALTER TABLE "tokens" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "metadata" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "alert_history" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "sync_schedules" ADD COLUMN "workspace_id" text;--> statement-breakpoint
ALTER TABLE "fetch_history" ADD COLUMN "workspace_id" text;--> statement-breakpoint
UPDATE "tokens" SET "workspace_id" = (SELECT w."id" FROM "workspaces" w JOIN "users" u ON u."id" = w."created_by" ORDER BY (u."role" = 'admin') DESC, u."created_at" ASC, u."id" ASC LIMIT 1);--> statement-breakpoint
UPDATE "metadata" SET "workspace_id" = (SELECT w."id" FROM "workspaces" w JOIN "users" u ON u."id" = w."created_by" ORDER BY (u."role" = 'admin') DESC, u."created_at" ASC, u."id" ASC LIMIT 1);--> statement-breakpoint
UPDATE "alert_rules" SET "workspace_id" = (SELECT w."id" FROM "workspaces" w JOIN "users" u ON u."id" = w."created_by" ORDER BY (u."role" = 'admin') DESC, u."created_at" ASC, u."id" ASC LIMIT 1);--> statement-breakpoint
UPDATE "alert_history" SET "workspace_id" = (SELECT w."id" FROM "workspaces" w JOIN "users" u ON u."id" = w."created_by" ORDER BY (u."role" = 'admin') DESC, u."created_at" ASC, u."id" ASC LIMIT 1);--> statement-breakpoint
UPDATE "sync_schedules" SET "workspace_id" = (SELECT w."id" FROM "workspaces" w JOIN "users" u ON u."id" = w."created_by" ORDER BY (u."role" = 'admin') DESC, u."created_at" ASC, u."id" ASC LIMIT 1);--> statement-breakpoint
UPDATE "fetch_history" SET "workspace_id" = (SELECT w."id" FROM "workspaces" w JOIN "users" u ON u."id" = w."created_by" ORDER BY (u."role" = 'admin') DESC, u."created_at" ASC, u."id" ASC LIMIT 1);--> statement-breakpoint
DELETE FROM "tokens" WHERE "workspace_id" IS NULL;--> statement-breakpoint
DELETE FROM "metadata" WHERE "workspace_id" IS NULL;--> statement-breakpoint
DELETE FROM "alert_rules" WHERE "workspace_id" IS NULL;--> statement-breakpoint
DELETE FROM "alert_history" WHERE "workspace_id" IS NULL;--> statement-breakpoint
DELETE FROM "sync_schedules" WHERE "workspace_id" IS NULL;--> statement-breakpoint
DELETE FROM "fetch_history" WHERE "workspace_id" IS NULL;--> statement-breakpoint
ALTER TABLE "tokens" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "alert_rules" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "alert_history" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_schedules" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "fetch_history" ALTER COLUMN "workspace_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metadata" ADD CONSTRAINT "metadata_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_history" ADD CONSTRAINT "alert_history_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_schedules" ADD CONSTRAINT "sync_schedules_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fetch_history" ADD CONSTRAINT "fetch_history_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- 4. user_id -> created_by (nullable, FK ON DELETE SET NULL; dangling ids are nulled before the FK)
ALTER TABLE "alert_rules" RENAME COLUMN "user_id" TO "created_by";--> statement-breakpoint
ALTER TABLE "sync_schedules" RENAME COLUMN "user_id" TO "created_by";--> statement-breakpoint
ALTER TABLE "fetch_history" RENAME COLUMN "user_id" TO "created_by";--> statement-breakpoint
ALTER TABLE "alert_rules" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "sync_schedules" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "fetch_history" ALTER COLUMN "created_by" DROP NOT NULL;--> statement-breakpoint
UPDATE "alert_rules" SET "created_by" = NULL WHERE "created_by" NOT IN (SELECT "id" FROM "users");--> statement-breakpoint
UPDATE "sync_schedules" SET "created_by" = NULL WHERE "created_by" NOT IN (SELECT "id" FROM "users");--> statement-breakpoint
UPDATE "fetch_history" SET "created_by" = NULL WHERE "created_by" NOT IN (SELECT "id" FROM "users");--> statement-breakpoint
ALTER TABLE "alert_rules" ADD CONSTRAINT "alert_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_schedules" ADD CONSTRAINT "sync_schedules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fetch_history" ADD CONSTRAINT "fetch_history_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint

-- 5. tokens: UNIQUE(platform) -> UNIQUE(workspace_id, platform), plus external_account_id
ALTER TABLE "tokens" DROP CONSTRAINT "tokens_platform_unique";--> statement-breakpoint
ALTER TABLE "tokens" ADD COLUMN "external_account_id" text;--> statement-breakpoint
ALTER TABLE "tokens" ADD CONSTRAINT "tokens_workspace_platform_unique" UNIQUE("workspace_id","platform");--> statement-breakpoint

-- 6. alert_history.rule_id -> FK with cascade (orphans removed first)
DELETE FROM "alert_history" WHERE "rule_id" NOT IN (SELECT "id" FROM "alert_rules");--> statement-breakpoint
ALTER TABLE "alert_history" ADD CONSTRAINT "alert_history_rule_id_alert_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."alert_rules"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- 7. Indexes
DROP INDEX "fetch_history_user_fetched_idx";--> statement-breakpoint
CREATE INDEX "fetch_history_workspace_fetched_idx" ON "fetch_history" USING btree ("workspace_id","fetched_at");--> statement-breakpoint
CREATE INDEX "metadata_workspace_platform_collected_idx" ON "metadata" USING btree ("workspace_id","platform","collected_at");
