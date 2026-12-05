BEGIN IMMEDIATE;
CREATE TABLE countries (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE,
 code TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
 cover_id INTEGER REFERENCES photos(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX country_code ON countries(code) WHERE code <> '';
CREATE TABLE cities (
 id INTEGER PRIMARY KEY, name TEXT NOT NULL,
 country_id INTEGER NOT NULL REFERENCES countries(id) ON DELETE RESTRICT,
 description TEXT NOT NULL DEFAULT '', UNIQUE(country_id, name)
);
CREATE TABLE trips (
 id INTEGER PRIMARY KEY, title TEXT NOT NULL,
 country_id INTEGER NOT NULL REFERENCES countries(id) ON DELETE RESTRICT,
 start_date TEXT, end_date TEXT, description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE albums (
 id INTEGER PRIMARY KEY, title TEXT NOT NULL,
 trip_id INTEGER REFERENCES trips(id) ON DELETE RESTRICT,
 city_id INTEGER REFERENCES cities(id) ON DELETE RESTRICT,
 description TEXT NOT NULL DEFAULT '',
 cover_id INTEGER REFERENCES photos(id) ON DELETE SET NULL
);
CREATE TABLE photos (
 id INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE, source_name TEXT NOT NULL,
 title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', captured TEXT,
 country_id INTEGER REFERENCES countries(id) ON DELETE RESTRICT,
 city_id INTEGER REFERENCES cities(id) ON DELETE RESTRICT,
 album_id INTEGER REFERENCES albums(id) ON DELETE RESTRICT,
 place TEXT NOT NULL DEFAULT '', themes TEXT NOT NULL DEFAULT '[]',
 latitude REAL, longitude REAL, location_suggestion TEXT,
 width INTEGER NOT NULL, height INTEGER NOT NULL, storage_bytes INTEGER NOT NULL,
 visibility TEXT NOT NULL DEFAULT 'private' CHECK(visibility IN ('private', 'public')),
 sample INTEGER NOT NULL DEFAULT 0 CHECK(sample IN (0, 1)),
 position INTEGER NOT NULL, deleted_at TEXT
);
CREATE INDEX photos_order ON photos(position, id) WHERE deleted_at IS NULL;
CREATE INDEX photos_country ON photos(country_id);
CREATE INDEX photos_album ON photos(album_id);
CREATE INDEX photos_capture ON photos(captured);
CREATE TABLE stories (
 id INTEGER PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
 country_id INTEGER REFERENCES countries(id) ON DELETE RESTRICT,
 city_id INTEGER REFERENCES cities(id) ON DELETE RESTRICT,
 album_id INTEGER REFERENCES albums(id) ON DELETE RESTRICT,
 photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
 video_url TEXT NOT NULL DEFAULT '',
 published INTEGER NOT NULL DEFAULT 0 CHECK(published IN (0, 1))
);
CREATE TABLE imports (
 id INTEGER PRIMARY KEY, source_name TEXT NOT NULL, outcome TEXT NOT NULL,
 detail TEXT NOT NULL, photo_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
PRAGMA user_version = 1;
COMMIT;
