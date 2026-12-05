BEGIN IMMEDIATE;
CREATE TABLE photobooks (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 title TEXT NOT NULL,
 english TEXT NOT NULL DEFAULT '',
 subtitle TEXT NOT NULL DEFAULT '',
 introduction TEXT NOT NULL DEFAULT '',
 travel_date TEXT NOT NULL DEFAULT '',
 theme TEXT NOT NULL DEFAULT '',
 position INTEGER NOT NULL DEFAULT 0,
 visibility TEXT NOT NULL DEFAULT 'draft' CHECK(visibility IN ('draft','private','public')),
 sample INTEGER NOT NULL DEFAULT 0 CHECK(sample IN (0,1)),
 revision INTEGER NOT NULL DEFAULT 1,
 cover_id INTEGER REFERENCES photos(id) ON DELETE SET NULL,
 back_id INTEGER REFERENCES photos(id) ON DELETE SET NULL
);
CREATE TABLE book_pages (
 book_id INTEGER NOT NULL REFERENCES photobooks(id) ON DELETE CASCADE,
 position INTEGER NOT NULL,
 layout TEXT NOT NULL CHECK(layout IN ('photo','spread','essay','duo','collage','minimal','chapter','route','story','notes')),
 title TEXT NOT NULL DEFAULT '',
 body TEXT NOT NULL DEFAULT '',
 trip_id INTEGER REFERENCES trips(id) ON DELETE SET NULL,
 PRIMARY KEY(book_id,position)
);
CREATE TABLE book_photos (
 book_id INTEGER NOT NULL,
 page_position INTEGER NOT NULL,
 slot INTEGER NOT NULL,
 photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
 fit TEXT NOT NULL CHECK(fit IN ('contain','cover')),
 x INTEGER NOT NULL CHECK(x BETWEEN 0 AND 100),
 y INTEGER NOT NULL CHECK(y BETWEEN 0 AND 100),
 size INTEGER NOT NULL CHECK(size BETWEEN 50 AND 100),
 PRIMARY KEY(book_id,page_position,slot),
 FOREIGN KEY(book_id,page_position) REFERENCES book_pages(book_id,position) ON DELETE CASCADE
);
CREATE INDEX book_photos_photo ON book_photos(photo_id, book_id);
CREATE TABLE book_countries (
 book_id INTEGER NOT NULL REFERENCES photobooks(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES countries(id) ON DELETE CASCADE,
 PRIMARY KEY(book_id,target_id)
);
CREATE TABLE book_cities (
 book_id INTEGER NOT NULL REFERENCES photobooks(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES cities(id) ON DELETE CASCADE,
 PRIMARY KEY(book_id,target_id)
);
CREATE TABLE book_trips (
 book_id INTEGER NOT NULL REFERENCES photobooks(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
 PRIMARY KEY(book_id,target_id)
);
CREATE TABLE book_stories (
 book_id INTEGER NOT NULL REFERENCES photobooks(id) ON DELETE CASCADE,
 target_id INTEGER NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
 PRIMARY KEY(book_id,target_id)
);
PRAGMA user_version=4;
COMMIT;
