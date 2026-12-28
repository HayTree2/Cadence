CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS folders(path TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS tracks(
 id INTEGER PRIMARY KEY, source TEXT NOT NULL CHECK(source IN ('local','youtube','sample')),
 locator TEXT NOT NULL, title TEXT NOT NULL, artist TEXT NOT NULL, album TEXT NOT NULL,
 duration INTEGER NOT NULL, art TEXT NOT NULL DEFAULT '', liked INTEGER NOT NULL DEFAULT 0,
 stamp TEXT NOT NULL DEFAULT '', UNIQUE(source,locator)
);
CREATE INDEX track_title ON tracks(title COLLATE NOCASE);
CREATE INDEX track_source ON tracks(source,id);
CREATE INDEX track_likes ON tracks(liked,id);
CREATE TABLE playlists(id INTEGER PRIMARY KEY, name TEXT NOT NULL, cover TEXT NOT NULL DEFAULT '');
CREATE TABLE entries(position INTEGER PRIMARY KEY AUTOINCREMENT, playlist INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE, track INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE, UNIQUE(playlist,track));
CREATE INDEX playlist_order ON entries(playlist,position);
