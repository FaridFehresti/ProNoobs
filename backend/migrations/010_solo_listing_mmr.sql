ALTER TABLE tournament_solos ADD COLUMN mmr integer CHECK (mmr >= 0);
