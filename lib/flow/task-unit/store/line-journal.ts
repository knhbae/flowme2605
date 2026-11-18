import type { TuJournalEntry } from '../model/store-port';
import { newOpId } from '../model/ids';

export type TuStorage = Pick<Storage,'getItem'|'setItem'|'removeItem'> & Partial<Pick<Storage,'length'|'key'>>;
export const journalKey = (owner: string) => 'flowme:tu:lines:'+owner;
export class LineJournal {
  private fallback = new Map<string,TuJournalEntry>();
  private owned = new Map<string,string>();
  private serial=0;
  private indexed=false;
  failed = false;
  constructor(private key: string,private storage?: TuStorage) {
    if(typeof storage?.key!=='function')return;
    try {
      // The whole-map key remains readable, but sibling tabs cannot atomically replace it together.
      // Immutable per-entry keys preserve each write across that race. Migrate existing maps once.
      if(!storage.getItem(key+'|v')){
        for(const [id,e] of Object.entries(this.disk()))this.backup(id,e);
        storage.setItem(key+'|v','1');
      }
      this.indexed=true;
    } catch { this.failed=true; }
  }
  private slots(): {key:string;id:string;entry:TuJournalEntry;serial:number}[] {
    const slots:{key:string;id:string;entry:TuJournalEntry;serial:number}[]=[];
    const prefix=this.key+'|entry|';
    for(let i=0;i<(this.storage?.length ?? 0);i++){
      const key=this.storage?.key?.(i);
      if(!key?.startsWith(prefix))continue;
      const text=this.storage?.getItem(key);if(!text)continue;
      slots.push({...JSON.parse(text),key});
    }
    return slots;
  }
  private backup(id:string,entry:TuJournalEntry){
    const key=this.key+'|entry|'+newOpId();
    const old=this.owned.get(id);
    this.serial=Math.max(this.serial+1,Date.now());
    this.storage!.setItem(key,JSON.stringify({id,entry,serial:this.serial}));
    this.owned.set(id,key);
    if(old)this.storage!.removeItem(old);
  }
  private disk(): Record<string,TuJournalEntry> {
    const raw = this.storage?.getItem(this.key);
    if (!raw) return Object.create(null);
    const obj: unknown = JSON.parse(raw);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('invalid journal');
    return Object.assign(Object.create(null),obj);
  }
  entries(): Map<string,TuJournalEntry> {
    try {
      if(!this.indexed)return new Map([...Object.entries(this.disk()),...this.fallback]);
      const entries=new Map<string,TuJournalEntry>();
      for(const slot of this.slots().sort((a,b)=>a.serial-b.serial || a.key.localeCompare(b.key)))entries.set(slot.id,slot.entry);
      for(const [id,e] of this.fallback)entries.set(id,e);
      return entries;
    }
    catch { this.failed = true; return new Map(this.fallback); }
  }
  write(id: string, entry: TuJournalEntry) {
    this.fallback.set(id,entry);
    try {
      if (!this.storage) throw new Error('storage unavailable');
      if(this.indexed)this.backup(id,entry);
      const table = this.disk();
      table[id] = entry;
      this.storage.setItem(this.key,JSON.stringify(table));
      this.fallback.delete(id);
    } catch { this.failed = true; }
  }
  clear(id: string, entry: TuJournalEntry) {
    const same = (v: TuJournalEntry | undefined) => v !== undefined && JSON.stringify(v) === JSON.stringify(entry);
    try {
      if(this.indexed)for(const slot of this.slots())if(slot.id===id && same(slot.entry)){
        this.storage?.removeItem(slot.key);
        if(this.owned.get(id)===slot.key)this.owned.delete(id);
      }
      const table = this.disk();
      if (same(table[id])) {
        delete table[id];
        if (Object.keys(table).length) this.storage?.setItem(this.key,JSON.stringify(table));
        else this.storage?.removeItem(this.key);
      }
      if (same(this.fallback.get(id))) this.fallback.delete(id);
    } catch { this.failed = true; }
  }
}
