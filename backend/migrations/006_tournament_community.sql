CREATE TABLE tournament_panels (
 guild text NOT NULL, kind text NOT NULL CHECK(kind IN ('registration','prizes')),
 channel text NOT NULL, message text NOT NULL, PRIMARY KEY(guild,kind)
);
CREATE TABLE tournament_solos (
 guild text NOT NULL, event bigint REFERENCES tournaments ON DELETE CASCADE,
 actor text NOT NULL, name text NOT NULL, position text NOT NULL, feature boolean NOT NULL,
 PRIMARY KEY(guild,event,actor)
);
CREATE FUNCTION clear_solo_on_join() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM tournament_solos WHERE actor=(SELECT discord_id FROM players WHERE id=NEW.player_id);
 RETURN NEW;
END $$;
CREATE TRIGGER roster_join AFTER INSERT ON team_members FOR EACH ROW EXECUTE FUNCTION clear_solo_on_join();
CREATE FUNCTION clear_solo_on_link() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS(SELECT FROM team_members WHERE player_id=NEW.id) THEN DELETE FROM tournament_solos WHERE actor=NEW.discord_id; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER roster_link AFTER UPDATE OF discord_id ON players FOR EACH ROW EXECUTE FUNCTION clear_solo_on_link();

CREATE TABLE tournament_awards (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, guild text NOT NULL, event bigint REFERENCES tournaments ON DELETE CASCADE,
 name text NOT NULL, winner text, UNIQUE(guild,event,id)
);
CREATE UNIQUE INDEX award_names ON tournament_awards(guild,event,lower(name));
CREATE TABLE prize_pledges (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, guild text NOT NULL, event bigint NOT NULL, donor text NOT NULL,
 award bigint NOT NULL, description text NOT NULL, approved text, revision integer NOT NULL DEFAULT 1,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','removed')),
 FOREIGN KEY(guild,event,award) REFERENCES tournament_awards(guild,event,id)
);
CREATE TABLE tournament_archives (
 event bigint PRIMARY KEY REFERENCES tournaments ON DELETE CASCADE, name text NOT NULL, starts_at timestamptz,
 ended_at timestamptz, status text NOT NULL, teams jsonb NOT NULL
);
CREATE FUNCTION archive_event(e tournaments, ended timestamptz) RETURNS void LANGUAGE sql AS $$
 INSERT INTO tournament_archives SELECT e.id,e.name,e.starts_at,ended,e.status,
 COALESCE((SELECT jsonb_agg(t.name ORDER BY t.id) FROM tournament_registrations r JOIN teams t ON t.id=r.team_id
 WHERE r.tournament_id=e.id AND r.status IN ('pending','approved')),'[]')
 ON CONFLICT(event) DO NOTHING;
$$;
SELECT archive_event(t,NULL) FROM tournaments t WHERE status IN ('completed','cancelled');
CREATE FUNCTION archive_closed_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.status IN ('completed','cancelled') THEN PERFORM archive_event(NEW,now());
 ELSIF TG_OP='UPDATE' THEN
   IF OLD.status IN ('completed','cancelled') THEN DELETE FROM tournament_archives WHERE event=NEW.id; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER archive_status AFTER INSERT OR UPDATE OF status ON tournaments FOR EACH ROW EXECUTE FUNCTION archive_closed_event();
CREATE TABLE countdown_posts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, guild text NOT NULL, event bigint REFERENCES tournaments ON DELETE CASCADE,
 channel text NOT NULL, claimed_at timestamptz NOT NULL DEFAULT now(), message text, failed boolean NOT NULL DEFAULT false
);
CREATE INDEX countdown_latest ON countdown_posts(guild,event,id DESC);
