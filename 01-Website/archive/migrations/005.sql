BEGIN IMMEDIATE;
CREATE TABLE mosaics (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '',
 position INTEGER NOT NULL DEFAULT 0,
 visibility TEXT NOT NULL DEFAULT 'draft' CHECK(visibility IN ('draft','private','public')),
 sample INTEGER NOT NULL DEFAULT 0 CHECK(sample IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1,
 target BLOB NOT NULL,
 target_width INTEGER NOT NULL,
 target_height INTEGER NOT NULL,
 cover_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
 settings TEXT NOT NULL DEFAULT '{}',
 result TEXT,
 overview BLOB
);
CREATE TABLE mosaic_sources (
 mosaic_id INTEGER NOT NULL REFERENCES mosaics(id) ON DELETE CASCADE,
 slot INTEGER NOT NULL,
 photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE RESTRICT,
 PRIMARY KEY(mosaic_id,slot)
);
CREATE INDEX mosaic_photo_refs ON mosaic_sources(photo_id,mosaic_id);
CREATE TABLE mosaic_features (
 photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
 variant TEXT NOT NULL,
 features TEXT NOT NULL,
 PRIMARY KEY(photo_id,variant)
);
PRAGMA user_version=5;
COMMIT;
