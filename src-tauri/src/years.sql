-- Release year from each file; 0 when it has none. Local files are read again to fill it in.
ALTER TABLE tracks ADD COLUMN year INTEGER NOT NULL DEFAULT 0;
UPDATE tracks SET stamp='' WHERE source='local';
