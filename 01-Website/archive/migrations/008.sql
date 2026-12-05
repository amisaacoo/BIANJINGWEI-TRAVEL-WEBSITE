BEGIN IMMEDIATE;
CREATE TABLE portrait_series (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    theme TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    cover_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
    position INTEGER NOT NULL DEFAULT 0,
    visibility TEXT NOT NULL CHECK (visibility IN ('private','public')),
    revision INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0)
);
CREATE TABLE portrait_frames (
    series_id INTEGER NOT NULL REFERENCES portrait_series(id) ON DELETE CASCADE,
    photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK (position >= 0),
    featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0,1)),
    caption TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (series_id, photo_id),
    UNIQUE (series_id, position)
);
CREATE INDEX portrait_photo_refs ON portrait_frames(photo_id);
PRAGMA user_version=8;
COMMIT;
