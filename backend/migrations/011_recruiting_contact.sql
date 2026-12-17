CREATE TABLE team_recruiting_contacts (
 guild text NOT NULL,
 team bigint NOT NULL REFERENCES teams ON DELETE CASCADE,
 enabled boolean NOT NULL,
 PRIMARY KEY (guild, team)
);
