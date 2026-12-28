// Your own names and pictures for songs. They live only in Cadence's library: files and videos are never changed.
import {db,query,type Track} from './library';

export type Patch={title?:string,artist?:string,album?:string,art?:string,year?:number};

export async function prepareEdits(){
 await db.execute('CREATE TABLE IF NOT EXISTS edits(source TEXT NOT NULL,locator TEXT NOT NULL,title TEXT,artist TEXT,album TEXT,art TEXT,was_title TEXT,was_artist TEXT,was_album TEXT,was_art TEXT,PRIMARY KEY(source,locator))');
 if(!(await query("SELECT 1 FROM pragma_table_info('edits') WHERE name='year'")).length){
  await db.execute('ALTER TABLE edits ADD COLUMN year INTEGER');await db.execute('ALTER TABLE edits ADD COLUMN was_year INTEGER');
  await db.execute('DROP TRIGGER IF EXISTS keep_edits_added');await db.execute('DROP TRIGGER IF EXISTS keep_edits_changed');
 }
 // A rescan or a fresh look at a video writes the original details again; these put yours back.
 const keep='UPDATE tracks SET title=coalesce(e.title,tracks.title),artist=coalesce(e.artist,tracks.artist),album=coalesce(e.album,tracks.album),art=coalesce(e.art,tracks.art),year=coalesce(e.year,tracks.year) FROM edits e WHERE tracks.id=NEW.id AND e.source=tracks.source AND e.locator=tracks.locator;';
 await db.execute(`CREATE TRIGGER IF NOT EXISTS keep_edits_added AFTER INSERT ON tracks BEGIN ${keep} END`);
 await db.execute(`CREATE TRIGGER IF NOT EXISTS keep_edits_changed AFTER UPDATE OF title,artist,album,art,year ON tracks BEGIN ${keep} END`);
}
export async function saveEdits(tracks:Track[],patch:Patch){
 const values=[patch.title??null,patch.artist??null,patch.album??null,patch.art??null,patch.year??null];
 for(const t of tracks){
  await db.execute('INSERT INTO edits(source,locator,title,artist,album,art,year,was_title,was_artist,was_album,was_art,was_year) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(source,locator) DO UPDATE SET title=coalesce(excluded.title,edits.title),artist=coalesce(excluded.artist,edits.artist),album=coalesce(excluded.album,edits.album),art=coalesce(excluded.art,edits.art),year=coalesce(excluded.year,edits.year)',[t.source,t.locator,...values,t.title,t.artist,t.album,t.art,t.year??0]);
  await db.execute('UPDATE tracks SET title=coalesce(?,title),artist=coalesce(?,artist),album=coalesce(?,album),art=coalesce(?,art),year=coalesce(?,year) WHERE id=?',[...values,t.id]);
 }
}
const match='source=? AND locator=?';
export async function edited(tracks:Track[]){
 const rows=await query<{source:string,locator:string}>('SELECT source,locator FROM edits');
 const keys=new Set(rows.map(r=>r.source+':'+r.locator));return tracks.filter(t=>keys.has(t.source+':'+t.locator));
}
export async function resetEdits(tracks:Track[]){
 for(const t of tracks){
  const [was]=await query<Record<string,string>>(`SELECT was_title,was_artist,was_album,was_art,was_year FROM edits WHERE ${match}`,[t.source,t.locator]);if(!was)continue;
  await db.execute(`DELETE FROM edits WHERE ${match}`,[t.source,t.locator]);
  await db.execute('UPDATE tracks SET title=?,artist=?,album=?,art=?,year=coalesce(?,year) WHERE id=?',[was.was_title,was.was_artist,was.was_album,was.was_art,was.was_year,t.id]);
 }
}
