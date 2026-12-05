BEGIN IMMEDIATE;
CREATE TABLE country_galleries (
  country_id INTEGER PRIMARY KEY REFERENCES countries(id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('archive', 'oldest', 'recent', 'manual')),
  revision INTEGER NOT NULL CHECK (revision > 0)
);
CREATE TABLE country_gallery_photos (
  country_id INTEGER NOT NULL REFERENCES country_galleries(country_id) ON DELETE CASCADE,
  photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
  position INTEGER CHECK (position >= 0),
  featured INTEGER NOT NULL CHECK (featured IN (0,1)),
  PRIMARY KEY (country_id, photo_id),
  UNIQUE (country_id, position)
);
CREATE INDEX country_gallery_photo_refs ON country_gallery_photos(photo_id);
PRAGMA user_version=7;
COMMIT;
