ALTER TABLE "workspace_members" DROP CONSTRAINT "workspace_members_invited_by_id_organizers_id_fk";
--> statement-breakpoint
ALTER TABLE "workspace_members" DROP COLUMN "invited_by_id";--> statement-breakpoint
ALTER TABLE "workspace_members" DROP COLUMN "joined_at";--> statement-breakpoint
ALTER TABLE "signups" DROP COLUMN "theme";--> statement-breakpoint
ALTER TABLE "signups" DROP COLUMN "claim_token_hash";--> statement-breakpoint
ALTER TABLE "slots" DROP COLUMN "price_cents";--> statement-breakpoint
ALTER TABLE "participants" DROP COLUMN "phone";--> statement-breakpoint
ALTER TABLE "participants" DROP COLUMN "session_token_hash";--> statement-breakpoint
ALTER TABLE "commitments" DROP COLUMN "notes_visibility";--> statement-breakpoint
ALTER TABLE "commitments" DROP COLUMN "payment_id";--> statement-breakpoint
ALTER TABLE "magic_links" DROP COLUMN "scope_id";