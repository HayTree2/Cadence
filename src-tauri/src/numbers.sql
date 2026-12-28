-- Disc * 1000 + track number; 0 when a file has none. Local files are read again to fill it in.
ALTER TABLE tracks ADD COLUMN number INTEGER NOT NULL DEFAULT 0;
UPDATE tracks SET stamp='' WHERE source='local';
