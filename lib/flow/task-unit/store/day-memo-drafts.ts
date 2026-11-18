import type { TuDayMemoEdit } from '../model/store-port';
import type { TuStorage } from './line-journal';

export class DayMemoDrafts {
  private rows=new Map<string,TuDayMemoEdit>();
  private list:readonly TuDayMemoEdit[]=[];
  private errors=new Set<string>();
  private prefix:string;
  constructor(owner:string,device:string,private storage:TuStorage|undefined,known:Iterable<string>){
    // Existing clients already keep drafts in this per-owner, per-device format.
    this.prefix='flowme:tu:day-memo:'+owner+':'+device+':';
    try {
      if(storage?.key){
        for(let i=0;i<(storage.length??0);i++){
          const key=storage.key(i);
          if(key?.startsWith(this.prefix))this.load(key.slice(this.prefix.length));
        }
      }else for(const id of known)this.load(id);
    }catch{this.errors.add('storage');}
    this.list=[...this.rows.values()];
  }
  private read(id:string):TuDayMemoEdit|undefined{
    const raw=this.storage?.getItem(this.prefix+id);
    if(!raw)return;
    const value=JSON.parse(raw);
    if(typeof value?.body!=='string'||!Number.isSafeInteger(value.base)||value.base<0)throw new Error('invalid memo draft');
    return {id,body:value.body,base:value.base};
  }
  private load(id:string){
    try{const draft=this.read(id);if(draft)this.rows.set(id,draft);}
    catch{this.errors.add(id);}
  }
  get failed(){return this.errors.size>0;}
  all=()=>this.list;
  get(id:string){return this.rows.get(id);}
  write(id:string,body:string,base:number){
    const draft={id,body,base:this.get(id)?.base??base};
    this.rows.set(id,draft);this.list=[...this.rows.values()];
    try{
      if(!this.storage)throw new Error('storage unavailable');
      this.storage.setItem(this.prefix+id,JSON.stringify({body,base:draft.base}));
      this.errors.delete(id);
    }catch{this.errors.add(id);}
  }
  clear(sent:TuDayMemoEdit){
    if(this.get(sent.id)!==sent)return;
    try{
      const other=this.read(sent.id);
      if(other && (other.base!==sent.base || other.body!==sent.body)&&!this.errors.has(sent.id))this.rows.set(sent.id,other);
      else {this.storage?.removeItem(this.prefix+sent.id);this.rows.delete(sent.id);}
      this.errors.delete(sent.id);
    }catch{this.errors.add(sent.id);}
    this.list=[...this.rows.values()];
  }
}
