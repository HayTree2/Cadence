CREATE TABLE IF NOT EXISTS downloads(media TEXT PRIMARY KEY, video TEXT NOT NULL, added INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS download_video ON downloads(video);
