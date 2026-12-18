-- Taskilo still reads bot titles and instruction preferences.
ALTER TABLE "referrals" DROP COLUMN "rewardKind";
ALTER TABLE "referrals" DROP COLUMN "declinedAt";
