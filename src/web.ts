// Browser-only preview. The desktop build never initializes a second SQLite engine.
import init from 'sql.js';
import url from 'sql.js/dist/sql-wasm-browser.wasm?url&inline';
import schema from '../src-tauri/src/schema.sql?raw';
import numbers from '../src-tauri/src/numbers.sql?raw';
import years from '../src-tauri/src/years.sql?raw';
export async function browserStore(){
 const {Database}=await init({locateFile:()=>url});
 const cached=localStorage.getItem('cadence-v1');
 const db=new Database(cached?Uint8Array.from(atob(cached),x=>x.charCodeAt(0)):undefined);
 if(!cached)db.exec(schema);
 if(!db.exec("SELECT 1 FROM pragma_table_info('tracks') WHERE name='number'").length)db.exec(numbers);
 if(!db.exec("SELECT 1 FROM pragma_table_info('tracks') WHERE name='year'").length)db.exec(years);
 db.run('PRAGMA foreign_keys=ON');
 let timer=0;
 function save(){clearTimeout(timer);const data=db.export();let temp='';for(let i=0;i<data.length;i+=8192)temp+=String.fromCharCode(...data.slice(i,i+8192));localStorage.setItem('cadence-v1',btoa(temp));db.run('PRAGMA foreign_keys=ON')}
 window.addEventListener('pagehide',save);
 return {
  async select<T>(q:string,values:any[]=[]):Promise<T>{const s=db.prepare(q);try{s.bind(values);const result=[];while(s.step())result.push(s.getAsObject());return result as T}finally{s.free()}},
  async execute(q:string,values:any[]=[]){db.run(q,values);clearTimeout(timer);timer=window.setTimeout(save,300);return {lastInsertId:Number(db.exec('SELECT last_insert_rowid()')[0].values[0][0]),rowsAffected:db.getRowsModified()}}
 };
}
