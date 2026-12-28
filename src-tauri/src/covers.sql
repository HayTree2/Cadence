-- Local files are read again so each cover also gets its large copy.
UPDATE tracks SET stamp='' WHERE source='local';
