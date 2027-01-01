// Reference for the follow rule: slow, for tests only. Entry point: legal().
// Written independently of the engine. One house rule was changed by the owner after it was written: only a set of
// exactly m copies is owed to a group of m (it used to be any multiple of m).
// `shape` is the lead as [copies, length] per group, e.g. a two-pair tractor plus a single = [[2, 2], [1, 1]].
import type { Card, Trump } from "/src/shengji/core/entities";
export const id=(c:Card)=>`${c.suit}:${String(c.rank)}`;
export function line(c:Card,t:Trump){return c.suit==="jokers"||c.rank===t.rank||c.suit===t.suit?"main":c.suit;}
export function tier(c:Card,t:Trump):number{
  const plain=t.suit!==null&&t.suit!=="jokers"; const sj=plain?14:13;
  if(c.suit==="jokers"){return sj+c.rank-1;}
  if(c.rank===t.rank){return plain&&c.suit===t.suit?13:12;}
  return c.rank-2-(c.rank>t.rank?1:0);
}
type N={tier:number,count:number,left:number};
// every way to take a run of exactly len groups of m copies
function* runs(ns:N[],m:number,len:number,units:(n:N)=>number):Generator<[number,number][]>{
  function* ext(t:number,need:number,acc:[number,number][]):Generator<[number,number][]>{
    for(let i=0;i<ns.length;i++){ if(ns[i].tier!==t){continue;} const u=units(ns[i]);
      for(let k=1;k<=Math.min(u,need);k++){ acc.push([i,k]); if(k===need){yield [...acc];} else {yield* ext(t+1,need-k,acc);} acc.pop(); } } }
  for(const t of new Set(ns.map(n=>n.tier))) {yield* ext(t,len,[]);}
}
const take=(ns:N[],r:[number,number][],m:number)=>{const c=ns.map(n=>({...n}));for(const [i,k] of r){c[i].left-=k*m;}return c;};
const nodes=(cs:Card[],t:Trump):N[]=>{const m=new Map<string,N>();for(const c of cs){const n=m.get(id(c));if(n){n.count++;n.left++;}else {m.set(id(c),{tier:tier(c,t),count:1,left:1});}}return [...m.values()];};
type Ob=[number,number]; // copies,length
const cmp=(a:Ob[],b:Ob[])=>{for(let i=0;i<Math.max(a.length,b.length);i++){const x=a[i]??[0,0],y=b[i]??[0,0];if(x[0]!==y[0]){return x[0]-y[0];}if(x[1]!==y[1]){return x[1]-y[1];}}return 0;};
export function owed(hand:Card[],lead:Ob[],t:Trump):Ob[]{
  const memo=new Map<string,Ob[]>();
  const go=(ns:N[],m:number,pos:number[],un:number[]):Ob[]=>{ // pos: runs still to cover at m; un: uncovered, go to m-1
    if(m<=1){return [];}
    const p=pos.filter(x=>x>0).sort((a,b)=>b-a);
    if(p.length===0){return go(ns,m-1,[...un,...lead.filter(l=>l[0]===m-1).map(l=>l[1])],[]);}
    const key=JSON.stringify([ns.map(n=>n.left),m,p,un]); const hit=memo.get(key); if(hit){return hit;}
    const u=(n:N)=>n.count===m?Math.floor(n.left/m):0; let best:Ob[]|null=null;
    for(let L=p[0];L>=1&&!best;L--){for(const r of runs(ns,m,L,u)){const v:Ob[]=[[m,L],...go(take(ns,r,m),m,[p[0]-L,...p.slice(1)],un)];if(!best||cmp(v,best)>0){best=v;}}}
    const res=best??go(ns,m-1,[...p,...un,...lead.filter(l=>l[0]===m-1).map(l=>l[1])],[]);
    memo.set(key,res);return res;};
  const top=Math.max(...lead.map(l=>l[0])); return go(nodes(hand,t),top,lead.filter(l=>l[0]===top).map(l=>l[1]),[]);
}
export function covers(play:Card[],ob:Ob[],t:Trump):boolean{
  const go=(ns:N[],i:number):boolean=>{if(i===ob.length){return true;}const [m,L]=ob[i];for(const r of runs(ns,m,L,n=>Math.floor(n.left/m))){if(go(take(ns,r,m),i+1)){return true;}}return false;};
  return go(nodes(play,t),0);
}
export function legal(play:Card[],hand:Card[],lead:Card[],shape:Ob[],t:Trump):boolean{
  if(play.length!==lead.length){return false;} const l=line(lead[0],t); const hl=hand.filter(c=>line(c,t)===l),pl=play.filter(c=>line(c,t)===l);
  if(pl.length<Math.min(hl.length,lead.length)){return false;} if(hl.length<=lead.length){return true;}
  return covers(pl,owed(hl,shape,t),t);
}
