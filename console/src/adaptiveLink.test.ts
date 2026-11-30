import { describe, expect, it } from "vitest";
import { AdaptiveLinkEngine, type Observation, type LinkId } from "./adaptiveLink";
const obs = (frames:number, age=50, extra:Partial<Observation>={}): Observation => ({
  transport:"test",sysid:1,status:"LIVE",heartbeat:true,attitude:true,age,frames,...extra
});
function step(e:AdaptiveLinkEngine,t:number,p:Observation|null,b:Observation|null,active:LinkId="PRIMARY") {
  e.observe("PRIMARY",p,t); e.observe("BACKUP",b,t); return e.evaluate(active,t);
}
describe("adaptive telemetry policy",()=>{
  it("requires actual frame progress and sustained evidence before recommending an alternate",()=>{
    const e=new AdaptiveLinkEngine();
    expect(step(e,0,obs(0,0,{status:"OFFLINE"}),obs(1)).recommended).toBeNull();
    expect(step(e,500,obs(0,0,{status:"OFFLINE"}),obs(2)).recommended).toBeNull();
    expect(step(e,1000,obs(0,0,{status:"OFFLINE"}),obs(3)).recommended).toBeNull();
    expect(step(e,1500,obs(0,0,{status:"OFFLINE"}),obs(4)).recommended).toBe("BACKUP");
  });
  it("requires a persistent quality margin and does not switch merely on a short spike",()=>{
    const e=new AdaptiveLinkEngine();
    for(let t=0;t<=3000;t+=500){
      const d=step(e,t,obs(t+1,t===1500?2000:50),obs(t+1,50));
      expect(d.recommended).toBeNull();
    }
    let d;
    for(let t=3500;t<=5500;t+=500) d=step(e,t,obs(t+1,2000),obs(t+1,50));
    expect(d?.reason).toBe("QUALITY_ADVANTAGE");
    expect(d?.recommended).toBe("BACKUP");
    expect(step(e,6000,obs(6001,2000),obs(6001,50),"BACKUP").recommended).toBeNull();
  });
  it("expires frozen counters even when reports repeat a fresh age",()=>{
    const e=new AdaptiveLinkEngine();
    step(e,0,obs(1),obs(1)); step(e,500,obs(2),obs(2));
    let d;
    for(let t=1000;t<=3500;t+=500) d=step(e,t,obs(2),obs(t+1));
    expect(d?.links[0].eligible).toBe(false);
    expect(d?.recommended).toBe("BACKUP");
  });
  it("rejects mismatching or missing identities, null age, partial heartbeat and stale reports",()=>{
    const e=new AdaptiveLinkEngine();
    for(let t=0;t<=2000;t+=500){
      const d=step(e,t,obs(t+1,50,{attitude:false}),obs(t+1,50,{sysid:2}));
      expect(d.recommended).toBeNull();
    }
    expect(step(e,2500,obs(2501,50,{attitude:false}),obs(2501,50,{sysid:null})).recommended).toBeNull();
    expect(step(e,3000,obs(3001,50,{attitude:false}),obs(3001,50,{age:null})).recommended).toBeNull();
    expect(e.evaluate("PRIMARY",7000).reason).toBe("NO_ELIGIBLE_LINK");
  });
  it("requalifies after a counter reset, transport change or suspended observation clock",()=>{
    const e=new AdaptiveLinkEngine();
    for(let t=0;t<=2000;t+=500) step(e,t,obs(t+1),obs(t+1));
    expect(step(e,2500,obs(2501,50,{status:"STALE"}),obs(1)).recommended).toBeNull();
    expect(step(e,3000,obs(3001,50,{status:"STALE"}),obs(2,50,{transport:"new"})).recommended).toBeNull();
    expect(e.evaluate("PRIMARY",6000).recommended).toBeNull();
  });
  it("treats browser USB as a separate candidate and never recommends an unconfigured primary identity",()=>{
    const e=new AdaptiveLinkEngine();
    let d;
    for(let t=0;t<=2000;t+=500){
      e.observe("BROWSER_USB",obs(t+1,50,{transport:"BROWSER_SERIAL_READ_ONLY"}),t);
      d=step(e,t,obs(t+1,50,{status:"STALE"}),null);
    }
    expect(d?.recommended).toBe("BROWSER_USB");
    e.observe("PRIMARY",null,2500);
    expect(e.evaluate("PRIMARY",2500).recommended).toBeNull();
  });
});
