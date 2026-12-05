BEGIN IMMEDIATE;
ALTER TABLE cities ADD COLUMN map_public INTEGER NOT NULL DEFAULT 0 CHECK(map_public IN (0,1));
CREATE TABLE country_featured (
 owner_id INTEGER NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
 photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
 position INTEGER NOT NULL,
 PRIMARY KEY(owner_id,photo_id)
);
CREATE TABLE city_featured (
 owner_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
 photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
 position INTEGER NOT NULL,
 PRIMARY KEY(owner_id,photo_id)
);
CREATE TABLE story_countries (
 owner_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
 PRIMARY KEY(owner_id,target_id)
);
CREATE TABLE story_cities (
 owner_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
 PRIMARY KEY(owner_id,target_id)
);
CREATE TABLE story_trips (
 owner_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 PRIMARY KEY(owner_id,target_id)
);
INSERT INTO story_countries SELECT id,country_id FROM stories WHERE country_id IS NOT NULL;
INSERT INTO story_cities SELECT id,city_id FROM stories WHERE city_id IS NOT NULL;
PRAGMA user_version=3;
COMMIT;
