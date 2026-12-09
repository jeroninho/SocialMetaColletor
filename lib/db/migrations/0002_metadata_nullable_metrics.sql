ALTER TABLE "metadata" ALTER COLUMN "views" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "views" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "likes" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "likes" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "comments" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "comments" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "shares" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "shares" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "impressions" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "impressions" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "reach" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "reach" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "engagement_rate" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "metadata" ALTER COLUMN "engagement_rate" DROP NOT NULL;