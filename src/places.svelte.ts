// Audiobook mode, switched on file by file: the place reached is kept, and bookmarks can be set.
import {db,one,type Track} from './library';

export type Mark={id:number,at:number};
export const book=$state<{on:boolean,marks:Mark[]}>({on:false,marks:[]});
// Made on first use: the library may not be open yet when the player first appears.
const tables=async()=>{
 await db.execute('CREATE TABLE IF NOT EXISTS audiobooks(source TEXT NOT NULL,locator TEXT NOT NULL,position REAL NOT NULL,PRIMARY KEY(source,locator))');
 // Added later: a table made before it gets the column, and one that has it says no.
 await db.execute('ALTER TABLE audiobooks ADD COLUMN speed REAL NOT NULL DEFAULT 1').catch(()=>{});
 await db.execute('CREATE TABLE IF NOT EXISTS bookmarks(id INTEGER PRIMARY KEY AUTOINCREMENT,source TEXT NOT NULL,locator TEXT NOT NULL,at REAL NOT NULL)');
};
const marks=(t:Track)=>db.select<Mark[]>('SELECT id,at FROM bookmarks WHERE source=? AND locator=? ORDER BY at',[t.source,t.locator]);

/** What is kept for this file: the place to go back to, or null when it is not an audiobook. */
export async function openBook(t:Track){
 await tables();
 const row=await one<{position:number,speed:number}>('SELECT position,speed FROM audiobooks WHERE source=? AND locator=?',[t.source,t.locator]);
 return {position:row?row.position:null,speed:row?.speed||1,marks:await marks(t)};
}
export async function keepPlace(t:Track,position:number){
 await db.execute('INSERT INTO audiobooks(source,locator,position) VALUES(?,?,?) ON CONFLICT(source,locator) DO UPDATE SET position=excluded.position',[t.source,t.locator,position]);
}
/** Switching it off forgets the place; bookmarks stay for next time. */
export async function setBook(t:Track,on:boolean,position:number){
 await tables();book.on=on;
 if(on){await keepPlace(t,position);book.marks=await marks(t)}
 else await db.execute('DELETE FROM audiobooks WHERE source=? AND locator=?',[t.source,t.locator]);
}
export async function keepSpeed(t:Track,speed:number){
 await db.execute('UPDATE audiobooks SET speed=? WHERE source=? AND locator=?',[speed,t.source,t.locator]);
}
export async function addMark(t:Track,at:number){
 if(book.marks.some(m=>Math.abs(m.at-at)<1))return;
 await db.execute('INSERT INTO bookmarks(source,locator,at) VALUES(?,?,?)',[t.source,t.locator,at]);book.marks=await marks(t);
}
export async function removeMark(t:Track,id:number){
 await db.execute('DELETE FROM bookmarks WHERE id=?',[id]);book.marks=await marks(t);
}
